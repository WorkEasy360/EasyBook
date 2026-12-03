"""Vendor opening balances: payables carried over from before the books
started (purchases/CLAUDE.md, models/opening_balance.py).

Recording one posts Dr an equity account (for example "Opening Balance
Equity") / Cr payable on the opening date. It is never an expense, never
inventory and never input tax - the purchase and its GST belong to the
previous system's books - so it is deliberately not a Bill. Vendor payments
settle it through VendorPaymentAllocation.opening_balance
(services/payments.py). Mirror of sales/services/opening_balances.py with the
sides swapped.
"""

import uuid
from decimal import Decimal

from django.db import transaction
from django.utils import timezone

from accounting.models.account import AccountType
from accounting.services.currency import assert_base_currency
from accounting.services.posting import reverse_journal
from accounts.services import allocate_sequence_number
from audit.models import AuditLog
from audit.services import record as record_audit
from core.exceptions import ApplicationError
from purchases.accounting_bridge import post_purchase_journal
from purchases.models.opening_balance import VendorOpeningBalance, VendorOpeningBalanceStatus
from purchases.models.vendor import Vendor
from purchases.services.vendors import assert_vendor_usable_for_new_transaction

VENDOR_OPENING_BALANCE_SEQUENCE_KEY = "vendor_opening_balance"


def _assert_account(account, *, organization, account_type, label):
    if account.organization_id != organization.id:
        raise ApplicationError(f"{label} must belong to the posting organization.", code="cross_org_reference")
    if account.account_type != account_type:
        raise ApplicationError(
            f"{label} must be an account of type '{account_type.label}'.", code="invalid_account_type"
        )


@transaction.atomic
def record_vendor_opening_balance(
    *,
    organization,
    vendor_id,
    opening_date,
    amount: Decimal,
    payable_account,
    contra_account,
    currency=None,
    due_date=None,
    reference: str = "",
    notes: str = "",
    actor=None,
) -> VendorOpeningBalance:
    """Records what the organization already owed ``vendor`` on ``opening_date`` and posts it.

    Append-only like a payment: there is no draft, so duplicate-request safety
    at the API is the ``Idempotency-Key`` header (core.idempotency).
    """
    try:
        vendor = Vendor.objects.get(id=vendor_id, organization=organization)
    except Vendor.DoesNotExist:
        raise ApplicationError("Vendor not found.", code="vendor_not_found", status_code=404)
    assert_vendor_usable_for_new_transaction(vendor=vendor)
    if amount <= 0:
        raise ApplicationError("Opening balance amount must be positive.", code="opening_balance_amount_invalid")
    _assert_account(
        payable_account, organization=organization, account_type=AccountType.LIABILITY, label="payable_account"
    )
    _assert_account(contra_account, organization=organization, account_type=AccountType.EQUITY, label="contra_account")
    due_date = due_date or opening_date
    if due_date < opening_date:
        raise ApplicationError("The due date cannot be before the opening date.", code="due_date_before_opening_date")
    currency = currency or organization.default_currency
    assert_base_currency(organization=organization, currency=currency)

    number = allocate_sequence_number(
        organization_id=organization.id, key=VENDOR_OPENING_BALANCE_SEQUENCE_KEY, prefix="VOB-"
    )
    # The journal must exist before the one create(): the row is append-only.
    opening_balance_id = uuid.uuid4()
    journal = post_purchase_journal(
        organization=organization,
        posting_date=opening_date,
        currency=currency,
        lines=[
            {"account_id": contra_account.id, "debit": amount},
            {"account_id": payable_account.id, "credit": amount},
        ],
        memo=f"Opening balance {number} for {vendor.display_name}",
        source_type="purchases.VendorOpeningBalance",
        source_id=str(opening_balance_id),
        actor=actor,
    )
    opening_balance = VendorOpeningBalance.objects.create(
        id=opening_balance_id,
        organization=organization,
        vendor=vendor,
        number=number,
        reference=reference,
        opening_date=opening_date,
        due_date=due_date,
        amount=amount,
        currency=currency,
        payable_account=payable_account,
        contra_account=contra_account,
        accounting_journal=journal,
        notes=notes,
        created_by=actor,
    )
    record_audit(
        organization_id=organization.id,
        actor=actor,
        action=AuditLog.Action.CREATE,
        object_type="purchases.VendorOpeningBalance",
        object_id=opening_balance.id,
        changes={"number": number, "vendor": str(vendor.id), "amount": str(amount), "opening_date": str(opening_date)},
    )
    return opening_balance


@transaction.atomic
def void_vendor_opening_balance(*, opening_balance_id, organization, actor=None) -> VendorOpeningBalance:
    """Reverses an opening balance's journal and marks it void. Refused once a
    payment has been applied to it: the payment would be left settling nothing."""
    try:
        opening_balance = VendorOpeningBalance.objects.select_for_update().get(
            id=opening_balance_id, organization=organization
        )
    except VendorOpeningBalance.DoesNotExist:
        raise ApplicationError("Opening balance not found.", code="opening_balance_not_found", status_code=404)
    if opening_balance.status == VendorOpeningBalanceStatus.VOID:
        return opening_balance
    if opening_balance.payment_allocations.exists():
        raise ApplicationError(
            "A payment has been applied to this opening balance, so it cannot be voided.",
            code="opening_balance_has_payments",
        )

    if opening_balance.accounting_journal_id:
        reverse_journal(
            journal_id=opening_balance.accounting_journal_id,
            organization=organization,
            actor=actor,
            posting_date=timezone.now().date(),
            memo=f"Void of opening balance {opening_balance.number}",
        )
    opening_balance.status = VendorOpeningBalanceStatus.VOID
    opening_balance.voided_by = actor
    opening_balance.voided_at = timezone.now()
    opening_balance.save(update_fields=["status", "voided_by", "voided_at", "updated_at"])
    record_audit(
        organization_id=organization.id,
        actor=actor,
        action=AuditLog.Action.UPDATE,
        object_type="purchases.VendorOpeningBalance",
        object_id=opening_balance.id,
        changes={"status": {"from": VendorOpeningBalanceStatus.OPEN, "to": VendorOpeningBalanceStatus.VOID}},
    )
    return opening_balance
