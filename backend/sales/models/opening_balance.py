from django.conf import settings
from django.db import models

from core.models import TenantScopedModel

__all__ = ["CustomerOpeningBalance", "OpeningBalanceStatus"]


class OpeningBalanceStatus(models.TextChoices):
    OPEN = "open", "Open"
    VOID = "void", "Void"


# The only fields a save() after creation may write: voiding.
_VOID_FIELDS = frozenset({"status", "voided_by", "voided_at", "updated_at"})


class CustomerOpeningBalance(TenantScopedModel):
    """An amount a customer already owed when the organization started keeping
    its books here - one old unpaid invoice (or a lump sum) carried over from
    the previous system. Numbered ``OB-`` and posted at creation, like a
    payment: Dr ``receivable_account`` / Cr ``contra_account`` (an EQUITY
    account such as Opening Balance Equity) on ``opening_date``.

    Deliberately NOT an Invoice: it is not a sale of this period, so it must
    never reach revenue, the GST registers/returns, e-invoicing or the sales
    reports - all of which read Invoice. It joins receivables instead where
    receivables are computed: payments allocate to it (PaymentAllocation.
    opening_balance), and AR ageing, customer balances, the dashboard and the
    customer statement include it. No amount_paid/amount_due columns - derived
    from allocations, like Invoice (sales/selectors.py).

    Immutable after creation except voiding (services/opening_balances.py),
    which reverses its journal and is refused once a payment is applied.
    """

    customer = models.ForeignKey("sales.Customer", on_delete=models.PROTECT, related_name="opening_balances")
    number = models.CharField(max_length=32)
    status = models.CharField(max_length=8, choices=OpeningBalanceStatus.choices, default=OpeningBalanceStatus.OPEN)
    # The previous system's document number, if any (shown on statements and in ageing).
    reference = models.CharField(max_length=255, blank=True)
    opening_date = models.DateField()
    due_date = models.DateField()
    amount = models.DecimalField(max_digits=18, decimal_places=2)
    currency = models.ForeignKey("accounts.Currency", on_delete=models.PROTECT, related_name="+")
    receivable_account = models.ForeignKey("accounting.Account", on_delete=models.PROTECT, related_name="+")
    contra_account = models.ForeignKey("accounting.Account", on_delete=models.PROTECT, related_name="+")
    accounting_journal = models.ForeignKey(
        "accounting.JournalEntry", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    notes = models.TextField(blank=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    voided_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    voided_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["organization", "number"], name="uniq_opening_balance_number_per_org"),
            models.CheckConstraint(condition=models.Q(amount__gt=0), name="opening_balance_amount_positive"),
        ]
        indexes = [
            models.Index(fields=["organization", "customer"]),
            models.Index(fields=["organization", "status"]),
        ]
        ordering = ["opening_date", "number"]

    def __str__(self):
        return self.number

    def save(self, *args, **kwargs):
        if not self._state.adding:
            update_fields = kwargs.get("update_fields")
            if update_fields is None or not set(update_fields) <= _VOID_FIELDS:
                raise ValueError("A customer opening balance can only be voided after it is recorded.")
        super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        raise ValueError("Customer opening balances cannot be deleted; void them instead.")
