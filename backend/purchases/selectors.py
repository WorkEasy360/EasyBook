"""Read-only purchase queries.

Every function here derives its answer from the underlying documents rather
than reading a stored total — the same never-cache-a-cross-document-sum
principle as inventory stock-on-hand, the General Ledger, and
`sales/selectors.py`. Only what Phase 4 actually needs (root CLAUDE.md:
the Reports module is Phase 8, not this one).
"""

from decimal import Decimal

from django.db.models import Case, DecimalField, ExpressionWrapper, F, OuterRef, Subquery, Sum, Value, When
from django.db.models.functions import Coalesce

_MONEY = DecimalField(max_digits=18, decimal_places=2)


def get_received_quantity(*, purchase_order_line) -> Decimal:
    """Sums GoodsReceiptLine quantities linked to this PurchaseOrderLine
    across RECEIVED receipts. Draft and cancelled receipts contribute
    nothing — nothing physically arrived. Never a stored field on
    PurchaseOrderLine."""
    from purchases.models.goods_receipt import GoodsReceiptLine, GoodsReceiptStatus

    total = GoodsReceiptLine.objects.filter(
        source_order_line=purchase_order_line,
        receipt__status=GoodsReceiptStatus.RECEIVED,
    ).aggregate(total=Sum("quantity"))["total"]
    return total or Decimal("0")


def get_billed_quantity(*, purchase_order_line) -> Decimal:
    """Sums BillLine quantities linked to this PurchaseOrderLine across
    non-DRAFT, non-VOID bills. Used by the three-way match to detect
    overbilling against the order."""
    from purchases.models.bill import BillLine, BillStatus

    total = BillLine.objects.filter(
        source_order_line=purchase_order_line,
    ).exclude(
        bill__status__in=[BillStatus.DRAFT, BillStatus.VOID]
    ).aggregate(total=Sum("quantity"))["total"]
    return total or Decimal("0")


def get_billed_quantity_for_receipt_line(*, goods_receipt_line, exclude_bill=None) -> Decimal:
    """Sums BillLine quantities already billed against this GoodsReceiptLine.

    This is the double-billing guard (see purchases/models/bill.py for why it
    is a derived sum rather than a unique constraint). VOID bills are
    excluded, so voiding a bill genuinely frees the receipt line to be billed
    again. DRAFT bills ARE counted: two drafts each claiming the same
    received goods is a mistake worth catching at the point the second draft
    is built, not at posting time when the user has moved on.

    `exclude_bill` lets a bill being edited ignore its own existing lines.
    """
    from purchases.models.bill import BillLine, BillStatus

    qs = BillLine.objects.filter(source_goods_receipt_line=goods_receipt_line).exclude(
        bill__status=BillStatus.VOID
    )
    if exclude_bill is not None:
        qs = qs.exclude(bill=exclude_bill)
    total = qs.aggregate(total=Sum("quantity"))["total"]
    return total or Decimal("0")


def get_bill_amount_paid(*, bill) -> Decimal:
    """Sums VendorPaymentAllocation amounts against this bill — never a
    stored field on Bill. Vendor-advance allocations (bill=None) are excluded
    by the FK filter itself."""
    from purchases.models.payment import VendorPaymentAllocation

    total = VendorPaymentAllocation.objects.filter(bill=bill).aggregate(total=Sum("amount"))["total"]
    return total or Decimal("0")


def get_bill_amount_credited(*, bill) -> Decimal:
    """Sums VendorCredit.amount_applied_to_bill for ISSUED credits against
    this bill — see models/vendor_credit.py for why that field is a frozen
    historical fact rather than something recomputed here."""
    from purchases.models.vendor_credit import VendorCredit, VendorCreditStatus

    total = VendorCredit.objects.filter(
        source_bill=bill, status=VendorCreditStatus.ISSUED
    ).aggregate(total=Sum("amount_applied_to_bill"))["total"]
    return total or Decimal("0")


def get_bill_amount_due(*, bill) -> Decimal:
    """Measured against `Bill.payable_amount` (what posting credited to the
    vendor's payable), never `total` - a TDS or reverse-charge bill is fully
    settled once the vendor has been paid what they are actually owed."""
    return bill.payable_amount - get_bill_amount_paid(bill=bill) - get_bill_amount_credited(bill=bill)


def bill_payable_amount_expression():
    """`Bill.payable_amount` as a SQL expression (parity tested)."""
    return ExpressionWrapper(
        F("total") - F("withholding_amount")
        - Case(When(is_reverse_charge=True, then=F("tax_total")), default=Value(Decimal("0")), output_field=_MONEY),
        output_field=_MONEY,
    )


def get_payment_unapplied_amount(*, payment) -> Decimal:
    """The portion of a VendorPayment held as an unmatched advance with the
    vendor (a VendorPaymentAllocation row with neither a bill nor an opening
    balance)."""
    from purchases.models.payment import VendorPaymentAllocation

    total = VendorPaymentAllocation.objects.filter(
        payment=payment, bill__isnull=True, opening_balance__isnull=True
    ).aggregate(total=Sum("amount"))["total"]
    return total or Decimal("0")


def get_outstanding_bills(*, organization):
    """Bills with a positive amount still owed — OPEN/PARTIALLY_PAID only
    (DRAFT has no financial effect yet, PAID/VOID have none left)."""
    from purchases.models.bill import Bill, BillStatus

    bills = Bill.objects.filter(organization=organization, status__in=[BillStatus.OPEN, BillStatus.PARTIALLY_PAID])
    return [bill for bill in bills if get_bill_amount_due(bill=bill) > 0]


def get_overdue_bills(*, organization, as_of=None):
    """Outstanding bills past due_date — computed on demand, never a stored
    'overdue' status transition (see BillStatus.OVERDUE)."""
    import datetime as _datetime

    as_of = as_of or _datetime.date.today()
    return [bill for bill in get_outstanding_bills(organization=organization) if bill.due_date < as_of]


def annotate_bill_settlement(queryset):
    """Adds ``amount_paid``, ``amount_credited`` and ``amount_due`` to a Bill queryset as SQL
    subqueries - the SAME definitions as ``get_bill_amount_paid``/``_credited``/``_due`` above,
    in one query instead of two per bill. Mirror of ``sales.selectors.annotate_invoice_settlement``;
    parity is asserted in reports/tests/test_dashboard.py."""
    from purchases.models.payment import VendorPaymentAllocation
    from purchases.models.vendor_credit import VendorCredit, VendorCreditStatus

    paid = (
        VendorPaymentAllocation.objects.filter(bill=OuterRef("pk"))
        .order_by()
        .values("bill")
        .annotate(total=Sum("amount"))
        .values("total")
    )
    credited = (
        VendorCredit.objects.filter(source_bill=OuterRef("pk"), status=VendorCreditStatus.ISSUED)
        .order_by()
        .values("source_bill")
        .annotate(total=Sum("amount_applied_to_bill"))
        .values("total")
    )
    return queryset.annotate(
        amount_paid=Coalesce(Subquery(paid, output_field=_MONEY), Value(Decimal("0")), output_field=_MONEY),
        amount_credited=Coalesce(Subquery(credited, output_field=_MONEY), Value(Decimal("0")), output_field=_MONEY),
    ).annotate(amount_due=bill_payable_amount_expression() - F("amount_paid") - F("amount_credited"))

# --- vendor opening balances (models/opening_balance.py) -----------------------------------------


def get_vendor_opening_balance_amount_paid(*, opening_balance) -> Decimal:
    from purchases.models.payment import VendorPaymentAllocation

    total = VendorPaymentAllocation.objects.filter(opening_balance=opening_balance).aggregate(
        total=Sum("amount")
    )["total"]
    return total or Decimal("0")


def get_vendor_opening_balance_amount_due(*, opening_balance) -> Decimal:
    """Zero for a void opening balance (it was reversed); otherwise amount less payments applied."""
    from purchases.models.opening_balance import VendorOpeningBalanceStatus

    if opening_balance.status == VendorOpeningBalanceStatus.VOID:
        return Decimal("0")
    return opening_balance.amount - get_vendor_opening_balance_amount_paid(opening_balance=opening_balance)


def annotate_vendor_opening_balance_settlement(queryset):
    """``amount_paid`` and ``amount_due`` as SQL subqueries - the same definitions as the two functions
    above for OPEN rows (filter VOID out before relying on amount_due). Mirror of
    sales.selectors.annotate_opening_balance_settlement."""
    from purchases.models.payment import VendorPaymentAllocation

    paid = (
        VendorPaymentAllocation.objects.filter(opening_balance=OuterRef("pk"))
        .order_by()
        .values("opening_balance")
        .annotate(total=Sum("amount"))
        .values("total")
    )
    return queryset.annotate(
        amount_paid=Coalesce(Subquery(paid, output_field=_MONEY), Value(Decimal("0")), output_field=_MONEY),
    ).annotate(amount_due=F("amount") - F("amount_paid"))


def get_outstanding_vendor_opening_balances(*, organization):
    """OPEN vendor opening balances with something still due, settlement annotated - the payables
    counterpart of get_outstanding_bills."""
    from purchases.models.opening_balance import VendorOpeningBalance, VendorOpeningBalanceStatus

    return annotate_vendor_opening_balance_settlement(
        VendorOpeningBalance.objects.filter(organization=organization, status=VendorOpeningBalanceStatus.OPEN)
        .select_related("vendor")
    ).filter(amount_due__gt=0)
