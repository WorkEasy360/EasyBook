"""Dashboards: the Home business summary, the Sales overview and the Purchases overview.

Nothing here is a new accounting definition. Every figure is read from the selector that already owns it,
so a dashboard total always equals the report a card opens:

- Sales / Expenses / Net Profit (Home) - ``pnl.get_profit_and_loss``: posted journal lines on income and
  expense accounts, by posting date. Sales = ``revenue`` (operating income); Expenses = COGS + operating
  expenses + other expense; Net Profit = ``net_profit``. The monthly chart uses the same aggregate
  grouped by month, and its months sum to the P&L totals (tested).
- Receivables / Payables - the outstanding invoices/bills behind the AR/AP ageing reports (SENT/
  PARTIALLY_PAID invoices plus OPEN customer opening balances, OPEN/PARTIALLY_PAID bills plus OPEN vendor
  opening balances, with an amount due after allocations and issued credits). "Overdue" is due_date before the as-of date, as in ``get_overdue_invoices``. These are
  AS-OF balances, never period amounts.
- Cash & Bank - book balances of bank-kind ``BankAccount`` ledgers, the same definition the Cash Flow
  statement's closing cash uses. A credit card is a liability and is not cash.
- GST - ``tax.get_gstr3b_summary``: outward tax (3.1, including the reverse-charge liability in 3.1(d))
  and eligible ITC (4A). The difference is reported as "before set-off": the statutory utilisation order
  is not modelled here and the dashboard does not claim it.
- Sales overview totals key on ``Invoice.invoice_date`` and include GST, as Sales by Customer does;
  collections are customer payments by ``payment_date``.

Invoice payment state (the Sales overview's donut) is ONE mutually exclusive classification of issued
invoices: paid (nothing due) > overdue (due, past due date) > part-paid (something settled) > unpaid.
Drafts and voided invoices are never in it - they are counted separately and labelled as such.
"""

import datetime
from collections import defaultdict
from decimal import Decimal

from django.db.models import Count, Q, Sum
from django.db.models.functions import TruncMonth

from reports.selectors.classification import classify_expense, classify_income
from reports.selectors.params import compute_variance

ZERO = Decimal("0")
ONE_DAY = datetime.timedelta(days=1)
#: How many rows a dashboard list returns. A dashboard is a summary: "View all" opens the report.
LIST_LIMIT = 5
TABLE_LIMIT = 10

PAID = "paid"
OVERDUE = "overdue"
PART_PAID = "part_paid"
UNPAID = "unpaid"
PAYMENT_STATES = (PAID, PART_PAID, UNPAID, OVERDUE)


# --- periods ------------------------------------------------------------------------------------------


def previous_period(*, from_date: datetime.date, to_date: datetime.date) -> tuple[datetime.date, datetime.date]:
    """The period of the same length that ends the day before ``from_date``.

    A financial year compares with the previous financial year, a quarter with the previous quarter;
    a month of 30 days compares with the 30 days before it."""
    length = to_date - from_date
    previous_to = from_date - ONE_DAY
    return previous_to - length, previous_to


def month_starts(*, from_date: datetime.date, to_date: datetime.date) -> list[datetime.date]:
    months = []
    cursor = from_date.replace(day=1)
    while cursor <= to_date:
        months.append(cursor)
        cursor = (cursor.replace(day=28) + datetime.timedelta(days=4)).replace(day=1)
    return months


def _month_key(value) -> str:
    if isinstance(value, datetime.datetime):
        value = value.date()
    return value.strftime("%Y-%m")


# --- shared classifications ---------------------------------------------------------------------------


def payment_state(*, amount_due: Decimal, settled: Decimal, due_date: datetime.date, as_of: datetime.date) -> str:
    """One state per issued invoice/bill, never two: see the module docstring."""
    if amount_due <= ZERO:
        return PAID
    if due_date < as_of:
        return OVERDUE
    if settled > ZERO:
        return PART_PAID
    return UNPAID


def _change(current: Decimal, previous: Decimal) -> dict:
    variance = compute_variance(current=current, previous=previous)
    return {"amount": current, "previous": previous, "change_percent": variance["variance_percent"]}


# --- Home: profit and loss ----------------------------------------------------------------------------


def monthly_profit_and_loss(*, organization, from_date, to_date) -> list[dict]:
    """Sales (operating income) and expenses (COGS + operating + other expense) per calendar month, from
    the P&L's own aggregate grouped by month: one query, and the months add up to the P&L totals."""
    from accounting.models.account import Account, AccountType
    from accounting.models.journal import LEDGER_STATUSES, JournalLine

    rows = (
        JournalLine.objects.filter(
            organization=organization,
            journal_entry__status__in=LEDGER_STATUSES,
            account__account_type__in=[AccountType.INCOME, AccountType.EXPENSE],
            journal_entry__posting_date__gte=from_date,
            journal_entry__posting_date__lte=to_date,
        )
        .annotate(month=TruncMonth("journal_entry__posting_date"))
        .values("month", "account_id")
        .annotate(debit=Sum("base_debit"), credit=Sum("base_credit"))
        .order_by()
    )
    rows = list(rows)
    accounts = {
        account.id: account
        for account in Account.objects.filter(organization=organization, id__in={row["account_id"] for row in rows})
    }
    sales = defaultdict(lambda: ZERO)
    expenses = defaultdict(lambda: ZERO)
    for row in rows:
        account = accounts.get(row["account_id"])
        if account is None:
            continue
        key = _month_key(row["month"])
        debit, credit = row["debit"] or ZERO, row["credit"] or ZERO
        if account.account_type == AccountType.INCOME:
            if classify_income(account) == "operating_income":
                sales[key] += credit - debit
        elif classify_expense(account) in ("cogs", "operating_expenses", "other_expense"):
            expenses[key] += debit - credit
    return [
        {"month": _month_key(month), "sales": sales[_month_key(month)], "expenses": expenses[_month_key(month)]}
        for month in month_starts(from_date=from_date, to_date=to_date)
    ]


def _pnl_figures(totals: dict) -> dict:
    return {
        "sales": totals["revenue"],
        "expenses": totals["cogs"] + totals["operating_expenses"] + totals["other_expense"],
        "net_profit": totals["net_profit"],
    }


# --- receivables and payables -------------------------------------------------------------------------


def outstanding_invoices(*, organization):
    """SENT/PARTIALLY_PAID invoices with something still due, with their settlement annotated - the
    set ``sales.selectors.get_outstanding_invoices`` returns."""
    from sales.models.invoice import Invoice, InvoiceStatus
    from sales.selectors import annotate_invoice_settlement

    return annotate_invoice_settlement(
        Invoice.objects.filter(
            organization=organization, status__in=[InvoiceStatus.SENT, InvoiceStatus.PARTIALLY_PAID]
        ).select_related("customer")
    ).filter(amount_due__gt=ZERO)


def outstanding_bills(*, organization):
    from purchases.models.bill import Bill, BillStatus
    from purchases.selectors import annotate_bill_settlement

    return annotate_bill_settlement(
        Bill.objects.filter(
            organization=organization, status__in=[BillStatus.OPEN, BillStatus.PARTIALLY_PAID]
        ).select_related("vendor")
    ).filter(amount_due__gt=ZERO)


def _split_by_due(queryset, *, as_of) -> dict:
    current = queryset.filter(due_date__gte=as_of).aggregate(amount=Sum("amount_due"), count=Count("id"))
    overdue = queryset.filter(due_date__lt=as_of).aggregate(amount=Sum("amount_due"), count=Count("id"))
    current_amount, overdue_amount = current["amount"] or ZERO, overdue["amount"] or ZERO
    return {
        "amount": current_amount + overdue_amount,
        "count": current["count"] + overdue["count"],
        "current_amount": current_amount,
        "current_count": current["count"],
        "overdue_amount": overdue_amount,
        "overdue_count": overdue["count"],
    }


def receivables_position(*, organization, as_of) -> dict:
    """Outstanding invoices plus outstanding customer opening balances - the two document kinds the AR
    ageing report is built from."""
    from sales.selectors import get_outstanding_opening_balances

    invoices = _split_by_due(outstanding_invoices(organization=organization), as_of=as_of)
    openings = _split_by_due(get_outstanding_opening_balances(organization=organization), as_of=as_of)
    return {key: invoices[key] + openings[key] for key in invoices}


def payables_position(*, organization, as_of) -> dict:
    """Outstanding bills plus outstanding vendor opening balances - the two document kinds the AP
    ageing report is built from."""
    from purchases.selectors import get_outstanding_vendor_opening_balances

    bills = _split_by_due(outstanding_bills(organization=organization), as_of=as_of)
    openings = _split_by_due(get_outstanding_vendor_opening_balances(organization=organization), as_of=as_of)
    return {key: bills[key] + openings[key] for key in bills}


def cash_and_bank_position(*, organization, as_of) -> dict:
    from banking.models.bank_account import BankAccount, BankAccountKind
    from banking.selectors import get_book_balance

    accounts = list(BankAccount.objects.filter(organization=organization, kind=BankAccountKind.BANK))
    return {
        "amount": sum((get_book_balance(bank_account=account, as_of=as_of) for account in accounts), ZERO),
        "account_count": len(accounts),
        "configured": bool(accounts),
    }


# --- setup, stock, activity, tax ----------------------------------------------------------------------


def setup_checklist(*, organization, as_of) -> list[dict]:
    """Each step is read from the data that completes it - never stored, never assumed.

    "Configure invoice template" has no backing setting in this release: it is reported as unavailable
    rather than shown as done or as a link to nowhere."""
    from accounting.models.journal import LEDGER_STATUSES, JournalEntry
    from accounts.models import FiscalYear
    from items.models.item import Item

    return [
        {
            "key": "business",
            "label": "Add business & financial year",
            "done": bool(organization.name)
            and FiscalYear.objects.filter(organization=organization, start_date__lte=as_of, end_date__gte=as_of).exists(),
            "available": True,
        },
        {"key": "tax", "label": "Set up tax (GST)", "done": bool(organization.gstin), "available": True},
        {
            "key": "items",
            "label": "Add products / services",
            "done": Item.objects.filter(organization=organization).exists(),
            "available": True,
        },
        {
            "key": "opening_balances",
            "label": "Add opening balances",
            "done": JournalEntry.objects.filter(
                organization=organization, source_type="opening_balance", status__in=LEDGER_STATUSES
            ).exists(),
            "available": True,
        },
        {"key": "invoice_template", "label": "Configure invoice template", "done": False, "available": False},
    ]


def inventory_in_use(*, organization) -> bool:
    """Inventory is "enabled" for an organization when it tracks stock on at least one item - there is no
    separate switch, and a services-only business never sees stock panels."""
    from items.models.item import Item

    return Item.objects.filter(organization=organization, track_inventory=True).exists()


def low_stock(*, organization) -> dict:
    from reports.selectors.inventory import get_low_stock_report

    if not inventory_in_use(organization=organization):
        return {"enabled": False, "count": 0, "items": []}
    rows = get_low_stock_report(organization=organization)
    rows.sort(key=lambda row: (row["on_hand"] - row["reorder_level"], row["item_name"]))
    return {"enabled": True, "count": len(rows), "items": rows[:LIST_LIMIT]}


#: (type, permission, direction). ``direction`` says whether money moved: an invoice or a bill is a claim,
#: not cash - it is never shown as money in or out.
TRANSACTION_TYPES = {
    "invoice": ("sales.view_invoices", "none"),
    "credit_note": ("sales.view_credit_notes", "none"),
    "payment_received": ("sales.view_payments", "in"),
    "bill": ("purchases.view_bills", "none"),
    "vendor_credit": ("purchases.view_vendor_credits", "none"),
    "expense": ("purchases.view_expenses", "out"),
    "payment_made": ("purchases.view_vendor_payments", "out"),
}


def recent_transactions(*, organization, allowed, limit=LIST_LIMIT) -> list[dict]:
    """The latest issued documents and money movements the caller may see (``allowed(permission)``).

    Drafts and voided documents are not activity; each type is fetched with its own small LIMIT and the
    union is sorted, so the cost does not grow with the organization's history."""
    from purchases.models.bill import Bill, BillStatus
    from purchases.models.expense import Expense, ExpenseStatus
    from purchases.models.payment import VendorPayment
    from purchases.models.vendor_credit import VendorCredit, VendorCreditStatus
    from sales.models.credit_note import CreditNote, CreditNoteStatus
    from sales.models.invoice import Invoice, InvoiceStatus
    from sales.models.payment import CustomerPayment

    sources = {
        "invoice": lambda: [
            (i.id, i.invoice_number, i.customer.display_name, i.total, i.invoice_date, i.created_at)
            for i in Invoice.objects.filter(organization=organization)
            .exclude(status__in=[InvoiceStatus.DRAFT, InvoiceStatus.VOID])
            .select_related("customer")
            .order_by("-invoice_date", "-created_at")[:limit]
        ],
        "credit_note": lambda: [
            (c.id, c.credit_note_number, c.customer.display_name, c.total, c.credit_note_date, c.created_at)
            for c in CreditNote.objects.filter(organization=organization, status=CreditNoteStatus.ISSUED)
            .select_related("customer")
            .order_by("-credit_note_date", "-created_at")[:limit]
        ],
        "payment_received": lambda: [
            (p.id, p.payment_number, p.customer.display_name, p.amount, p.payment_date, p.created_at)
            for p in CustomerPayment.objects.filter(organization=organization)
            .select_related("customer")
            .order_by("-payment_date", "-created_at")[:limit]
        ],
        "bill": lambda: [
            (b.id, b.bill_number, b.vendor.display_name, b.total, b.bill_date, b.created_at)
            for b in Bill.objects.filter(organization=organization)
            .exclude(status__in=[BillStatus.DRAFT, BillStatus.VOID])
            .select_related("vendor")
            .order_by("-bill_date", "-created_at")[:limit]
        ],
        "vendor_credit": lambda: [
            (v.id, v.credit_number, v.vendor.display_name, v.total, v.credit_date, v.created_at)
            for v in VendorCredit.objects.filter(organization=organization, status=VendorCreditStatus.ISSUED)
            .select_related("vendor")
            .order_by("-credit_date", "-created_at")[:limit]
        ],
        "expense": lambda: [
            (
                e.id,
                e.expense_number,
                e.vendor.display_name if e.vendor_id else (e.description or e.expense_account.name),
                e.total,
                e.expense_date,
                e.created_at,
            )
            for e in Expense.objects.filter(organization=organization, status=ExpenseStatus.POSTED)
            .select_related("vendor", "expense_account")
            .order_by("-expense_date", "-created_at")[:limit]
        ],
        "payment_made": lambda: [
            (p.id, p.payment_number, p.vendor.display_name, p.amount, p.payment_date, p.created_at)
            for p in VendorPayment.objects.filter(organization=organization)
            .select_related("vendor")
            .order_by("-payment_date", "-created_at")[:limit]
        ],
    }
    rows = []
    for kind, (permission, direction) in TRANSACTION_TYPES.items():
        if not allowed(permission):
            continue
        for record_id, number, party, amount, date, created_at in sources[kind]():
            rows.append(
                {
                    "type": kind,
                    "id": record_id,
                    "number": number,
                    "party": party,
                    "amount": amount,
                    "date": date,
                    "direction": direction,
                    "_created_at": created_at,
                }
            )
    rows.sort(key=lambda row: (row["date"], row["_created_at"]), reverse=True)
    for row in rows:
        del row["_created_at"]
    return rows[:limit]


def _tax_heads(bucket: dict) -> Decimal:
    return sum((bucket.get(head, ZERO) for head in ("cgst", "sgst", "igst", "cess")), ZERO)


def gst_position(*, organization, from_date, to_date) -> dict:
    from reports.selectors.tax import get_gstr3b_summary

    summary = get_gstr3b_summary(organization=organization, date_from=from_date, date_to=to_date)
    outward = summary["outward"]
    output_tax = sum(
        (_tax_heads(outward[key]) for key in ("taxable", "zero_rated", "nil_exempt", "inward_reverse_charge")),
        ZERO,
    )
    input_tax = _tax_heads(summary["itc"]["all_other"]) + _tax_heads(summary["itc"]["reverse_charge"])
    net = output_tax - input_tax
    return {
        "period": {"from_date": from_date, "to_date": to_date},
        "output_tax": output_tax,
        "input_tax": input_tax,
        "net_before_set_off": net,
        "position": "payable" if net > ZERO else ("credit" if net < ZERO else "nil"),
    }


# --- Home ---------------------------------------------------------------------------------------------


def get_business_summary(*, organization, from_date, to_date, as_of, allowed) -> dict:
    """The Home dashboard. ``allowed(permission)`` answers for the caller's role: a panel the role may not
    see is ``None``, never an empty figure that could be mistaken for zero."""
    from reports.selectors.pnl import get_profit_and_loss

    comparison_from, comparison_to = previous_period(from_date=from_date, to_date=to_date)
    pnl = get_profit_and_loss(
        organization=organization,
        from_date=from_date,
        to_date=to_date,
        comparison_from=comparison_from,
        comparison_to=comparison_to,
    )
    current, previous = _pnl_figures(pnl["totals"]), _pnl_figures(pnl["comparison_totals"])

    return {
        "period": {"from_date": from_date, "to_date": to_date},
        "comparison_period": {"from_date": comparison_from, "to_date": comparison_to},
        "as_of_date": as_of,
        "kpis": {
            "sales": _change(current["sales"], previous["sales"]),
            "expenses": _change(current["expenses"], previous["expenses"]),
            "net_profit": _change(current["net_profit"], previous["net_profit"]),
            "receivables": receivables_position(organization=organization, as_of=as_of),
            "payables": payables_position(organization=organization, as_of=as_of),
            "cash_and_bank": cash_and_bank_position(organization=organization, as_of=as_of),
        },
        "monthly": monthly_profit_and_loss(organization=organization, from_date=from_date, to_date=to_date),
        "setup_checklist": setup_checklist(organization=organization, as_of=as_of),
        "low_stock": low_stock(organization=organization) if allowed("inventory.view") else None,
        "recent_transactions": recent_transactions(organization=organization, allowed=allowed),
        "gst": gst_position(organization=organization, from_date=from_date, to_date=to_date)
        if allowed("compliance.view_returns")
        else None,
    }


# --- Sales overview -----------------------------------------------------------------------------------


def _issued_invoices(*, organization, from_date, to_date):
    from sales.models.invoice import Invoice, InvoiceStatus
    from sales.selectors import annotate_invoice_settlement

    return annotate_invoice_settlement(
        Invoice.objects.filter(organization=organization, invoice_date__gte=from_date, invoice_date__lte=to_date)
        .exclude(status__in=[InvoiceStatus.DRAFT, InvoiceStatus.VOID])
        .select_related("customer")
    )


def invoice_row(invoice, *, as_of) -> dict:
    settled = invoice.amount_paid + invoice.amount_credited
    return {
        "id": invoice.id,
        "invoice_number": invoice.invoice_number,
        "customer_id": invoice.customer_id,
        "customer_name": invoice.customer.display_name,
        "invoice_date": invoice.invoice_date,
        "due_date": invoice.due_date,
        "total": invoice.total,
        "received": invoice.amount_paid,
        "credited": invoice.amount_credited,
        "balance": invoice.amount_due,
        "status": invoice.status,
        "payment_state": payment_state(
            amount_due=invoice.amount_due, settled=settled, due_date=invoice.due_date, as_of=as_of
        ),
    }


def invoice_status_breakdown(*, organization, from_date, to_date, as_of) -> dict:
    from sales.models.invoice import Invoice, InvoiceStatus

    states = {state: {"count": 0, "amount": ZERO} for state in PAYMENT_STATES}
    for invoice in _issued_invoices(organization=organization, from_date=from_date, to_date=to_date):
        state = payment_state(
            amount_due=invoice.amount_due,
            settled=invoice.amount_paid + invoice.amount_credited,
            due_date=invoice.due_date,
            as_of=as_of,
        )
        states[state]["count"] += 1
        states[state]["amount"] += invoice.total
    excluded = Invoice.objects.filter(
        organization=organization, invoice_date__gte=from_date, invoice_date__lte=to_date
    ).aggregate(
        draft=Count("id", filter=Q(status=InvoiceStatus.DRAFT)),
        void=Count("id", filter=Q(status=InvoiceStatus.VOID)),
    )
    return {
        "total": sum(state["count"] for state in states.values()),
        "states": states,
        "draft_count": excluded["draft"],
        "void_count": excluded["void"],
    }


def _invoiced_total(*, organization, from_date, to_date) -> Decimal:
    from reports.selectors.receivables import _live_invoice_qs

    return _live_invoice_qs(organization=organization, from_date=from_date, to_date=to_date).aggregate(
        total=Sum("total")
    )["total"] or ZERO


def _received_total(*, organization, from_date, to_date) -> Decimal:
    from sales.models.payment import CustomerPayment

    return CustomerPayment.objects.filter(
        organization=organization, payment_date__gte=from_date, payment_date__lte=to_date
    ).aggregate(total=Sum("amount"))["total"] or ZERO


def monthly_sales_and_collections(*, organization, from_date, to_date) -> list[dict]:
    from reports.selectors.receivables import _live_invoice_qs
    from sales.models.payment import CustomerPayment

    sales = {
        _month_key(row["month"]): row["total"] or ZERO
        for row in _live_invoice_qs(organization=organization, from_date=from_date, to_date=to_date)
        .annotate(month=TruncMonth("invoice_date"))
        .values("month")
        .annotate(total=Sum("total"))
        .order_by()
    }
    collections = {
        _month_key(row["month"]): row["total"] or ZERO
        for row in CustomerPayment.objects.filter(
            organization=organization, payment_date__gte=from_date, payment_date__lte=to_date
        )
        .annotate(month=TruncMonth("payment_date"))
        .values("month")
        .annotate(total=Sum("amount"))
        .order_by()
    }
    return [
        {
            "month": _month_key(month),
            "sales": sales.get(_month_key(month), ZERO),
            "collections": collections.get(_month_key(month), ZERO),
        }
        for month in month_starts(from_date=from_date, to_date=to_date)
    ]


def top_customers(*, organization, from_date, to_date) -> list[dict]:
    from reports.selectors.receivables import get_sales_by_customer

    rows = get_sales_by_customer(organization=organization, from_date=from_date, to_date=to_date)[:LIST_LIMIT]
    balances = {
        row["customer_id"]: row["balance"]
        for row in outstanding_invoices(organization=organization)
        .filter(customer_id__in=[row["customer_id"] for row in rows])
        .values("customer_id")
        .annotate(balance=Sum("amount_due"))
        .order_by()
    }
    return [{**row, "outstanding": balances.get(row["customer_id"], ZERO)} for row in rows]


def recurring_invoice_profiles(*, organization) -> list[dict]:
    from sales.models.recurring_invoice import RecurringInvoiceTemplate

    return [
        {
            "id": template.id,
            "customer_id": template.customer_id,
            "customer_name": template.customer.display_name,
            "frequency": template.frequency,
            "next_run_at": template.next_run_at,
            "end_date": template.end_date,
            "is_active": template.is_active,
        }
        for template in RecurringInvoiceTemplate.objects.filter(organization=organization)
        .select_related("customer")
        .order_by("-is_active", "next_run_at")[:TABLE_LIMIT]
    ]


def get_sales_overview(*, organization, from_date, to_date, as_of, allowed) -> dict:
    comparison_from, comparison_to = previous_period(from_date=from_date, to_date=to_date)
    receivables = receivables_position(organization=organization, as_of=as_of)
    breakdown = invoice_status_breakdown(organization=organization, from_date=from_date, to_date=to_date, as_of=as_of)
    paid_count = breakdown["states"][PAID]["count"]

    recent = _issued_invoices(organization=organization, from_date=from_date, to_date=to_date).order_by(
        "-invoice_date", "-created_at"
    )[:TABLE_LIMIT]
    overdue = outstanding_invoices(organization=organization).filter(due_date__lt=as_of).order_by("due_date")[
        :TABLE_LIMIT
    ]

    return {
        "period": {"from_date": from_date, "to_date": to_date},
        "comparison_period": {"from_date": comparison_from, "to_date": comparison_to},
        "as_of_date": as_of,
        "kpis": {
            "total_sales": _change(
                _invoiced_total(organization=organization, from_date=from_date, to_date=to_date),
                _invoiced_total(organization=organization, from_date=comparison_from, to_date=comparison_to),
            ),
            "invoices": {
                "count": breakdown["total"],
                "paid_count": paid_count,
                "pending_count": breakdown["total"] - paid_count,
            },
            "amount_received": _change(
                _received_total(organization=organization, from_date=from_date, to_date=to_date),
                _received_total(organization=organization, from_date=comparison_from, to_date=comparison_to),
            ),
            "outstanding": {"amount": receivables["amount"], "count": receivables["count"]},
            "overdue": {"amount": receivables["overdue_amount"], "count": receivables["overdue_count"]},
        },
        "monthly": monthly_sales_and_collections(organization=organization, from_date=from_date, to_date=to_date),
        "invoice_status": breakdown,
        "recent_invoices": [invoice_row(invoice, as_of=as_of) for invoice in recent],
        "overdue_invoices": [invoice_row(invoice, as_of=as_of) for invoice in overdue],
        "recurring_invoices": recurring_invoice_profiles(organization=organization)
        if allowed("sales.view_recurring_invoices")
        else None,
        "top_customers": top_customers(organization=organization, from_date=from_date, to_date=to_date),
    }


# --- Purchases overview -------------------------------------------------------------------------------


def _billed_total(*, organization, from_date, to_date) -> Decimal:
    from reports.selectors.payables import _live_bill_qs

    return _live_bill_qs(organization=organization, from_date=from_date, to_date=to_date).aggregate(
        total=Sum("total")
    )["total"] or ZERO


def _posted_expenses(*, organization, from_date, to_date):
    from purchases.models.expense import Expense, ExpenseStatus

    return Expense.objects.filter(
        organization=organization,
        status=ExpenseStatus.POSTED,
        expense_date__gte=from_date,
        expense_date__lte=to_date,
    )


def _expense_total(*, organization, from_date, to_date) -> Decimal:
    return _posted_expenses(organization=organization, from_date=from_date, to_date=to_date).aggregate(
        total=Sum("total")
    )["total"] or ZERO


def _paid_total(*, organization, from_date, to_date) -> Decimal:
    from purchases.models.payment import VendorPayment

    return VendorPayment.objects.filter(
        organization=organization, payment_date__gte=from_date, payment_date__lte=to_date
    ).aggregate(total=Sum("amount"))["total"] or ZERO


def monthly_purchases_and_expenses(*, organization, from_date, to_date, include_expenses) -> list[dict]:
    from reports.selectors.payables import _live_bill_qs

    bills = {
        _month_key(row["month"]): row["total"] or ZERO
        for row in _live_bill_qs(organization=organization, from_date=from_date, to_date=to_date)
        .annotate(month=TruncMonth("bill_date"))
        .values("month")
        .annotate(total=Sum("total"))
        .order_by()
    }
    expenses = (
        {
            _month_key(row["month"]): row["total"] or ZERO
            for row in _posted_expenses(organization=organization, from_date=from_date, to_date=to_date)
            .annotate(month=TruncMonth("expense_date"))
            .values("month")
            .annotate(total=Sum("total"))
            .order_by()
        }
        if include_expenses
        else {}
    )
    return [
        {
            "month": _month_key(month),
            "purchases": bills.get(_month_key(month), ZERO),
            "expenses": expenses.get(_month_key(month), ZERO) if include_expenses else None,
        }
        for month in month_starts(from_date=from_date, to_date=to_date)
    ]


def bill_row(bill, *, as_of) -> dict:
    return {
        "id": bill.id,
        "bill_number": bill.bill_number,
        "vendor_bill_number": bill.vendor_bill_number,
        "vendor_id": bill.vendor_id,
        "vendor_name": bill.vendor.display_name,
        "bill_date": bill.bill_date,
        "due_date": bill.due_date,
        "total": bill.total,
        "paid": bill.amount_paid,
        "balance": bill.amount_due,
        "status": bill.status,
        "payment_state": payment_state(
            amount_due=bill.amount_due,
            settled=bill.amount_paid + bill.amount_credited,
            due_date=bill.due_date,
            as_of=as_of,
        ),
    }


def get_purchases_overview(*, organization, from_date, to_date, as_of, allowed) -> dict:
    from purchases.models.bill import Bill, BillStatus
    from purchases.selectors import annotate_bill_settlement

    comparison_from, comparison_to = previous_period(from_date=from_date, to_date=to_date)
    payables = payables_position(organization=organization, as_of=as_of)
    can_expenses = allowed("purchases.view_expenses")
    can_payments = allowed("purchases.view_vendor_payments")

    recent_bills = annotate_bill_settlement(
        Bill.objects.filter(organization=organization, bill_date__gte=from_date, bill_date__lte=to_date)
        .exclude(status__in=[BillStatus.DRAFT, BillStatus.VOID])
        .select_related("vendor")
    ).order_by("-bill_date", "-created_at")[:TABLE_LIMIT]

    recent_expenses = None
    if can_expenses:
        recent_expenses = [
            {
                "id": expense.id,
                "expense_number": expense.expense_number,
                "expense_date": expense.expense_date,
                "vendor_name": expense.vendor.display_name if expense.vendor_id else "",
                "category": expense.expense_account.name,
                "description": expense.description,
                "total": expense.total,
            }
            for expense in _posted_expenses(organization=organization, from_date=from_date, to_date=to_date)
            .select_related("vendor", "expense_account")
            .order_by("-expense_date", "-created_at")[:TABLE_LIMIT]
        ]

    return {
        "period": {"from_date": from_date, "to_date": to_date},
        "comparison_period": {"from_date": comparison_from, "to_date": comparison_to},
        "as_of_date": as_of,
        "kpis": {
            "total_purchases": _change(
                _billed_total(organization=organization, from_date=from_date, to_date=to_date),
                _billed_total(organization=organization, from_date=comparison_from, to_date=comparison_to),
            ),
            "total_expenses": _change(
                _expense_total(organization=organization, from_date=from_date, to_date=to_date),
                _expense_total(organization=organization, from_date=comparison_from, to_date=comparison_to),
            )
            if can_expenses
            else None,
            "outstanding_bills": {"amount": payables["amount"], "count": payables["count"]},
            "overdue_bills": {"amount": payables["overdue_amount"], "count": payables["overdue_count"]},
            "payments_made": _change(
                _paid_total(organization=organization, from_date=from_date, to_date=to_date),
                _paid_total(organization=organization, from_date=comparison_from, to_date=comparison_to),
            )
            if can_payments
            else None,
        },
        "monthly": monthly_purchases_and_expenses(
            organization=organization, from_date=from_date, to_date=to_date, include_expenses=can_expenses
        ),
        "recent_bills": [bill_row(bill, as_of=as_of) for bill in recent_bills],
        "recent_expenses": recent_expenses,
    }
