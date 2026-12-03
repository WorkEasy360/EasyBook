import uuid

from rest_framework import generics, serializers

from audit.models import AuditLog
from audit.selectors import get_object_history
from authz.permissions import HasOrgPermission
from authz.roles import Permission
from core.exceptions import ApplicationError
from core.views import OrganizationScopedMixin

# The document types whose history a member may read, and the permission that already lets them
# read the document itself. Anything not listed is refused (fail closed): the trail also holds
# security events (sign-ins, identities, organization changes) that are not a document's history.
HISTORY_VIEW_PERMISSIONS: dict[str, str] = {
    "sales.Customer": Permission.VIEW_CUSTOMERS,
    "sales.Quote": Permission.VIEW_QUOTES,
    "sales.SalesOrder": Permission.VIEW_ORDERS,
    "sales.DeliveryChallan": Permission.VIEW_DELIVERIES,
    "sales.Invoice": Permission.VIEW_INVOICES,
    "sales.CustomerOpeningBalance": Permission.VIEW_INVOICES,
    "sales.CreditNote": Permission.VIEW_CREDIT_NOTES,
    "sales.CustomerPayment": Permission.VIEW_PAYMENTS,
    "sales.CustomerRefund": Permission.VIEW_PAYMENTS,
    "sales.RecurringInvoiceTemplate": Permission.VIEW_RECURRING_INVOICES,
    "purchases.Vendor": Permission.VIEW_VENDORS,
    "purchases.PurchaseOrder": Permission.VIEW_PURCHASE_ORDERS,
    "purchases.GoodsReceipt": Permission.VIEW_GOODS_RECEIPTS,
    "purchases.Bill": Permission.VIEW_BILLS,
    "purchases.VendorOpeningBalance": Permission.VIEW_BILLS,
    "purchases.Expense": Permission.VIEW_EXPENSES,
    "purchases.VendorPayment": Permission.VIEW_VENDOR_PAYMENTS,
    "purchases.VendorCredit": Permission.VIEW_VENDOR_CREDITS,
    # Both recurring schedules are read under the recurring-bills permission
    # (purchases/api/views.py); there is no separate recurring-expenses one.
    "purchases.RecurringBillTemplate": Permission.VIEW_RECURRING_BILLS,
    "purchases.RecurringExpenseTemplate": Permission.VIEW_RECURRING_BILLS,
}


class AuditEntrySerializer(serializers.ModelSerializer):
    actor = serializers.SerializerMethodField()

    class Meta:
        model = AuditLog
        fields = ["id", "action", "object_type", "object_id", "changes", "actor", "request_id", "created_at"]
        read_only_fields = fields

    def get_actor(self, entry) -> dict | None:
        user = entry.actor
        if user is None:
            return None  # a system action (task, automation) or a since-deleted user
        name = f"{user.first_name} {user.last_name}".strip()
        return {"id": str(user.id), "name": name or user.email}


class ObjectHistoryView(OrganizationScopedMixin, generics.ListAPIView):
    """``GET audit/history/?object_type=sales.Invoice&object_id=<uuid>``: the audit trail of one
    document, oldest first. Gated by the document type's own view permission."""

    permission_classes = [HasOrgPermission]
    serializer_class = AuditEntrySerializer

    def _target(self) -> tuple[str, str]:
        object_type = self.request.query_params.get("object_type", "")
        raw_id = self.request.query_params.get("object_id", "")
        if object_type not in HISTORY_VIEW_PERMISSIONS:
            raise ApplicationError("History is not available for this kind of record.", code="history_not_available")
        try:
            object_id = str(uuid.UUID(raw_id))
        except ValueError:
            raise ApplicationError("object_id must be a UUID.", code="invalid_object_id")
        return object_type, object_id

    @property
    def required_permission(self):
        if getattr(self.request, "membership", None) is None:
            return None  # unauthenticated or no membership: refused before the query is even read
        return HISTORY_VIEW_PERMISSIONS[self._target()[0]]

    def get_queryset(self):
        object_type, object_id = self._target()
        return get_object_history(
            organization=self.request.organization, object_type=object_type, object_id=object_id
        )
