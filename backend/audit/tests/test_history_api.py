"""GET audit/history/: one document's audit trail, read-only and fail-closed."""

import datetime
import uuid
from decimal import Decimal

from django.test import TestCase
from rest_framework.test import APIClient

from accounting.models.account import AccountType
from accounting.services.accounts import create_account
from accounts.models import FiscalYear
from audit.api.views import HISTORY_VIEW_PERMISSIONS
from audit.models import AuditLog
from audit.services import record
from authz.roles import Permission, Role
from core.tenancy import tenant_context
from core.tests.factories import make_currency, make_membership, make_org_with_owner, make_user
from items.models.item import ItemType
from items.services.items import create_item
from items.services.units import create_unit
from sales.services.customers import create_customer
from sales.services.invoices import create_invoice, post_invoice

URL = "/api/v1/audit/history/"


class ObjectHistoryAPITests(TestCase):
    def setUp(self):
        self.org, self.owner, _ = make_org_with_owner("History Org", "history-owner@example.com")
        self.owner.first_name, self.owner.last_name = "Asha", "Rao"
        self.owner.save(update_fields=["first_name", "last_name"])
        currency = make_currency("INR")
        with tenant_context(organization_id=self.org.id):
            FiscalYear.objects.create(
                organization=self.org, start_date=datetime.date(2026, 4, 1), end_date=datetime.date(2027, 3, 31)
            )
            ar = create_account(organization=self.org, code="1100", name="AR", account_type=AccountType.ASSET)
            sales = create_account(organization=self.org, code="4000", name="Sales", account_type=AccountType.INCOME)
            unit = create_unit(organization=self.org, code="EA", name="Each")
            item = create_item(
                organization=self.org, item_type=ItemType.SERVICE, name="Consulting", unit=unit, sales_account=sales
            )
            customer = create_customer(
                organization=self.org, customer_code="C-1", display_name="Acme", currency=currency
            )
            draft = create_invoice(
                organization=self.org, customer=customer, invoice_date=datetime.date(2026, 4, 2),
                due_date=datetime.date(2026, 4, 30), receivable_account=ar,
                lines=[{"item": item, "quantity": Decimal("1"), "unit_price": Decimal("100")}], actor=self.owner,
            )
            self.invoice = post_invoice(invoice_id=draft.id, organization=self.org, actor=self.owner)
        self.api = APIClient()

    def _get(self, object_type="sales.Invoice", object_id=None, org=None):
        return self.api.get(
            URL,
            {"object_type": object_type, "object_id": str(object_id or self.invoice.id)},
            HTTP_X_ORGANIZATION_ID=str((org or self.org).id),
        )

    def _as(self, role):
        user = make_user(f"history-{role}@example.com")
        make_membership(self.org, user, role=role)
        self.api.force_authenticate(user=user)

    def test_returns_the_documents_trail_oldest_first_with_the_actor(self):
        self.api.force_authenticate(user=self.owner)
        response = self._get()
        self.assertEqual(response.status_code, 200, response.content)
        rows = response.data["results"]
        self.assertEqual([row["action"] for row in rows], [AuditLog.Action.CREATE, AuditLog.Action.POST])
        self.assertEqual(rows[0]["actor"], {"id": str(self.owner.id), "name": "Asha Rao"})
        self.assertEqual(rows[1]["changes"]["invoice_number"], self.invoice.invoice_number)
        self.assertTrue(all(row["object_id"] == str(self.invoice.id) for row in rows))

    def test_every_role_that_reads_invoices_reads_their_history(self):
        for role in (Role.ACCOUNTANT, Role.STAFF, Role.VIEWER):
            with self.subTest(role=role):
                self._as(role)
                self.assertEqual(self._get().status_code, 200)

    def test_a_system_action_has_no_actor(self):
        record(organization_id=self.org.id, action=AuditLog.Action.UPDATE, object_type="sales.Invoice",
               object_id=self.invoice.id, changes={"status": {"from": "sent", "to": "paid"}})
        self.api.force_authenticate(user=self.owner)
        self.assertIsNone(self._get().data["results"][-1]["actor"])

    def test_refuses_types_that_are_not_document_history(self):
        with tenant_context(organization_id=self.org.id):
            record(organization_id=self.org.id, action=AuditLog.Action.CREATE, object_type="sign_in",
                   object_id=self.owner.id, actor=self.owner)
        self.api.force_authenticate(user=self.owner)
        response = self._get(object_type="sign_in", object_id=self.owner.id)
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.data["error"]["code"], "history_not_available")
        self.assertEqual(self._get(object_id="not-a-uuid").status_code, 400)

    def test_anonymous_and_non_members_are_refused(self):
        self.assertEqual(self._get().status_code, 401)
        self.api.force_authenticate(user=make_user("history-outsider@example.com"))
        self.assertEqual(self._get().status_code, 403)

    def test_another_organization_sees_nothing_of_it(self):
        other_org, other_owner, _ = make_org_with_owner("Other Org", "history-other@example.com")
        self.api.force_authenticate(user=other_owner)
        response = self._get(org=other_org)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["count"], 0)

    def test_recurring_purchase_schedules_have_history(self):
        template_id = uuid.uuid4()
        record(
            organization_id=self.org.id, actor=self.owner, action=AuditLog.Action.CREATE,
            object_type="purchases.RecurringExpenseTemplate", object_id=template_id, changes={"name": "Rent"},
        )
        self._as(Role.VIEWER)
        response = self._get(object_type="purchases.RecurringExpenseTemplate", object_id=template_id)
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual([entry["changes"] for entry in response.data["results"]], [{"name": "Rent"}])

    def test_every_listed_type_is_gated_by_a_real_view_permission(self):
        permissions = {value for name, value in vars(Permission).items() if name.startswith("VIEW_")}
        for object_type, permission in HISTORY_VIEW_PERMISSIONS.items():
            with self.subTest(object_type=object_type):
                self.assertIn(permission, permissions)
                self.assertRegex(object_type, r"^(sales|purchases)\.[A-Z]\w+$")
