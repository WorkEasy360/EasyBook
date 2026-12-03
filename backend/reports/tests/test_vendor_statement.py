"""Vendor statement (reports/selectors/payables.py::get_vendor_statement).

The reconciliation test is the one that matters: a statement's closing balance must
agree with the AP reports (vendor balance from outstanding bills and opening balances)
once what the vendor holds for us is taken off - otherwise two screens show the same
vendor being owed two different amounts.
"""

import datetime
from decimal import Decimal

from rest_framework.test import APIClient

from accounting.models.account import AccountType
from accounting.services.accounts import create_account
from accounts.models import FiscalYear
from authz.roles import Permission, Role, role_has_permission
from core.tenancy import tenant_context
from core.tests.factories import make_membership, make_user
from purchases.models.payment import VendorPaymentAllocation
from purchases.services.bills import create_bill, void_bill
from purchases.services.opening_balances import record_vendor_opening_balance
from purchases.services.payments import record_vendor_payment
from purchases.services.vendor_credits import create_vendor_credit, issue_vendor_credit
from purchases.services.vendors import create_vendor
from reports.selectors.payables import get_vendor_balances, get_vendor_statement
from reports.tests.test_payables import PayablesTestsBase

D = Decimal
APRIL = datetime.date(2026, 4, 1)


def day(n: int, month: int = 4) -> datetime.date:
    return datetime.date(2026, month, n)


class VendorStatementTestsBase(PayablesTestsBase):
    def setUp(self):
        super().setUp()
        with tenant_context(organization_id=self.org_a.id):
            # The prior year, so documents dated before the statement period can post.
            FiscalYear.objects.create(
                organization=self.org_a, start_date=datetime.date(2025, 4, 1), end_date=datetime.date(2026, 3, 31)
            )
            self.equity = create_account(
                organization=self.org_a, code="3900", name="Opening Balance Equity", account_type=AccountType.EQUITY
            )
            self.other_vendor = create_vendor(
                organization=self.org_a, vendor_code="VEN-2", display_name="Other Supplies", currency=self.currency,
            )

    def _bill(self, amount, on, due=None, vendor=None):
        if vendor is None:
            return self._make_bill(D(amount), on, due or on + datetime.timedelta(days=30))
        bill = create_bill(
            organization=self.org_a, vendor=vendor, bill_date=on, due_date=due or on,
            payable_account=self.ap_account,
            lines=[{"item": self.service, "quantity": D("1"), "unit_price": D(amount)}],
        )
        from purchases.services.bills import post_bill

        return post_bill(bill_id=bill.id, organization=self.org_a)

    def _pay(self, amount, on, allocations):
        return record_vendor_payment(
            organization=self.org_a, vendor=self.vendor, payment_date=on, amount=D(amount),
            source_account=self.bank_account, vendor_advance_account=self.vendor_advance_account,
            allocations=allocations,
        )

    def _credit(self, bill, amount, on):
        credit = create_vendor_credit(
            organization=self.org_a, vendor=self.vendor, credit_date=on, source_bill=bill,
            payable_account=self.ap_account, unapplied_credit_account=self.vendor_advance_account,
            lines=[{"item": self.service, "quantity": D("1"), "unit_price": D(amount)}],
        )
        return issue_vendor_credit(vendor_credit_id=credit.id, organization=self.org_a)


class VendorStatementTests(VendorStatementTestsBase):
    def test_opening_running_and_closing_balance(self):
        with tenant_context(organization_id=self.org_a.id):
            march = self._bill("500", day(10, 3))
            self._pay("200", day(20, 3), [{"bill": march, "amount": D("200")}])
            april = self._bill("300", day(5))
            self._credit(april, "50", day(8))
            self._pay("250", day(12), [{"bill": march, "amount": D("250")}])
            # After the period, and another vendor's bill: neither appears.
            self._bill("999", day(2, 5))
            self._bill("777", day(6), vendor=self.other_vendor)

            result = get_vendor_statement(
                organization=self.org_a, vendor=self.vendor, from_date=APRIL, to_date=day(30)
            )

        self.assertEqual(result["opening_balance"], D("300"))
        self.assertEqual(
            [(e["kind"], e["debit"], e["credit"], e["balance"]) for e in result["entries"]],
            [
                ("bill", D("0"), D("300"), D("600")),
                ("vendor_credit", D("50"), D("0"), D("550")),
                ("payment", D("250"), D("0"), D("300")),
            ],
        )
        self.assertEqual(
            result["totals"], {"opening_balances": D("0"), "billed": D("300"), "credited": D("50"), "paid": D("250")}
        )
        self.assertEqual(result["closing_balance"], D("300"))
        self.assertEqual(result["vendor"]["display_name"], "Acme Supplies")

    def test_draft_and_void_bills_are_excluded(self):
        with tenant_context(organization_id=self.org_a.id):
            create_bill(
                organization=self.org_a, vendor=self.vendor, bill_date=day(3), due_date=day(20),
                payable_account=self.ap_account,
                lines=[{"item": self.service, "quantity": D("1"), "unit_price": D("400")}],
            )
            voided = self._bill("150", day(4))
            void_bill(bill_id=voided.id, organization=self.org_a)
            kept = self._bill("100", day(6))

            result = get_vendor_statement(
                organization=self.org_a, vendor=self.vendor, from_date=APRIL, to_date=day(30)
            )
        self.assertEqual([e["document_id"] for e in result["entries"]], [kept.id])
        self.assertEqual(result["closing_balance"], D("100"))

    def test_closing_balance_reconciles_to_ap_balance_less_what_the_vendor_holds(self):
        with tenant_context(organization_id=self.org_a.id):
            carried = record_vendor_opening_balance(
                organization=self.org_a, vendor_id=self.vendor.id, opening_date=day(1), amount=D("700"),
                payable_account=self.ap_account, contra_account=self.equity,
            )
            first = self._bill("1000", day(2))
            second = self._bill("400", day(3))
            third = self._bill("80", day(4))
            self._pay("300", day(9), [{"bill": first, "amount": D("300")}])
            # Overpays: 100 more than the second bill, held by the vendor as an advance.
            advance = self._pay("500", day(10), [{"bill": second, "amount": D("400")}])
            # A 120 credit against an 80 bill: 40 of it exceeds the balance.
            excess = self._credit(third, "120", day(11))
            self._pay("200", day(12), [{"opening_balance": carried, "amount": D("200")}])

            statement = get_vendor_statement(
                organization=self.org_a, vendor=self.vendor, from_date=APRIL, to_date=day(30)
            )
            balances = {row["vendor_id"]: row["balance"] for row in get_vendor_balances(organization=self.org_a)}
            held = (
                sum(
                    a.amount for a in VendorPaymentAllocation.objects.filter(
                        payment=advance, bill__isnull=True, opening_balance__isnull=True
                    )
                )
                + excess.total - excess.amount_applied_to_bill
            )

        self.assertEqual(held, D("140"))
        self.assertEqual(statement["totals"]["opening_balances"], D("700"))
        # 500 left on the opening balance + 700 on the first bill.
        self.assertEqual(balances[self.vendor.id], D("1200"))
        self.assertEqual(statement["closing_balance"], balances[self.vendor.id] - held)

    def test_empty_period(self):
        with tenant_context(organization_id=self.org_a.id):
            result = get_vendor_statement(
                organization=self.org_a, vendor=self.vendor, from_date=APRIL, to_date=day(30)
            )
        self.assertEqual(result["opening_balance"], D("0"))
        self.assertEqual(result["entries"], [])
        self.assertEqual(result["closing_balance"], D("0"))


class VendorStatementAPITests(VendorStatementTestsBase):
    def setUp(self):
        super().setUp()
        self.api = APIClient()
        with tenant_context(organization_id=self.org_a.id):
            self._bill("250", day(5))

    def _get(self, user, org, vendor_id, **params):
        self.api.force_authenticate(user=user)
        return self.api.get(
            f"/api/v1/reports/payables/vendor-statement/{vendor_id}/", params, HTTP_X_ORGANIZATION_ID=str(org.id)
        )

    def test_owner_gets_statement_with_decimal_strings(self):
        response = self._get(self.user_a, self.org_a, self.vendor.id, from_date="2026-04-01", to_date="2026-04-30")
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.data["closing_balance"], "250.00")
        self.assertEqual(response.data["entries"][0]["credit"], "250.00")
        self.assertEqual(response.data["entries"][0]["kind"], "bill")

    def test_each_role_needs_bills_payments_and_credits(self):
        needed = (Permission.VIEW_BILLS, Permission.VIEW_VENDOR_PAYMENTS, Permission.VIEW_VENDOR_CREDITS)
        for role in (Role.ADMIN, Role.ACCOUNTANT, Role.STAFF, Role.VIEWER):
            with self.subTest(role=role):
                user = make_user(f"vendor-statement-{role}@example.com")
                make_membership(self.org_a, user, role=role)
                response = self._get(user, self.org_a, self.vendor.id)
                allowed = all(role_has_permission(role, p) for p in needed)
                self.assertEqual(response.status_code, 200 if allowed else 403)

    def test_vendor_of_another_organization_is_not_found(self):
        response = self._get(self.user_b, self.org_b, self.vendor.id)
        self.assertEqual(response.status_code, 404)

    def test_non_member_cannot_read_by_naming_the_organization(self):
        response = self._get(self.user_b, self.org_a, self.vendor.id)
        self.assertIn(response.status_code, (403, 404))

    def test_one_sided_or_inverted_period_is_rejected(self):
        self.assertEqual(self._get(self.user_a, self.org_a, self.vendor.id, from_date="2026-04-01").status_code, 400)
        response = self._get(self.user_a, self.org_a, self.vendor.id, from_date="2026-04-30", to_date="2026-04-01")
        self.assertEqual(response.status_code, 400)
