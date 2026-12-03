"""Read-only sales queries. Only what Phase 3 actually needs (root
CLAUDE.md: don't build a full Reports module yet) — see sales/CLAUDE.md.
"""

from decimal import Decimal

from django.db.models import DecimalField, ExpressionWrapper, F, OuterRef, Subquery, Sum, Value
from django.db.models.functions import Coalesce

_MONEY = DecimalField(max_digits=18, decimal_places=2)


def get_fulfilled_quantity(*, sales_order_line) -> Decimal:
    """Sums DeliveryChallanLine quantities linked to this SalesOrderLine
    across non-draft, non-cancelled challans. Never a stored field on
    SalesOrderLine — always derived, same principle as inventory
    stock-on-hand/GL (see sales/CLAUDE.md)."""
    from sales.models.delivery import DeliveryChallanLine, DeliveryChallanStatus

    total = DeliveryChallanLine.objects.filter(
        source_order_line=sales_order_line,
        challan__status__in=[DeliveryChallanStatus.DISPATCHED, DeliveryChallanStatus.DELIVERED],
    ).aggregate(total=Sum("quantity"))["total"]
    return total or Decimal("0")


def get_invoice_amount_paid(*, invoice) -> Decimal:
    """Sums PaymentAllocation amounts against this invoice — never a stored
    field on Invoice (see sales/CLAUDE.md and root CLAUDE.md: never
    trust/store a manually editable amount_paid). Unapplied-credit
    allocations (invoice=None) are excluded by the FK filter itself."""
    from sales.models.payment import PaymentAllocation

    total = PaymentAllocation.objects.filter(invoice=invoice).aggregate(total=Sum("amount"))["total"]
    return total or Decimal("0")


def get_invoice_amount_credited(*, invoice) -> Decimal:
    """Sums CreditNote.amount_applied_to_invoice for ISSUED credit notes
    against this invoice — see models/credit_note.py for why that field is
    a frozen historical fact rather than something recomputed here."""
    from sales.models.credit_note import CreditNote, CreditNoteStatus

    total = CreditNote.objects.filter(
        source_invoice=invoice, status=CreditNoteStatus.ISSUED
    ).aggregate(total=Sum("amount_applied_to_invoice"))["total"]
    return total or Decimal("0")


def get_invoice_amount_due(*, invoice) -> Decimal:
    """Measured against `Invoice.receivable_amount` (what posting debited to the
    receivable: total plus any TCS collected), never `total` alone."""
    return (
        invoice.receivable_amount
        - get_invoice_amount_paid(invoice=invoice)
        - get_invoice_amount_credited(invoice=invoice)
    )


def invoice_receivable_amount_expression():
    """`Invoice.receivable_amount` as a SQL expression (parity tested)."""
    return ExpressionWrapper(F("total") + F("withholding_amount"), output_field=_MONEY)


def get_payment_unapplied_amount(*, payment) -> Decimal:
    """The portion of a CustomerPayment held as unapplied customer credit
    (a PaymentAllocation row with neither an invoice nor an opening
    balance) — see root CLAUDE.md §27
    overpayment policy."""
    from sales.models.payment import PaymentAllocation

    total = PaymentAllocation.objects.filter(
        payment=payment, invoice__isnull=True, opening_balance__isnull=True
    ).aggregate(total=Sum("amount"))["total"]
    return total or Decimal("0")


def get_refunded_amount(*, credit_note=None, payment=None) -> Decimal:
    """Sum of CustomerRefund amounts already paid out of this credit note's
    or payment's credit - never a stored field (sales/CLAUDE.md)."""
    from sales.models.refund import CustomerRefund

    if (credit_note is None) == (payment is None):
        raise ValueError("Pass exactly one of credit_note or payment.")
    refunds = CustomerRefund.objects.filter(source_credit_note=credit_note) if credit_note is not None else (
        CustomerRefund.objects.filter(source_payment=payment)
    )
    return refunds.aggregate(total=Sum("amount"))["total"] or Decimal("0")


def get_credit_note_available_credit(*, credit_note) -> Decimal:
    """Credit an ISSUED credit note still holds for the customer: the part that
    did not reduce its invoice (``total - amount_applied_to_invoice``; all of it
    for a standalone credit note) less what has already been refunded. Zero for
    a draft or void credit note."""
    from sales.models.credit_note import CreditNoteStatus

    if credit_note.status != CreditNoteStatus.ISSUED:
        return Decimal("0")
    held = credit_note.total - credit_note.amount_applied_to_invoice
    return held - get_refunded_amount(credit_note=credit_note)


def get_payment_available_credit(*, payment) -> Decimal:
    """Credit a payment still holds: its unapplied allocation less refunds."""
    return get_payment_unapplied_amount(payment=payment) - get_refunded_amount(payment=payment)


def get_outstanding_invoices(*, organization):
    """Invoices with a positive amount still due — SENT/PARTIALLY_PAID only
    (DRAFT has no financial effect yet, PAID/VOID have none left)."""
    from sales.models.invoice import Invoice, InvoiceStatus

    invoices = Invoice.objects.filter(organization=organization, status__in=[InvoiceStatus.SENT, InvoiceStatus.PARTIALLY_PAID])
    return [invoice for invoice in invoices if get_invoice_amount_due(invoice=invoice) > 0]


def get_overdue_invoices(*, organization, as_of=None):
    """Outstanding invoices past due_date — computed on demand, never a
    stored 'overdue' status transition (see InvoiceStatus.OVERDUE)."""
    import datetime as _datetime

    as_of = as_of or _datetime.date.today()
    return [invoice for invoice in get_outstanding_invoices(organization=organization) if invoice.due_date < as_of]


def annotate_invoice_settlement(queryset):
    """Adds ``amount_paid``, ``amount_credited`` and ``amount_due`` to an Invoice queryset as SQL
    subqueries - the SAME definitions as ``get_invoice_amount_paid``/``_credited``/``_due`` above
    (payment allocations against the invoice; ISSUED credit notes' ``amount_applied_to_invoice``),
    computed in one query instead of two per invoice. Used by the dashboards; parity with the
    per-invoice functions is asserted in reports/tests/test_dashboard.py."""
    from sales.models.credit_note import CreditNote, CreditNoteStatus
    from sales.models.payment import PaymentAllocation

    paid = (
        PaymentAllocation.objects.filter(invoice=OuterRef("pk"))
        .order_by()
        .values("invoice")
        .annotate(total=Sum("amount"))
        .values("total")
    )
    credited = (
        CreditNote.objects.filter(source_invoice=OuterRef("pk"), status=CreditNoteStatus.ISSUED)
        .order_by()
        .values("source_invoice")
        .annotate(total=Sum("amount_applied_to_invoice"))
        .values("total")
    )
    return queryset.annotate(
        amount_paid=Coalesce(Subquery(paid, output_field=_MONEY), Value(Decimal("0")), output_field=_MONEY),
        amount_credited=Coalesce(Subquery(credited, output_field=_MONEY), Value(Decimal("0")), output_field=_MONEY),
    ).annotate(amount_due=invoice_receivable_amount_expression() - F("amount_paid") - F("amount_credited"))


# --- customer opening balances (models/opening_balance.py) ---------------------------------------


def get_opening_balance_amount_paid(*, opening_balance) -> Decimal:
    from sales.models.payment import PaymentAllocation

    total = PaymentAllocation.objects.filter(opening_balance=opening_balance).aggregate(total=Sum("amount"))["total"]
    return total or Decimal("0")


def get_opening_balance_amount_due(*, opening_balance) -> Decimal:
    """Zero for a void opening balance (it was reversed); otherwise amount less payments applied."""
    from sales.models.opening_balance import OpeningBalanceStatus

    if opening_balance.status == OpeningBalanceStatus.VOID:
        return Decimal("0")
    return opening_balance.amount - get_opening_balance_amount_paid(opening_balance=opening_balance)


def annotate_opening_balance_settlement(queryset):
    """``amount_paid`` and ``amount_due`` as SQL subqueries - the same definitions as the two functions
    above for OPEN rows (filter VOID out before relying on amount_due)."""
    from sales.models.payment import PaymentAllocation

    paid = (
        PaymentAllocation.objects.filter(opening_balance=OuterRef("pk"))
        .order_by()
        .values("opening_balance")
        .annotate(total=Sum("amount"))
        .values("total")
    )
    return queryset.annotate(
        amount_paid=Coalesce(Subquery(paid, output_field=_MONEY), Value(Decimal("0")), output_field=_MONEY),
    ).annotate(amount_due=F("amount") - F("amount_paid"))


def get_outstanding_opening_balances(*, organization):
    """OPEN opening balances with something still due, settlement annotated - the receivables
    counterpart of get_outstanding_invoices."""
    from sales.models.opening_balance import CustomerOpeningBalance, OpeningBalanceStatus

    return annotate_opening_balance_settlement(
        CustomerOpeningBalance.objects.filter(organization=organization, status=OpeningBalanceStatus.OPEN)
        .select_related("customer")
    ).filter(amount_due__gt=0)
