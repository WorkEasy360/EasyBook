from django.conf import settings
from django.db import models

from core.models import TenantScopedModel

__all__ = ["VendorOpeningBalance", "VendorOpeningBalanceStatus"]


class VendorOpeningBalanceStatus(models.TextChoices):
    OPEN = "open", "Open"
    VOID = "void", "Void"


# The only fields a save() after creation may write: voiding.
_VOID_FIELDS = frozenset({"status", "voided_by", "voided_at", "updated_at"})


class VendorOpeningBalance(TenantScopedModel):
    """An amount the organization already owed a vendor when it started
    keeping its books here - one old unpaid bill (or a lump sum) carried over
    from the previous system. Numbered ``VOB-`` and posted at creation, like a
    payment: Dr ``contra_account`` (an EQUITY account such as Opening Balance
    Equity) / Cr ``payable_account`` (a liability) on ``opening_date``.

    The payables mirror of sales.CustomerOpeningBalance, and deliberately NOT
    a Bill for the same reasons: it is not a purchase of this period, so it
    must never reach expenses, inventory, input tax (the GST registers/ITC)
    or the purchase reports - all of which read Bill. It joins payables where
    payables are computed: vendor payments allocate to it
    (VendorPaymentAllocation.opening_balance), and AP ageing, vendor balances
    and the dashboard payables include it. No amount_paid/amount_due columns -
    derived from allocations, like Bill (purchases/selectors.py).

    Immutable after creation except voiding (services/opening_balances.py),
    which reverses its journal and is refused once a payment is applied.
    """

    vendor = models.ForeignKey("purchases.Vendor", on_delete=models.PROTECT, related_name="opening_balances")
    number = models.CharField(max_length=32)
    status = models.CharField(
        max_length=8, choices=VendorOpeningBalanceStatus.choices, default=VendorOpeningBalanceStatus.OPEN
    )
    # The vendor's or the previous system's document number, if any.
    reference = models.CharField(max_length=255, blank=True)
    opening_date = models.DateField()
    due_date = models.DateField()
    amount = models.DecimalField(max_digits=18, decimal_places=2)
    currency = models.ForeignKey("accounts.Currency", on_delete=models.PROTECT, related_name="+")
    payable_account = models.ForeignKey("accounting.Account", on_delete=models.PROTECT, related_name="+")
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
            models.UniqueConstraint(
                fields=["organization", "number"], name="uniq_vendor_opening_balance_number_per_org"
            ),
            models.CheckConstraint(condition=models.Q(amount__gt=0), name="vendor_opening_balance_amount_positive"),
        ]
        indexes = [
            models.Index(fields=["organization", "vendor"]),
            models.Index(fields=["organization", "status"]),
        ]
        ordering = ["opening_date", "number"]

    def __str__(self):
        return self.number

    def save(self, *args, **kwargs):
        if not self._state.adding:
            update_fields = kwargs.get("update_fields")
            if update_fields is None or not set(update_fields) <= _VOID_FIELDS:
                raise ValueError("A vendor opening balance can only be voided after it is recorded.")
        super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        raise ValueError("Vendor opening balances cannot be deleted; void them instead.")
