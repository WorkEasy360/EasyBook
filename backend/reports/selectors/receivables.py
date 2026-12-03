"""AR and Sales reports — derived from `sales.Invoice`/`Payment`/`CreditNote`
via `sales.selectors` (PHASE 8 spec §9/§12). No mutable receivable balance is
ever stored here (root CLAUDE.md; sales/CLAUDE.md "no mutable customer
balance").

DATE FIELD USED FOR SALES REPORTS: `Invoice.invoice_date`, not posting date
or payment date — the same field `compliance.selectors` already keys the GST
registers on, so "sales in April" means the same thing everywhere in this
codebase. AR Ageing instead keys off `Invoice.due_date` relative to `as_of`,
per spec §9.

CUSTOMER OPENING BALANCES (sales.CustomerOpeningBalance) are receivables
too: AR ageing and customer balances include the OPEN ones with an amount
due (row ``document_type`` "opening_balance", keyed by ``due_date`` like an
invoice). The outstanding/overdue INVOICE reports stay invoices only.

AGEING BUCKET BOUNDARIES (spec §9, tested in
reports/tests/test_receivables.py): Current (not yet due or due today),
1-30, 31-60, 61-90, 90+ days past due_date.
"""

import datetime
from collections import defaultdict
from decimal import Decimal

from django.db.models import Count, Sum

from sales.selectors import (
    get_invoice_amount_due,
    get_outstanding_invoices,
    get_outstanding_opening_balances,
    get_overdue_invoices,
    invoice_receivable_amount_expression,
)

ZERO = Decimal("0")
AGEING_BUCKETS = ("current", "1-30", "31-60", "61-90", "90+")


def ageing_bucket(days_overdue: int) -> str:
    if days_overdue <= 0:
        return "current"
    if days_overdue <= 30:
        return "1-30"
    if days_overdue <= 60:
        return "31-60"
    if days_overdue <= 90:
        return "61-90"
    return "90+"


def _invoice_row(invoice) -> dict:
    return {
        "document_type": "invoice",
        "document_id": invoice.id,
        "invoice_id": invoice.id,
        "invoice_number": invoice.invoice_number,
        "customer_id": invoice.customer_id,
        "customer_name": invoice.customer.display_name,
        "invoice_date": invoice.invoice_date,
        "due_date": invoice.due_date,
        "total": invoice.total,
        "amount_due": get_invoice_amount_due(invoice=invoice),
        "status": invoice.status,
    }


def _opening_balance_row(opening_balance) -> dict:
    """An opening balance in the ageing row shape. ``invoice_id`` is None (it is not an invoice);
    ``invoice_number``/``invoice_date``/``total`` carry its number, opening date and amount so the
    row reads like the others. ``amount_due`` comes from annotate_opening_balance_settlement."""
    return {
        "document_type": "opening_balance",
        "document_id": opening_balance.id,
        "invoice_id": None,
        "invoice_number": opening_balance.number,
        "customer_id": opening_balance.customer_id,
        "customer_name": opening_balance.customer.display_name,
        "invoice_date": opening_balance.opening_date,
        "due_date": opening_balance.due_date,
        "total": opening_balance.amount,
        "amount_due": opening_balance.amount_due,
        "status": opening_balance.status,
    }


def _outstanding_receivable_rows(*, organization) -> list[dict]:
    """Every receivable with something due: outstanding invoices and opening balances."""
    rows = []
    for invoice in get_outstanding_invoices(organization=organization):
        row = _invoice_row(invoice)
        if row["amount_due"] > ZERO:
            rows.append(row)
    rows.extend(_opening_balance_row(ob) for ob in get_outstanding_opening_balances(organization=organization))
    return rows


def get_ar_ageing(*, organization, as_of=None) -> dict:
    as_of = as_of or datetime.date.today()
    buckets = {bucket: [] for bucket in AGEING_BUCKETS}
    for row in _outstanding_receivable_rows(organization=organization):
        days_overdue = (as_of - row["due_date"]).days
        row["days_overdue"] = max(days_overdue, 0)
        buckets[ageing_bucket(days_overdue)].append(row)

    for rows in buckets.values():
        rows.sort(key=lambda r: r["due_date"])
    totals = {bucket: sum((row["amount_due"] for row in rows), ZERO) for bucket, rows in buckets.items()}
    return {
        "as_of": as_of,
        "buckets": buckets,
        "totals": totals,
        "grand_total": sum(totals.values(), ZERO),
    }


def get_customer_balances(*, organization) -> list[dict]:
    balances = defaultdict(lambda: ZERO)
    names = {}
    for row in _outstanding_receivable_rows(organization=organization):
        balances[row["customer_id"]] += row["amount_due"]
        names[row["customer_id"]] = row["customer_name"]
    rows = [
        {"customer_id": customer_id, "customer_name": names[customer_id], "balance": balance}
        for customer_id, balance in balances.items()
    ]
    rows.sort(key=lambda r: r["customer_name"])
    return rows


def get_outstanding_invoices_report(*, organization) -> list[dict]:
    return [_invoice_row(invoice) for invoice in get_outstanding_invoices(organization=organization)]


def get_overdue_invoices_report(*, organization, as_of=None) -> list[dict]:
    return [_invoice_row(invoice) for invoice in get_overdue_invoices(organization=organization, as_of=as_of)]


def _live_invoice_qs(*, organization, from_date, to_date):
    from sales.models.invoice import Invoice, InvoiceStatus

    qs = Invoice.objects.filter(organization=organization).exclude(
        status__in=[InvoiceStatus.DRAFT, InvoiceStatus.VOID]
    )
    if from_date is not None:
        qs = qs.filter(invoice_date__gte=from_date)
    if to_date is not None:
        qs = qs.filter(invoice_date__lte=to_date)
    return qs


def get_sales_by_customer(*, organization, from_date=None, to_date=None) -> list[dict]:
    """One grouped SQL aggregate, not a Python loop over invoices (PHASE 8
    spec §26)."""
    qs = _live_invoice_qs(organization=organization, from_date=from_date, to_date=to_date)
    rows = (
        qs.values("customer_id", "customer__display_name")
        .annotate(invoice_count=Count("id"), taxable_value=Sum("subtotal"), tax_total=Sum("tax_total"), total_sales=Sum("total"))
        .order_by("-total_sales")
    )
    return [
        {
            "customer_id": row["customer_id"],
            "customer_name": row["customer__display_name"],
            "invoice_count": row["invoice_count"],
            "taxable_value": row["taxable_value"] or ZERO,
            "tax_total": row["tax_total"] or ZERO,
            "total_sales": row["total_sales"] or ZERO,
        }
        for row in rows
    ]


def get_sales_by_item(*, organization, from_date=None, to_date=None) -> list[dict]:
    from sales.models.invoice import InvoiceLine, InvoiceStatus

    qs = InvoiceLine.objects.filter(organization=organization).exclude(
        invoice__status__in=[InvoiceStatus.DRAFT, InvoiceStatus.VOID]
    )
    if from_date is not None:
        qs = qs.filter(invoice__invoice_date__gte=from_date)
    if to_date is not None:
        qs = qs.filter(invoice__invoice_date__lte=to_date)
    rows = (
        qs.values("item_id", "item__name", "item__sku")
        .annotate(quantity=Sum("quantity"), taxable_value=Sum("taxable_amount"), tax_total=Sum("tax_amount"), total_sales=Sum("line_total"))
        .order_by("-total_sales")
    )
    return [
        {
            "item_id": row["item_id"],
            "item_name": row["item__name"],
            "item_sku": row["item__sku"],
            "quantity": row["quantity"] or Decimal("0"),
            "taxable_value": row["taxable_value"] or ZERO,
            "tax_total": row["tax_total"] or ZERO,
            "total_sales": row["total_sales"] or ZERO,
        }
        for row in rows
    ]

# --- Customer statement ------------------------------------------------------

STATEMENT_INVOICE = "invoice"
STATEMENT_CREDIT_NOTE = "credit_note"
STATEMENT_PAYMENT = "payment"
STATEMENT_REFUND = "refund"
STATEMENT_OPENING_BALANCE = "opening_balance"
# Same-day order on a statement: what was carried in or billed, what reduced it, then credit paid back out.
_STATEMENT_KIND_ORDER = {
    STATEMENT_OPENING_BALANCE: 0, STATEMENT_INVOICE: 1, STATEMENT_CREDIT_NOTE: 2, STATEMENT_PAYMENT: 3,
    STATEMENT_REFUND: 4,
}


def _statement_documents(*, organization, customer):
    """The document sets a customer statement is built from - each in its
    effective state today. Draft and void invoices and draft and void credit
    notes never appear (they have no financial effect, or it was reversed),
    nor do void opening balances; customer payments and refunds are
    append-only and always count."""
    from sales.models.credit_note import CreditNote, CreditNoteStatus
    from sales.models.invoice import Invoice, InvoiceStatus
    from sales.models.opening_balance import CustomerOpeningBalance, OpeningBalanceStatus
    from sales.models.payment import CustomerPayment
    from sales.models.refund import CustomerRefund

    invoices = Invoice.objects.filter(organization=organization, customer=customer).exclude(
        status__in=[InvoiceStatus.DRAFT, InvoiceStatus.VOID]
    )
    credit_notes = CreditNote.objects.filter(
        organization=organization, customer=customer, status=CreditNoteStatus.ISSUED
    )
    payments = CustomerPayment.objects.filter(organization=organization, customer=customer)
    refunds = CustomerRefund.objects.filter(organization=organization, customer=customer)
    openings = CustomerOpeningBalance.objects.filter(
        organization=organization, customer=customer, status=OpeningBalanceStatus.OPEN
    )
    return invoices, credit_notes, payments, refunds, openings


def _sum(queryset, field) -> Decimal:
    return queryset.aggregate(total=Sum(field))["total"] or ZERO


def get_customer_statement(*, organization, customer, from_date, to_date) -> dict:
    """Statement of account for one customer over [from_date, to_date].

    Debits are open opening balances carried over from before the books
    started (``opening_date``), invoice receivable amounts (``invoice_date``; the total
    plus any TCS collected, ``Invoice.receivable_amount``) and refunds
    paid out of the customer's credit (``refund_date``); credits are issued credit note totals
    (``credit_note_date``) and payment amounts (``payment_date``).
    Opening balance = debits - credits dated before ``from_date``; each line
    carries the running balance; closing = opening + period debits - period
    credits. Every figure is a sum over the documents themselves - no stored
    balance (sales/CLAUDE.md).

    Reconciliation (tests/test_customer_statement.py): with every document on
    or before ``to_date``, closing balance == the customer's AR balance
    (``get_customer_balances``, the sum of ``amount_due`` over outstanding
    invoices and opening balances) minus the credit still held for the customer (payment
    overpayments and the part of a credit note that exceeded its invoice's
    balance, less what was refunded). It is
    exactly that identity: amount_due = total - allocations - applied credit.
    """
    invoices, credit_notes, payments, refunds, openings = _statement_documents(
        organization=organization, customer=customer
    )

    opening = (
        _sum(openings.filter(opening_date__lt=from_date), "amount")
        + _sum(invoices.filter(invoice_date__lt=from_date), invoice_receivable_amount_expression())
        + _sum(refunds.filter(refund_date__lt=from_date), "amount")
        - _sum(credit_notes.filter(credit_note_date__lt=from_date), "total")
        - _sum(payments.filter(payment_date__lt=from_date), "amount")
    )

    entries = []
    for ob in openings.filter(opening_date__gte=from_date, opening_date__lte=to_date).order_by():
        entries.append({
            "date": ob.opening_date,
            "kind": STATEMENT_OPENING_BALANCE,
            "document_id": ob.id,
            "number": ob.number,
            "reference": ob.reference,
            "due_date": ob.due_date,
            "debit": ob.amount,
            "credit": ZERO,
        })
    for invoice in invoices.filter(invoice_date__gte=from_date, invoice_date__lte=to_date).order_by():
        entries.append({
            "date": invoice.invoice_date,
            "kind": STATEMENT_INVOICE,
            "document_id": invoice.id,
            "number": invoice.invoice_number,
            "reference": invoice.reference,
            "due_date": invoice.due_date,
            "debit": invoice.receivable_amount,
            "credit": ZERO,
        })
    for credit_note in credit_notes.filter(credit_note_date__gte=from_date, credit_note_date__lte=to_date).order_by():
        entries.append({
            "date": credit_note.credit_note_date,
            "kind": STATEMENT_CREDIT_NOTE,
            "document_id": credit_note.id,
            "number": credit_note.credit_note_number,
            "reference": credit_note.reference,
            "due_date": None,
            "debit": ZERO,
            "credit": credit_note.total,
        })
    for payment in payments.filter(payment_date__gte=from_date, payment_date__lte=to_date).order_by():
        entries.append({
            "date": payment.payment_date,
            "kind": STATEMENT_PAYMENT,
            "document_id": payment.id,
            "number": payment.payment_number,
            "reference": payment.reference,
            "due_date": None,
            "debit": ZERO,
            "credit": payment.amount,
        })
    for refund in refunds.filter(refund_date__gte=from_date, refund_date__lte=to_date).order_by():
        entries.append({
            "date": refund.refund_date,
            "kind": STATEMENT_REFUND,
            "document_id": refund.id,
            "number": refund.refund_number,
            "reference": refund.reference,
            "due_date": None,
            "debit": refund.amount,
            "credit": ZERO,
        })
    entries.sort(key=lambda e: (e["date"], _STATEMENT_KIND_ORDER[e["kind"]], e["number"] or ""))

    balance = opening
    for entry in entries:
        balance = balance + entry["debit"] - entry["credit"]
        entry["balance"] = balance

    invoiced = sum((e["debit"] for e in entries if e["kind"] == STATEMENT_INVOICE), ZERO)
    carried_in = sum((e["debit"] for e in entries if e["kind"] == STATEMENT_OPENING_BALANCE), ZERO)
    refunded = sum((e["debit"] for e in entries if e["kind"] == STATEMENT_REFUND), ZERO)
    credited = sum((e["credit"] for e in entries if e["kind"] == STATEMENT_CREDIT_NOTE), ZERO)
    received = sum((e["credit"] for e in entries if e["kind"] == STATEMENT_PAYMENT), ZERO)
    return {
        "customer": {
            "id": customer.id,
            "customer_code": customer.customer_code,
            "display_name": customer.display_name,
            "legal_name": customer.legal_name,
            "email": customer.email,
            "phone": customer.phone,
            "gstin": customer.gstin,
            "billing_address": customer.billing_address,
        },
        "period": {"from_date": from_date, "to_date": to_date},
        "opening_balance": opening,
        "entries": entries,
        "totals": {
            "opening_balances": carried_in, "invoiced": invoiced, "credited": credited, "received": received,
            "refunded": refunded,
        },
        "closing_balance": balance,
    }
