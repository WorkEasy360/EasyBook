"""Customer refunds: paying back credit held for a customer (sales/CLAUDE.md).

A refund releases credit that already sits on a liability account - the
excess of an issued credit note, or the unapplied part of a payment - and pays
it out of a bank/cash account: Dr customer credit (liability) / Cr bank. It is
not a tax event (the credit note already reversed the tax) and never touches an
invoice.
"""

import uuid
from decimal import Decimal

from django.db import transaction

from accounting.models.account import AccountType
from accounting.models.journal import JournalLine
from accounting.services.currency import assert_base_currency
from accounts.services import allocate_sequence_number
from audit.models import AuditLog
from audit.services import record as record_audit
from core.exceptions import ApplicationError
from sales.accounting_bridge import post_sales_journal
from sales.models.credit_note import CreditNote, CreditNoteStatus
from sales.models.payment import CustomerPayment, PaymentMethod
from sales.models.refund import CustomerRefund
from sales.selectors import get_credit_note_available_credit, get_payment_available_credit

REFUND_NUMBER_SEQUENCE_KEY = "refund"


def _payment_credit_account(payment):
    """The liability the payment's own posted journal credited with its
    unapplied part. record_payment credits receivables (assets) for allocated
    amounts and exactly one liability for the remainder, so exactly one
    liability credit line exists when there is anything to refund."""
    lines = JournalLine.objects.filter(
        journal_entry_id=payment.accounting_journal_id, credit__gt=0, account__account_type=AccountType.LIABILITY
    ).select_related("account")
    accounts = {line.account_id: line.account for line in lines}
    if len(accounts) != 1:
        raise ApplicationError(
            "Cannot tell which account holds this payment's unapplied credit.", code="payment_credit_account_unknown"
        )
    return next(iter(accounts.values()))


@transaction.atomic
def record_refund(
    *,
    organization,
    refund_date,
    amount: Decimal,
    source_account,
    credit_note_id=None,
    payment_id=None,
    payment_method: str = PaymentMethod.OTHER,
    reference: str = "",
    notes: str = "",
    actor=None,
) -> CustomerRefund:
    """Refunds ``amount`` of the credit held on ONE credit note or ONE payment.

    The source row is locked (``select_for_update``) before its available
    credit is read, so two concurrent refunds of the same credit cannot both
    pass the check - the same pattern record_payment uses for invoices. Like a
    payment there is no DRAFT/POSTED status, so duplicate-request safety at the
    API is the ``Idempotency-Key`` header (core.idempotency).
    """
    if (credit_note_id is None) == (payment_id is None):
        raise ApplicationError("Refund exactly one credit note or one payment.", code="refund_source_required")
    if amount <= 0:
        raise ApplicationError("Refund amount must be positive.", code="refund_amount_invalid")
    if source_account.organization_id != organization.id:
        raise ApplicationError("source_account must belong to the posting organization.", code="cross_org_reference")
    if source_account.account_type != AccountType.ASSET:
        raise ApplicationError(
            "source_account must be an asset (bank or cash) account.", code="invalid_account_type"
        )

    credit_note = payment = None
    if credit_note_id is not None:
        try:
            credit_note = CreditNote.objects.select_for_update().get(id=credit_note_id, organization=organization)
        except CreditNote.DoesNotExist:
            raise ApplicationError("Credit note not found.", code="credit_note_not_found", status_code=404)
        if credit_note.status != CreditNoteStatus.ISSUED:
            raise ApplicationError("Only an issued credit note can be refunded.", code="credit_note_not_refundable")
        available = get_credit_note_available_credit(credit_note=credit_note)
        customer, currency, source_date = credit_note.customer, credit_note.currency, credit_note.credit_note_date
        credit_account = credit_note.unapplied_credit_account
        label = credit_note.credit_note_number
    else:
        try:
            payment = CustomerPayment.objects.select_for_update().get(id=payment_id, organization=organization)
        except CustomerPayment.DoesNotExist:
            raise ApplicationError("Payment not found.", code="payment_not_found", status_code=404)
        available = get_payment_available_credit(payment=payment)
        customer, currency, source_date = payment.customer, payment.currency, payment.payment_date
        credit_account = _payment_credit_account(payment) if available > 0 else None
        label = payment.payment_number

    if available <= 0:
        raise ApplicationError(f"{label} holds no credit to refund.", code="no_refundable_credit")
    if amount > available:
        raise ApplicationError(
            f"Refund ({amount}) exceeds the credit {label} still holds ({available}).", code="refund_exceeds_credit"
        )
    if credit_account is None:
        raise ApplicationError(
            "Cannot tell which account holds this credit.", code="credit_account_unknown"
        )
    if refund_date < source_date:
        raise ApplicationError(
            f"A refund cannot be dated before {label} ({source_date}).", code="refund_before_source"
        )
    assert_base_currency(organization=organization, currency=currency)

    refund_number = allocate_sequence_number(
        organization_id=organization.id, key=REFUND_NUMBER_SEQUENCE_KEY, prefix="RF-"
    )
    # Append-only like CustomerPayment: the journal must exist before the one create().
    refund_id = uuid.uuid4()
    journal = post_sales_journal(
        organization=organization,
        posting_date=refund_date,
        currency=currency,
        lines=[
            {"account_id": credit_account.id, "debit": amount},
            {"account_id": source_account.id, "credit": amount},
        ],
        memo=f"Refund {refund_number} of {label}",
        source_type="sales.CustomerRefund",
        source_id=str(refund_id),
        actor=actor,
    )
    refund = CustomerRefund.objects.create(
        id=refund_id,
        organization=organization,
        customer=customer,
        refund_number=refund_number,
        refund_date=refund_date,
        amount=amount,
        currency=currency,
        payment_method=payment_method,
        reference=reference,
        source_credit_note=credit_note,
        source_payment=payment,
        source_account=source_account,
        credit_account=credit_account,
        accounting_journal=journal,
        notes=notes,
        created_by=actor,
    )
    record_audit(
        organization_id=organization.id,
        actor=actor,
        action=AuditLog.Action.CREATE,
        object_type="sales.CustomerRefund",
        object_id=refund.id,
        changes={
            "refund_number": refund_number, "amount": str(amount), "source": label,
            "credit_available_before": str(available),
        },
    )
    return refund
