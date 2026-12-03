"""The standard chart of accounts (services/default_chart.py): opt-in, empty charts only."""

from django.test import TestCase
from rest_framework.test import APIClient

from accounting.models.account import Account, AccountType
from accounting.services.accounts import create_account
from accounting.services.default_chart import DEFAULT_CHART, apply_default_chart_of_accounts
from audit.models import AuditLog
from authz.roles import Role
from core.exceptions import ApplicationError
from core.tenancy import tenant_context
from core.tests.factories import make_membership, make_org_with_owner, make_user
from reports.selectors.classification import (
    SUBTYPE_COGS,
    SUBTYPE_CURRENT_ASSET,
    SUBTYPE_CURRENT_LIABILITY,
    SUBTYPE_FIXED_ASSET,
    SUBTYPE_LONG_TERM_LIABILITY,
    SUBTYPE_OTHER_ASSET,
    SUBTYPE_OTHER_EXPENSE,
    SUBTYPE_OTHER_INCOME,
    classify_asset,
    classify_expense,
    classify_income,
    classify_liability,
)

URL = "/api/v1/accounting/accounts/default-chart/"
KNOWN_SUBTYPES = {
    "", SUBTYPE_OTHER_INCOME, SUBTYPE_OTHER_EXPENSE, SUBTYPE_FIXED_ASSET, SUBTYPE_OTHER_ASSET,
    SUBTYPE_CURRENT_ASSET, SUBTYPE_LONG_TERM_LIABILITY, SUBTYPE_CURRENT_LIABILITY, *SUBTYPE_COGS,
}


class DefaultChartServiceTests(TestCase):
    def setUp(self):
        self.org, self.owner, _ = make_org_with_owner("Chart Org", "chart-owner@example.com")

    def test_template_is_well_formed(self):
        codes = [row[0] for row in DEFAULT_CHART]
        self.assertEqual(len(codes), len(set(codes)))
        for code, name, account_type, subtype in DEFAULT_CHART:
            with self.subTest(code=code):
                self.assertIn(account_type, AccountType.values)
                # Only subtypes the reports actually read - never free text a report would ignore.
                self.assertIn(subtype, KNOWN_SUBTYPES)
                self.assertTrue(name.strip())

    def test_applies_every_account_audited_and_reports_group_them(self):
        with tenant_context(organization_id=self.org.id):
            accounts = apply_default_chart_of_accounts(organization=self.org, actor=self.owner)
            self.assertEqual(len(accounts), len(DEFAULT_CHART))
            self.assertEqual(Account.objects.count(), len(DEFAULT_CHART))
            self.assertEqual(
                AuditLog.objects.filter(object_type="accounting.Account", actor=self.owner).count(), len(DEFAULT_CHART)
            )
            by_code = {account.code: account for account in Account.objects.all()}
        self.assertEqual(classify_asset(by_code["1700"]), "fixed_assets")
        self.assertEqual(classify_asset(by_code["1100"]), "current_assets")
        self.assertEqual(classify_liability(by_code["2700"]), "long_term_liabilities")
        self.assertEqual(classify_expense(by_code["5000"]), "cogs")
        self.assertEqual(classify_expense(by_code["7000"]), "other_expense")
        self.assertEqual(classify_expense(by_code["6100"]), "operating_expenses")
        self.assertEqual(classify_income(by_code["4900"]), "other_income")
        self.assertEqual(classify_income(by_code["4000"]), "operating_income")
        self.assertEqual(by_code["3900"].account_type, AccountType.EQUITY)

    def test_refused_once_the_chart_has_any_account(self):
        with tenant_context(organization_id=self.org.id):
            create_account(organization=self.org, code="9999", name="Mine", account_type=AccountType.ASSET)
            with self.assertRaises(ApplicationError) as ctx:
                apply_default_chart_of_accounts(organization=self.org)
            self.assertEqual(ctx.exception.get_codes(), "chart_not_empty")
            self.assertEqual(Account.objects.count(), 1)


class DefaultChartAPITests(TestCase):
    def setUp(self):
        self.org, self.owner, _ = make_org_with_owner("Chart API Org", "chart-api-owner@example.com")
        self.api = APIClient()

    def _as(self, role):
        user = make_user(f"chart-api-{role}@example.com")
        make_membership(self.org, user, role=role)
        self.api.force_authenticate(user=user)

    def _post(self, org=None):
        return self.api.post(URL, {}, format="json", HTTP_X_ORGANIZATION_ID=str((org or self.org).id))

    def test_accountant_applies_it_once(self):
        self._as(Role.ACCOUNTANT)
        first = self._post()
        self.assertEqual(first.status_code, 201, first.content)
        self.assertEqual(len(first.data), len(DEFAULT_CHART))
        self.assertEqual(first.data[0]["code"], "1000")
        again = self._post()
        self.assertEqual(again.status_code, 409)
        self.assertEqual(again.data["error"]["code"], "chart_not_empty")

    def test_staff_and_viewer_cannot_apply_it(self):
        for role in (Role.STAFF, Role.VIEWER):
            with self.subTest(role=role):
                self._as(role)
                self.assertEqual(self._post().status_code, 403)
        with tenant_context(organization_id=self.org.id):
            self.assertFalse(Account.objects.exists())

    def test_each_organization_gets_its_own_chart(self):
        other_org, other_owner, _ = make_org_with_owner("Other Chart Org", "chart-api-other@example.com")
        self.api.force_authenticate(user=self.owner)
        self.assertEqual(self._post().status_code, 201)
        self.api.force_authenticate(user=other_owner)
        self.assertEqual(self._post(org=other_org).status_code, 201)
        with tenant_context(organization_id=self.org.id):
            self.assertEqual(Account.objects.count(), len(DEFAULT_CHART))
