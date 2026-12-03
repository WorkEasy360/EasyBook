"""organizations/current/: organization profile and optional modules (accounts.services)."""

from decimal import Decimal

from django.test import TestCase
from rest_framework.test import APIClient

from accounts.models import Organization
from accounts.services import assert_module_enabled
from audit.models import AuditLog
from authz.roles import Role
from core.exceptions import ApplicationError
from core.tenancy import tenant_context
from core.tests.factories import make_currency, make_membership, make_org_with_owner, make_user
from items.models.item import ItemType
from items.services.items import create_item
from items.services.units import create_unit
from purchases.services.goods_receipts import create_goods_receipt
from purchases.services.purchase_orders import create_purchase_order
from sales.services.customers import create_customer
from sales.services.deliveries import create_delivery_challan
from sales.services.sales_orders import confirm_order, create_sales_order

URL = "/api/v1/organizations/current/"


class CurrentOrganizationAPITests(TestCase):
    def setUp(self):
        self.org, self.owner, _ = make_org_with_owner("Settings Org", "settings-owner@example.com")
        self.api = APIClient()

    def _as(self, role):
        user = make_user(f"settings-{role}@example.com")
        make_membership(self.org, user, role=role)
        self.api.force_authenticate(user=user)

    def _patch(self, body):
        return self.api.patch(URL, body, format="json", HTTP_X_ORGANIZATION_ID=str(self.org.id))

    def test_every_member_reads_the_organization_and_its_modules(self):
        self._as(Role.VIEWER)
        response = self.api.get(URL, HTTP_X_ORGANIZATION_ID=str(self.org.id))
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["name"], "Settings Org")
        self.assertEqual(response.data["role"], Role.VIEWER)
        self.assertTrue(response.data["sales_orders_enabled"])
        self.assertTrue(response.data["goods_receipts_enabled"])

    def test_owner_renames_and_turns_off_modules_and_it_is_audited(self):
        self.api.force_authenticate(user=self.owner)
        response = self._patch({"name": "  Renamed Ltd ", "sales_orders_enabled": False, "goods_receipts_enabled": False})
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.data["name"], "Renamed Ltd")
        self.assertFalse(response.data["sales_orders_enabled"])
        self.org.refresh_from_db()
        self.assertEqual((self.org.name, self.org.sales_orders_enabled, self.org.delivery_challans_enabled),
                         ("Renamed Ltd", False, True))
        with tenant_context(organization_id=self.org.id):
            entry = AuditLog.objects.get(object_type="accounts.Organization")
        self.assertEqual(entry.actor_id, self.owner.id)
        self.assertEqual(entry.changes["sales_orders_enabled"], {"from": True, "to": False})
        self.assertEqual(set(entry.changes), {"name", "sales_orders_enabled", "goods_receipts_enabled"})

        # Saving the same values again changes nothing and writes no second entry.
        self._patch({"name": "Renamed Ltd"})
        with tenant_context(organization_id=self.org.id):
            self.assertEqual(AuditLog.objects.filter(object_type="accounts.Organization").count(), 1)

    def test_only_the_owner_may_change_it(self):
        for role in (Role.ADMIN, Role.ACCOUNTANT, Role.STAFF, Role.VIEWER):
            with self.subTest(role=role):
                self._as(role)
                self.assertEqual(self._patch({"sales_orders_enabled": False}).status_code, 403)
        self.org.refresh_from_db()
        self.assertTrue(self.org.sales_orders_enabled)

    def test_refuses_fields_that_would_rewrite_the_books(self):
        self.api.force_authenticate(user=self.owner)
        for body in ({"default_currency": "USD"}, {"timezone": "UTC"}, {"fiscal_year_start_month": 1}):
            with self.subTest(body=body):
                response = self._patch(body)
                self.assertEqual(response.status_code, 400)
                self.assertEqual(response.data["error"]["code"], "field_not_editable")
        self.assertEqual(self._patch({"name": "   "}).status_code, 400)

    def test_another_organizations_owner_cannot_change_it(self):
        _, other_owner, _ = make_org_with_owner("Other Org", "settings-other@example.com")
        self.api.force_authenticate(user=other_owner)
        self.assertEqual(self._patch({"name": "Hijacked"}).status_code, 403)
        self.assertEqual(Organization.objects.get(pk=self.org.pk).name, "Settings Org")


class OptionalModuleGuardTests(TestCase):
    def setUp(self):
        self.org, self.owner, _ = make_org_with_owner("Modules Org", "modules-owner@example.com")
        currency = make_currency("INR")
        with tenant_context(organization_id=self.org.id):
            unit = create_unit(organization=self.org, code="EA", name="Each")
            self.item = create_item(organization=self.org, item_type=ItemType.SERVICE, name="Consulting", unit=unit)
            self.customer = create_customer(
                organization=self.org, customer_code="C-1", display_name="Acme", currency=currency
            )

    def _turn_off(self, flag):
        setattr(self.org, flag, False)
        self.org.save(update_fields=[flag])

    def test_each_turned_off_module_refuses_new_documents(self):
        creators = {
            "sales_orders_enabled": lambda: create_sales_order(
                organization=self.org, customer=None, order_date=None, lines=[]
            ),
            "delivery_challans_enabled": lambda: create_delivery_challan(
                organization=self.org, customer=None, warehouse=None, challan_date=None, lines=[]
            ),
            "purchase_orders_enabled": lambda: create_purchase_order(
                organization=self.org, vendor=None, order_date=None, lines=[]
            ),
            "goods_receipts_enabled": lambda: create_goods_receipt(
                organization=self.org, vendor=None, warehouse=None, receipt_date=None, lines=[]
            ),
        }
        for flag, create in creators.items():
            with self.subTest(flag=flag), tenant_context(organization_id=self.org.id):
                self._turn_off(flag)
                with self.assertRaises(ApplicationError) as ctx:
                    create()
                self.assertEqual(ctx.exception.get_codes(), "module_disabled")

    def test_an_existing_order_can_still_be_completed_after_the_module_is_turned_off(self):
        with tenant_context(organization_id=self.org.id):
            order = create_sales_order(
                organization=self.org, customer=self.customer, order_date="2026-04-02",
                lines=[{"item": self.item, "quantity": Decimal("1"), "unit_price": Decimal("10")}],
            )
            self._turn_off("sales_orders_enabled")
            confirmed = confirm_order(order_id=order.id, organization=self.org)
            self.assertEqual(confirmed.status, "confirmed")

    def test_enabled_modules_pass(self):
        for module in ("sales_orders", "delivery_challans", "purchase_orders", "goods_receipts"):
            assert_module_enabled(organization=self.org, module=module)
