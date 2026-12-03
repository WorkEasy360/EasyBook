from django.conf import settings
from django.db import models

from core.enums import PaymentMethod
from core.models import TenantScopedModel

__all__ = ["CustomerRefund"]


class CustomerRefund(TenantScopedModel):
    """Money paid back to a customer out of credit the organization holds for
    them - the unapplied part of ONE issued credit note or ONE customer
    payment (root CLAUDE.md §27: excess becomes credit, held on a liability
    account). Exactly one source is set (database constraint).

    Append-only from creation, like CustomerPayment: a refund is a completed
    fact the moment it is recorded, numbered and posted in the same atomic
    operation (services/refunds.py). Posts Dr the source's customer-credit
    liability account / Cr ``source_account`` (the bank or cash account the
    money leaves). Never touches an invoice, its lines or its journal.

    ``credit_account`` is the liability debited. It is copied from the source
    at creation (the credit note's ``unapplied_credit_account``, or the
    liability credited by the payment's own journal), never chosen by the
    caller, so a refund can only release credit from the account that holds it.
    """

    customer = models.ForeignKey("sales.Customer", on_delete=models.PROTECT, related_name="refunds")
    refund_number = models.CharField(max_length=32)
    refund_date = models.DateField()
    amount = models.DecimalField(max_digits=18, decimal_places=2)
    currency = models.ForeignKey("accounts.Currency", on_delete=models.PROTECT, related_name="+")
    payment_method = models.CharField(max_length=16, choices=PaymentMethod.choices, default=PaymentMethod.OTHER)
    reference = models.CharField(max_length=255, blank=True)
    source_credit_note = models.ForeignKey(
        "sales.CreditNote", null=True, blank=True, on_delete=models.PROTECT, related_name="refunds"
    )
    source_payment = models.ForeignKey(
        "sales.CustomerPayment", null=True, blank=True, on_delete=models.PROTECT, related_name="refunds"
    )
    source_account = models.ForeignKey("accounting.Account", on_delete=models.PROTECT, related_name="+")
    credit_account = models.ForeignKey("accounting.Account", on_delete=models.PROTECT, related_name="+")
    accounting_journal = models.ForeignKey(
        "accounting.JournalEntry", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    notes = models.TextField(blank=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["organization", "refund_number"], name="uniq_refund_number_per_org"),
            models.CheckConstraint(condition=models.Q(amount__gt=0), name="refund_amount_positive"),
            models.CheckConstraint(
                condition=(
                    models.Q(source_credit_note__isnull=False, source_payment__isnull=True)
                    | models.Q(source_credit_note__isnull=True, source_payment__isnull=False)
                ),
                name="refund_exactly_one_source",
            ),
        ]
        indexes = [
            models.Index(fields=["organization", "customer"]),
            models.Index(fields=["organization", "refund_date"]),
        ]
        ordering = ["-refund_date", "-created_at"]

    def __str__(self):
        return self.refund_number

    def save(self, *args, **kwargs):
        if not self._state.adding:
            raise ValueError("Customer refunds are append-only and cannot be modified.")
        super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        raise ValueError("Customer refunds are append-only and cannot be deleted.")
