"""Customer opening balances (services/opening_balances.py): receivables carried
over from before the books started, settled by payments like an invoice."""

import datetime
from decimal import Decimal

from django.test import TestCase
from rest_framework.test import APIClient

from accounting.models.account import AccountType
from accounting.models.journal import JournalEntry, JournalLine
from accounting.services.accounts import create_account
from accounts.models import FiscalYear
from authz.roles import Role
from core.exceptions import ApplicationError
from core.tenancy import tenant_context
from core.tests.factories import make_currency, make_membership, make_org_with_owner, make_user
from items.models.item import ItemType
from items.services.items import create_item
from items.services.units import create_unit
from reports.selectors.dashboard import receivables_position
from reports.selectors.receivables import get_ar_ageing, get_customer_balances, get_customer_statement
from sales.models.invoice import InvoiceStatus
from sales.models.opening_balance import CustomerOpeningBalance, OpeningBalanceStatus
from sales.models.payment import PaymentAllocation
from sales.selectors import (
    get_opening_balance_amount_due,
    get_outstanding_opening_balances,
    get_payment_unapplied_amount,
)
from sales.services.customers import archive_customer, create_customer
from sales.services.invoices import create_invoice, post_invoice
from sales.services.opening_balances import record_customer_opening_balance, void_customer_opening_balance
from sales.services.payments import record_payment

D = Decimal


def day(n: int) -> datetime.date:
    return datetime.date(2026, 4, n)


class OpeningBalanceFixtures:
    email = "opening-owner@example.com"

    def setUp(self):
        self.org, self.owner, _ = make_org_with_owner("Opening Org", self.email)
        self.currency = make_currency("INR")
        with tenant_context(organization_id=self.org.id):
            FiscalYear.objects.create(organization=self.org, start_date=day(1), end_date=datetime.date(2027, 3, 31))
            self.ar = create_account(organization=self.org, code="1100", name="AR", account_type=AccountType.ASSET)
            self.bank = create_account(organization=self.org, code="1000", name="Bank", account_type=AccountType.ASSET)
            self.equity = create_account(
                organization=self.org, code="3900", name="Opening Balance Equity", account_type=AccountType.EQUITY
            )
            self.credits = create_account(
                organization=self.org, code="2300", name="Customer credits", account_type=AccountType.LIABILITY
            )
            self.sales = create_account(organization=self.org, code="4000", name="Sales", account_type=AccountType.INCOME)
            unit = create_unit(organization=self.org, code="EA", name="Each")
            self.item = create_item(
                organization=self.org, item_type=ItemType.SERVICE, name="Consulting", unit=unit,
                sales_account=self.sales,
            )
            self.customer = create_customer(
                organization=self.org, customer_code="C-1", display_name="Acme", currency=self.currency
            )

    def _opening(self, amount="500", on=None, due=None, customer=None):
        return record_customer_opening_balance(
            organization=self.org, customer_id=(customer or self.customer).id, opening_date=on or day(1),
            due_date=due, amount=D(amount), receivable_account=self.ar, contra_account=self.equity,
            reference="Old system #77", actor=self.owner,
        )

    def _invoice(self, amount, due=None):
        invoice = create_invoice(
            organization=self.org, customer=self.customer, invoice_date=day(2), due_date=due or day(30),
            receivable_account=self.ar, lines=[{"item": self.item, "quantity": D("1"), "unit_price": D(amount)}],
        )
        return post_invoice(invoice_id=invoice.id, organization=self.org)

    def _pay(self, amount, allocations, on=None):
        return record_payment(
            organization=self.org, customer=self.customer, payment_date=on or day(10), amount=D(amount),
            destination_account=self.bank, unapplied_credit_account=self.credits, allocations=allocations,
        )


class OpeningBalanceServiceTests(OpeningBalanceFixtures, TestCase):
    def _journal_lines(self, journal_id):
        return {
            (line.account_id, line.debit, line.credit)
            for line in JournalLine.objects.filter(journal_entry_id=journal_id)
        }

    def test_records_and_posts_receivable_against_equity_never_revenue(self):
        with tenant_context(organization_id=self.org.id):
            opening = self._opening("500")
            self.assertTrue(opening.number.startswith("OB-"))
            self.assertEqual(opening.status, OpeningBalanceStatus.OPEN)
            self.assertEqual(opening.due_date, day(1))  # defaults to the opening date
            self.assertEqual(opening.currency_id, self.org.default_currency_id)
            self.assertEqual(
                self._journal_lines(opening.accounting_journal_id),
                {(self.ar.id, D("500"), D("0")), (self.equity.id, D("0"), D("500"))},
            )
            self.assertFalse(JournalLine.objects.filter(account=self.sales).exists())
            self.assertEqual(get_opening_balance_amount_due(opening_balance=opening), D("500"))

    def test_rejects_bad_inputs(self):
        with tenant_context(organization_id=self.org.id):
            cases = [
                ({"amount": D("0")}, "opening_balance_amount_invalid"),
                ({"receivable_account": self.equity}, "invalid_account_type"),
                ({"contra_account": self.sales}, "invalid_account_type"),
                ({"due_date": datetime.date(2026, 3, 31), "opening_date": day(1)}, "due_date_before_opening_date"),
            ]
            for overrides, code in cases:
                kwargs = {
                    "organization": self.org, "customer_id": self.customer.id, "opening_date": day(1),
                    "amount": D("10"), "receivable_account": self.ar, "contra_account": self.equity, **overrides,
                }
                with self.subTest(code=code), self.assertRaises(ApplicationError) as ctx:
                    record_customer_opening_balance(**kwargs)
                self.assertEqual(ctx.exception.get_codes(), code)

            archive_customer(customer=self.customer)
            with self.assertRaises(ApplicationError) as ctx:
                self._opening("10")
            self.assertEqual(ctx.exception.get_codes(), "customer_inactive")
            self.assertFalse(CustomerOpeningBalance.objects.exists())

    def test_is_append_only(self):
        with tenant_context(organization_id=self.org.id):
            opening = self._opening()
            opening.amount = D("1")
            with self.assertRaises(ValueError):
                opening.save()
            with self.assertRaises(ValueError):
                opening.delete()

    def test_payment_settles_opening_balance_and_credits_its_receivable(self):
        with tenant_context(organization_id=self.org.id):
            opening = self._opening("500")
            payment = self._pay("300", [{"opening_balance": opening, "amount": D("300")}])

            allocation = PaymentAllocation.objects.get(payment=payment)
            self.assertEqual((allocation.opening_balance_id, allocation.invoice_id), (opening.id, None))
            self.assertEqual(get_opening_balance_amount_due(opening_balance=opening), D("200"))
            self.assertEqual(get_payment_unapplied_amount(payment=payment), D("0"))
            self.assertEqual(
                self._journal_lines(payment.accounting_journal_id),
                {(self.bank.id, D("300"), D("0")), (self.ar.id, D("0"), D("300"))},
            )

    def test_one_payment_across_an_invoice_and_an_opening_balance_with_overpayment(self):
        with tenant_context(organization_id=self.org.id):
            opening = self._opening("500")
            invoice = self._invoice("100")
            payment = self._pay("650", [
                {"opening_balance": opening, "amount": D("500")},
                {"invoice": invoice, "amount": D("100")},
            ])
            invoice.refresh_from_db()
            self.assertEqual(invoice.status, InvoiceStatus.PAID)
            self.assertEqual(get_opening_balance_amount_due(opening_balance=opening), D("0"))
            self.assertEqual(get_payment_unapplied_amount(payment=payment), D("50"))
            self.assertEqual(list(get_outstanding_opening_balances(organization=self.org)), [])

    def test_payment_allocation_guards(self):
        with tenant_context(organization_id=self.org.id):
            opening = self._opening("100")
            other = create_customer(
                organization=self.org, customer_code="C-2", display_name="Other", currency=self.currency
            )
            others_opening = self._opening("100", customer=other)

            with self.assertRaises(ApplicationError) as ctx:
                self._pay("150", [{"opening_balance": opening, "amount": D("150")}])
            self.assertEqual(ctx.exception.get_codes(), "over_allocation")

            with self.assertRaises(ApplicationError) as ctx:
                self._pay("120", [
                    {"opening_balance": opening, "amount": D("60")},
                    {"opening_balance": opening, "amount": D("60")},
                ])
            self.assertEqual(ctx.exception.get_codes(), "over_allocation")

            with self.assertRaises(ApplicationError) as ctx:
                self._pay("10", [{"opening_balance": others_opening, "amount": D("10")}])
            self.assertEqual(ctx.exception.get_codes(), "opening_balance_customer_mismatch")

            void_customer_opening_balance(opening_balance_id=opening.id, organization=self.org)
            with self.assertRaises(ApplicationError) as ctx:
                self._pay("10", [{"opening_balance": opening, "amount": D("10")}])
            self.assertEqual(ctx.exception.get_codes(), "opening_balance_not_payable")

    def test_void_reverses_the_journal_and_is_refused_once_paid(self):
        with tenant_context(organization_id=self.org.id):
            opening = self._opening("500")
            voided = void_customer_opening_balance(opening_balance_id=opening.id, organization=self.org)
            self.assertEqual(voided.status, OpeningBalanceStatus.VOID)
            self.assertEqual(get_opening_balance_amount_due(opening_balance=voided), D("0"))
            reversal = JournalEntry.objects.get(reverses_id=opening.accounting_journal_id)
            self.assertEqual(
                self._journal_lines(reversal.id),
                {(self.ar.id, D("0"), D("500")), (self.equity.id, D("500"), D("0"))},
            )
            # Voiding twice is a no-op, not a second reversal.
            void_customer_opening_balance(opening_balance_id=opening.id, organization=self.org)
            self.assertEqual(JournalEntry.objects.filter(reverses_id=opening.accounting_journal_id).count(), 1)

            paid = self._opening("200")
            self._pay("50", [{"opening_balance": paid, "amount": D("50")}])
            with self.assertRaises(ApplicationError) as ctx:
                void_customer_opening_balance(opening_balance_id=paid.id, organization=self.org)
            self.assertEqual(ctx.exception.get_codes(), "opening_balance_has_payments")


class OpeningBalanceReportTests(OpeningBalanceFixtures, TestCase):
    def test_ageing_balances_dashboard_and_statement_include_open_opening_balances(self):
        as_of = day(30)
        with tenant_context(organization_id=self.org.id):
            opening = self._opening("500", due=datetime.date(2026, 4, 5))  # 25 days overdue on the 30th
            voided = self._opening("70")
            void_customer_opening_balance(opening_balance_id=voided.id, organization=self.org)
            invoice = self._invoice("100", due=datetime.date(2026, 5, 15))
            self._pay("200", [{"opening_balance": opening, "amount": D("150")}, {"invoice": invoice, "amount": D("50")}])

            ageing = get_ar_ageing(organization=self.org, as_of=as_of)
            self.assertEqual(ageing["grand_total"], D("400"))  # 350 opening + 50 invoice
            self.assertEqual(ageing["totals"]["1-30"], D("350"))
            row = ageing["buckets"]["1-30"][0]
            self.assertEqual(
                (row["document_type"], row["document_id"], row["invoice_id"], row["invoice_number"]),
                ("opening_balance", opening.id, None, opening.number),
            )
            self.assertEqual((row["amount_due"], row["days_overdue"]), (D("350"), 25))
            self.assertEqual(ageing["buckets"]["current"][0]["document_type"], "invoice")

            self.assertEqual(get_customer_balances(organization=self.org)[0]["balance"], D("400"))

            position = receivables_position(organization=self.org, as_of=as_of)
            self.assertEqual(position["amount"], ageing["grand_total"])
            self.assertEqual(position["overdue_amount"], D("350"))
            self.assertEqual((position["count"], position["overdue_count"]), (2, 1))

            statement = get_customer_statement(
                organization=self.org, customer=self.customer, from_date=day(1), to_date=as_of
            )
            kinds = [entry["kind"] for entry in statement["entries"]]
            self.assertEqual(kinds, ["opening_balance", "invoice", "payment"])  # the void one is not listed
            self.assertEqual(statement["totals"]["opening_balances"], D("500"))
            # Reconciles to AR: no credit is held, so the closing balance is the AR balance.
            self.assertEqual(statement["closing_balance"], D("400"))

            later = get_customer_statement(
                organization=self.org, customer=self.customer, from_date=day(2), to_date=as_of
            )
            self.assertEqual(later["opening_balance"], D("500"))  # carried in before the period


class OpeningBalanceAPITests(OpeningBalanceFixtures, TestCase):
    url = "/api/v1/sales/opening-balances/"

    def setUp(self):
        super().setUp()
        self.api = APIClient()

    def _as(self, role):
        user = make_user(f"opening-{role}@example.com")
        make_membership(self.org, user, role=role)
        self.api.force_authenticate(user=user)

    def _body(self, **overrides):
        return {
            "customer_id": str(self.customer.id), "opening_date": "2026-04-01", "due_date": "2026-04-15",
            "amount": "500.00", "receivable_account_id": str(self.ar.id), "contra_account_id": str(self.equity.id),
            "reference": "Old #1", **overrides,
        }

    def _post(self, url, body=None, **headers):
        return self.api.post(url, body or {}, format="json", HTTP_X_ORGANIZATION_ID=str(self.org.id), **headers)

    def _get(self, url):
        return self.api.get(url, HTTP_X_ORGANIZATION_ID=str(self.org.id))

    def test_accountant_records_reads_and_voids_and_a_repeated_key_records_once(self):
        self._as(Role.ACCOUNTANT)
        first = self._post(self.url, self._body(), HTTP_IDEMPOTENCY_KEY="ob-key-1")
        self.assertEqual(first.status_code, 201, first.content)
        self.assertEqual((first.data["amount"], first.data["amount_due"]), ("500.00", "500.00"))
        again = self._post(self.url, self._body(), HTTP_IDEMPOTENCY_KEY="ob-key-1")
        self.assertEqual(again.data["id"], first.data["id"])
        with tenant_context(organization_id=self.org.id):
            self.assertEqual(CustomerOpeningBalance.objects.count(), 1)

        listed = self._get(f"{self.url}?customer={self.customer.id}")
        self.assertEqual(listed.status_code, 200)
        self.assertEqual([row["id"] for row in listed.data["results"]], [first.data["id"]])
        self.assertEqual(listed.data["results"][0]["amount_due"], "500.00")

        voided = self._post(f"{self.url}{first.data['id']}/void/")
        self.assertEqual(voided.status_code, 200, voided.content)
        self.assertEqual((voided.data["status"], voided.data["amount_due"]), ("void", "0.00"))

    def test_payment_api_applies_to_an_opening_balance(self):
        with tenant_context(organization_id=self.org.id):
            opening = self._opening("500")
        self._as(Role.STAFF)
        response = self._post("/api/v1/sales/payments/", {
            "customer_id": str(self.customer.id), "payment_date": "2026-04-10", "amount": "200.00",
            "destination_account_id": str(self.bank.id),
            "allocations": [{"opening_balance_id": str(opening.id), "amount": "200.00"}],
        })
        self.assertEqual(response.status_code, 201, response.content)
        self.assertEqual(response.data["allocations"][0]["opening_balance"], opening.id)
        self.assertIsNone(response.data["allocations"][0]["invoice"])
        detail = self._get(f"{self.url}{opening.id}/")
        self.assertEqual((detail.data["amount_paid"], detail.data["amount_due"]), ("200.00", "300.00"))

        both = self._post("/api/v1/sales/payments/", {
            "customer_id": str(self.customer.id), "payment_date": "2026-04-10", "amount": "10.00",
            "destination_account_id": str(self.bank.id),
            "allocations": [{"amount": "10.00"}],
        })
        self.assertEqual(both.status_code, 400)

    def test_staff_and_viewer_may_read_but_not_record_or_void(self):
        with tenant_context(organization_id=self.org.id):
            opening = self._opening()
        for role in (Role.STAFF, Role.VIEWER):
            with self.subTest(role=role):
                self._as(role)
                self.assertEqual(self._post(self.url, self._body()).status_code, 403)
                self.assertEqual(self._post(f"{self.url}{opening.id}/void/").status_code, 403)
                self.assertEqual(self._get(f"{self.url}{opening.id}/").status_code, 200)

    def test_another_organization_cannot_see_or_void_it(self):
        with tenant_context(organization_id=self.org.id):
            opening = self._opening()
        other_org, other_owner, _ = make_org_with_owner("Other Org", "opening-other@example.com")
        self.api.force_authenticate(user=other_owner)
        headers = {"HTTP_X_ORGANIZATION_ID": str(other_org.id)}
        self.assertEqual(self.api.get(f"{self.url}{opening.id}/", **headers).status_code, 404)
        self.assertEqual(self.api.post(f"{self.url}{opening.id}/void/", **headers).status_code, 404)
        self.assertEqual(self.api.get(self.url, **headers).data["count"], 0)
        with tenant_context(organization_id=self.org.id):
            opening.refresh_from_db()
            self.assertEqual(opening.status, OpeningBalanceStatus.OPEN)
