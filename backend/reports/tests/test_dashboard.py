"""Dashboards reconcile with the reports their cards open, classify every invoice exactly once, never show
a claim as money moved, and stay inside the caller's organization (reports/selectors/dashboard.py)."""

import datetime
from decimal import Decimal

from django.test import TestCase
from rest_framework.test import APITestCase

from accounting.models.account import AccountType
from accounting.services.accounts import create_account
from core.tenancy import tenant_context
from items.models.item import ItemType
from items.services.items import create_item
from purchases.models.bill import Bill
from purchases.selectors import annotate_bill_settlement, get_bill_amount_due
from purchases.services.bills import create_bill, post_bill
from purchases.services.expenses import create_expense, post_expense
from purchases.services.payments import record_vendor_payment
from purchases.tests.base import PurchasesFixtureMixin
from reports.selectors import dashboard
from reports.selectors.payables import get_ap_ageing
from reports.selectors.pnl import get_profit_and_loss
from reports.selectors.receivables import get_ar_ageing, get_sales_by_customer
from sales.models.invoice import Invoice
from sales.selectors import annotate_invoice_settlement, get_invoice_amount_due
from sales.services.credit_notes import create_credit_note, issue_credit_note
from sales.services.customers import create_customer
from sales.services.invoices import create_invoice, post_invoice, void_invoice
from sales.services.payments import record_payment

FY_START = datetime.date(2026, 4, 1)
FY_END = datetime.date(2027, 3, 31)
AS_OF = datetime.date(2026, 6, 15)


def everything(_permission):
    return True


class DashboardFixture(PurchasesFixtureMixin):
    """Org A: four invoices (paid, part-paid and overdue, unpaid and current, credited in full), a draft
    and a void one, two bills (one part-paid), an expense and payments both ways."""

    def setUp(self):
        super().setUp()
        with tenant_context(organization_id=self.org_a.id):
            self.ar_account = create_account(
                organization=self.org_a, code="1100", name="Accounts Receivable", account_type=AccountType.ASSET
            )
            self.sales_account = create_account(
                organization=self.org_a, code="4000", name="Sales", account_type=AccountType.INCOME
            )
            self.sellable = create_item(
                organization=self.org_a, item_type=ItemType.SERVICE, name="Design work", unit=self.unit,
                sales_account=self.sales_account,
            )
            self.customer = create_customer(
                organization=self.org_a, customer_code="C-1", display_name="Rajni Machinery", currency=self.currency
            )
            self.paid = self._invoice("1000", datetime.date(2026, 4, 5), datetime.date(2026, 4, 20))
            self._receive(self.paid, "1000", datetime.date(2026, 4, 18))
            self.part_paid_overdue = self._invoice("500", datetime.date(2026, 5, 1), datetime.date(2026, 5, 31))
            self._receive(self.part_paid_overdue, "200", datetime.date(2026, 5, 10))
            self.unpaid_current = self._invoice("300", datetime.date(2026, 6, 1), datetime.date(2026, 7, 1))
            self.credited = self._invoice("250", datetime.date(2026, 6, 2), datetime.date(2026, 7, 2))
            credit_note = create_credit_note(
                organization=self.org_a, customer=self.customer, credit_note_date=datetime.date(2026, 6, 3),
                source_invoice=self.credited,
                lines=[{"item": self.sellable, "quantity": Decimal("1"), "unit_price": Decimal("250")}],
            )
            issue_credit_note(credit_note_id=credit_note.id, organization=self.org_a)
            self.draft = create_invoice(
                organization=self.org_a, customer=self.customer, invoice_date=datetime.date(2026, 6, 4),
                due_date=datetime.date(2026, 7, 4), receivable_account=self.ar_account,
                lines=[{"item": self.sellable, "quantity": Decimal("1"), "unit_price": Decimal("999")}],
            )
            voided = self._invoice("777", datetime.date(2026, 6, 5), datetime.date(2026, 7, 5))
            void_invoice(invoice_id=voided.id, organization=self.org_a)

            self.bill_part_paid = self._bill("400", datetime.date(2026, 4, 10), datetime.date(2026, 5, 10))
            record_vendor_payment(
                organization=self.org_a, vendor=self.vendor, payment_date=datetime.date(2026, 5, 1),
                amount=Decimal("150"), source_account=self.bank_account,
                allocations=[{"bill": self.bill_part_paid, "amount": Decimal("150")}],
            )
            self.bill_current = self._bill("120", datetime.date(2026, 6, 1), datetime.date(2026, 7, 1))
            expense = create_expense(
                organization=self.org_a, expense_date=datetime.date(2026, 6, 6), amount=Decimal("75"),
                expense_account=self.office_expense_account, paid_through_account=self.bank_account,
                description="Printer paper",
            )
            post_expense(expense_id=expense.id, organization=self.org_a)

    def _invoice(self, price, invoice_date, due_date):
        invoice = create_invoice(
            organization=self.org_a, customer=self.customer, invoice_date=invoice_date, due_date=due_date,
            receivable_account=self.ar_account,
            lines=[{"item": self.sellable, "quantity": Decimal("1"), "unit_price": Decimal(price)}],
        )
        return post_invoice(invoice_id=invoice.id, organization=self.org_a)

    def _receive(self, invoice, amount, payment_date):
        record_payment(
            organization=self.org_a, customer=self.customer, payment_date=payment_date, amount=Decimal(amount),
            destination_account=self.bank_account, allocations=[{"invoice": invoice, "amount": Decimal(amount)}],
        )

    def _bill(self, price, bill_date, due_date):
        bill = create_bill(
            organization=self.org_a, vendor=self.vendor, bill_date=bill_date, due_date=due_date,
            payable_account=self.ap_account,
            lines=[{"item": self.service, "quantity": Decimal("1"), "unit_price": Decimal(price)}],
        )
        return post_bill(bill_id=bill.id, organization=self.org_a)


class SettlementAnnotationTests(DashboardFixture, TestCase):
    def test_invoice_annotation_equals_the_per_invoice_definition(self):
        with tenant_context(organization_id=self.org_a.id):
            annotated = annotate_invoice_settlement(Invoice.objects.filter(organization=self.org_a))
            self.assertEqual(annotated.count(), 6)
            for invoice in annotated:
                self.assertEqual(invoice.amount_due, get_invoice_amount_due(invoice=invoice), invoice.invoice_number)

    def test_bill_annotation_equals_the_per_bill_definition(self):
        with tenant_context(organization_id=self.org_a.id):
            for bill in annotate_bill_settlement(Bill.objects.filter(organization=self.org_a)):
                self.assertEqual(bill.amount_due, get_bill_amount_due(bill=bill))


class BusinessSummaryTests(DashboardFixture, TestCase):
    def summary(self, **overrides):
        params = {
            "organization": self.org_a, "from_date": FY_START, "to_date": FY_END, "as_of": AS_OF,
            "allowed": everything,
        }
        params.update(overrides)
        with tenant_context(organization_id=self.org_a.id):
            return dashboard.get_business_summary(**params)

    def test_kpis_equal_the_profit_and_loss_report(self):
        result = self.summary()
        with tenant_context(organization_id=self.org_a.id):
            totals = get_profit_and_loss(organization=self.org_a, from_date=FY_START, to_date=FY_END)["totals"]
        self.assertEqual(result["kpis"]["sales"]["amount"], totals["revenue"])
        self.assertEqual(
            result["kpis"]["expenses"]["amount"],
            totals["cogs"] + totals["operating_expenses"] + totals["other_expense"],
        )
        self.assertEqual(result["kpis"]["net_profit"]["amount"], totals["net_profit"])
        # Issued sales 1000+500+300+250-250 (credit note); the draft and the void never post.
        self.assertEqual(result["kpis"]["sales"]["amount"], Decimal("1800"))

    def test_monthly_chart_adds_up_to_the_kpis(self):
        result = self.summary()
        self.assertEqual(len(result["monthly"]), 12)
        self.assertEqual(result["monthly"][0]["month"], "2026-04")
        self.assertEqual(sum(m["sales"] for m in result["monthly"]), result["kpis"]["sales"]["amount"])
        self.assertEqual(sum(m["expenses"] for m in result["monthly"]), result["kpis"]["expenses"]["amount"])

    def test_receivables_and_payables_equal_the_ageing_reports(self):
        result = self.summary()
        with tenant_context(organization_id=self.org_a.id):
            ar = get_ar_ageing(organization=self.org_a, as_of=AS_OF)
            ap = get_ap_ageing(organization=self.org_a, as_of=AS_OF)
        receivables = result["kpis"]["receivables"]
        self.assertEqual(receivables["amount"], ar["grand_total"])
        self.assertEqual(receivables["current_amount"], ar["totals"]["current"])
        self.assertEqual(receivables["overdue_amount"], ar["grand_total"] - ar["totals"]["current"])
        self.assertEqual((receivables["count"], receivables["overdue_count"]), (2, 1))
        self.assertEqual(receivables["amount"], Decimal("600"))  # 300 still due + 300 unpaid
        self.assertEqual(result["kpis"]["payables"]["amount"], ap["grand_total"])
        self.assertEqual(result["kpis"]["payables"]["overdue_amount"], Decimal("250"))

    def test_an_unpaid_invoice_is_never_shown_as_money_received(self):
        rows = self.summary()["recent_transactions"]
        directions = {(row["type"], row["direction"]) for row in rows}
        self.assertTrue(all(direction == "none" for kind, direction in directions if kind in ("invoice", "bill")))
        self.assertIn(("expense", "out"), directions)
        self.assertNotIn(self.draft.id, {row["id"] for row in rows})

    def test_activity_the_role_may_not_see_is_left_out(self):
        rows = self.summary(allowed=lambda permission: permission != "purchases.view_expenses")[
            "recent_transactions"
        ]
        self.assertNotIn("expense", {row["type"] for row in rows})

    def test_panels_the_role_may_not_see_are_absent_not_zero(self):
        result = self.summary(allowed=lambda permission: permission not in ("compliance.view_returns", "inventory.view"))
        self.assertIsNone(result["gst"])
        self.assertIsNone(result["low_stock"])

    def test_checklist_reads_the_data(self):
        steps = {step["key"]: step for step in self.summary()["setup_checklist"]}
        self.assertTrue(steps["business"]["done"])
        self.assertTrue(steps["items"]["done"])
        self.assertFalse(steps["tax"]["done"])  # no GSTIN in the fixture
        self.assertFalse(steps["opening_balances"]["done"])
        self.assertFalse(steps["invoice_template"]["available"])

    def test_comparison_is_the_previous_period_of_the_same_length(self):
        result = self.summary()
        self.assertEqual(
            result["comparison_period"],
            {"from_date": datetime.date(2025, 4, 1), "to_date": datetime.date(2026, 3, 31)},
        )
        # Nothing was booked last year: a change "from zero" is undefined, never 0% or infinity.
        self.assertIsNone(result["kpis"]["sales"]["change_percent"])

    def test_a_new_organization_shows_zeros(self):
        with tenant_context(organization_id=self.org_b.id):
            result = dashboard.get_business_summary(
                organization=self.org_b, from_date=FY_START, to_date=FY_END, as_of=AS_OF, allowed=everything
            )
        self.assertEqual(result["kpis"]["sales"]["amount"], Decimal("0"))
        self.assertEqual(result["kpis"]["receivables"]["amount"], Decimal("0"))
        self.assertFalse(result["kpis"]["cash_and_bank"]["configured"])
        self.assertEqual(result["recent_transactions"], [])
        self.assertEqual(result["gst"]["position"], "nil")
        self.assertFalse(result["low_stock"]["enabled"])


class SalesOverviewTests(DashboardFixture, TestCase):
    def overview(self):
        with tenant_context(organization_id=self.org_a.id):
            return dashboard.get_sales_overview(
                organization=self.org_a, from_date=FY_START, to_date=FY_END, as_of=AS_OF, allowed=everything
            )

    def test_every_issued_invoice_is_in_exactly_one_state(self):
        status = self.overview()["invoice_status"]
        counts = {state: value["count"] for state, value in status["states"].items()}
        # The part-paid invoice is past due: it is overdue, and counted once.
        self.assertEqual(counts, {"paid": 2, "part_paid": 0, "unpaid": 1, "overdue": 1})
        self.assertEqual(status["total"], 4)
        self.assertEqual((status["draft_count"], status["void_count"]), (1, 1))

    def test_part_paid_before_the_due_date(self):
        with tenant_context(organization_id=self.org_a.id):
            self._receive(self.unpaid_current, "100", datetime.date(2026, 6, 10))
        counts = {state: value["count"] for state, value in self.overview()["invoice_status"]["states"].items()}
        self.assertEqual(counts["part_paid"], 1)
        self.assertEqual(counts["unpaid"], 0)

    def test_totals_equal_the_sales_reports(self):
        result = self.overview()
        with tenant_context(organization_id=self.org_a.id):
            by_customer = get_sales_by_customer(organization=self.org_a, from_date=FY_START, to_date=FY_END)
        self.assertEqual(result["kpis"]["total_sales"]["amount"], sum(r["total_sales"] for r in by_customer))
        self.assertEqual(result["kpis"]["amount_received"]["amount"], Decimal("1200"))
        self.assertEqual(sum(m["sales"] for m in result["monthly"]), result["kpis"]["total_sales"]["amount"])
        self.assertEqual(sum(m["collections"] for m in result["monthly"]), Decimal("1200"))
        self.assertEqual(result["kpis"]["outstanding"]["amount"], Decimal("600"))
        self.assertEqual(result["kpis"]["overdue"], {"amount": Decimal("300"), "count": 1})
        self.assertEqual(result["top_customers"][0]["outstanding"], Decimal("600"))

    def test_rows_carry_received_and_balance(self):
        rows = {row["id"]: row for row in self.overview()["recent_invoices"]}
        row = rows[self.part_paid_overdue.id]
        self.assertEqual((row["received"], row["balance"], row["payment_state"]), (Decimal("200"), Decimal("300"), "overdue"))
        self.assertNotIn(self.draft.id, rows)


class PurchasesOverviewTests(DashboardFixture, TestCase):
    def test_purchases_overview(self):
        with tenant_context(organization_id=self.org_a.id):
            result = dashboard.get_purchases_overview(
                organization=self.org_a, from_date=FY_START, to_date=FY_END, as_of=AS_OF, allowed=everything
            )
        kpis = result["kpis"]
        self.assertEqual(kpis["total_purchases"]["amount"], Decimal("520"))
        self.assertEqual(kpis["total_expenses"]["amount"], Decimal("75"))
        self.assertEqual(kpis["outstanding_bills"], {"amount": Decimal("370"), "count": 2})
        self.assertEqual(kpis["overdue_bills"], {"amount": Decimal("250"), "count": 1})
        self.assertEqual(kpis["payments_made"]["amount"], Decimal("150"))
        self.assertEqual(sum(m["purchases"] for m in result["monthly"]), Decimal("520"))
        self.assertEqual(result["recent_expenses"][0]["category"], "Office Expenses")

    def test_expenses_hidden_from_a_role_without_them(self):
        with tenant_context(organization_id=self.org_a.id):
            result = dashboard.get_purchases_overview(
                organization=self.org_a, from_date=FY_START, to_date=FY_END, as_of=AS_OF,
                allowed=lambda permission: permission != "purchases.view_expenses",
            )
        self.assertIsNone(result["kpis"]["total_expenses"])
        self.assertIsNone(result["recent_expenses"])
        self.assertIsNone(result["monthly"][0]["expenses"])


class DashboardAPITests(DashboardFixture, APITestCase):
    def get(self, path, user, org, **params):
        self.client.force_authenticate(user=user)
        return self.client.get(path, params, HTTP_X_ORGANIZATION_ID=str(org.id))

    def test_money_is_a_string_and_the_default_period_is_the_fiscal_year(self):
        response = self.get("/api/v1/reports/dashboard/summary/", self.user_a, self.org_a, as_of_date="2026-06-15")
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.data["kpis"]["sales"]["amount"], "1800.00")
        self.assertEqual(response.data["period"], {"from_date": FY_START, "to_date": FY_END})
        self.assertEqual(response.data["currency"], self.org_a.default_currency_id)

    def test_each_dashboard_answers(self):
        for path in ("sales", "purchases"):
            response = self.get(
                f"/api/v1/reports/dashboard/{path}/", self.user_a, self.org_a,
                from_date="2026-04-01", to_date="2027-03-31",
            )
            self.assertEqual(response.status_code, 200, response.content)

    def test_another_organization_sees_only_its_own_books(self):
        response = self.get("/api/v1/reports/dashboard/sales/", self.user_b, self.org_b)
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.data["kpis"]["total_sales"]["amount"], "0")
        self.assertEqual(response.data["recent_invoices"], [])

    def test_a_non_member_is_refused(self):
        for path in ("summary", "sales", "purchases"):
            response = self.get(f"/api/v1/reports/dashboard/{path}/", self.user_b, self.org_a)
            self.assertIn(response.status_code, (403, 404), path)

    def test_period_validation(self):
        cases = [
            {"from_date": "2026-04-01"},
            {"from_date": "2026-05-01", "to_date": "2026-04-01"},
            {"from_date": "2020-01-01", "to_date": "2026-01-01"},
            {"from_date": "not-a-date", "to_date": "2026-01-01"},
        ]
        for params in cases:
            response = self.get("/api/v1/reports/dashboard/summary/", self.user_a, self.org_a, **params)
            self.assertEqual(response.status_code, 400, params)
