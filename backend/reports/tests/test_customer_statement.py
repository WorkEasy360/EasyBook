"""Customer statement (reports/selectors/receivables.py::get_customer_statement).

The reconciliation test is the one that matters: a statement's closing balance
must agree with the AR reports (customer balance from outstanding invoices)
once the customer's unapplied credit is taken off - otherwise two screens show
the same customer owing two different amounts.
"""

import datetime
from decimal import Decimal

from rest_framework.test import APIClient

from accounting.models.account import AccountType
from accounting.services.accounts import create_account
from authz.roles import Role
from core.tenancy import tenant_context
from core.tests.factories import make_membership, make_org_with_owner, make_user
from reports.selectors.receivables import get_customer_balances, get_customer_statement
from reports.tests.test_receivables import ReceivablesTestsBase
from sales.models.payment import PaymentAllocation
from sales.services.credit_notes import create_credit_note, issue_credit_note
from sales.services.invoices import create_invoice, void_invoice
from sales.services.payments import record_payment
from sales.services.refunds import record_refund

D = Decimal
APRIL = datetime.date(2026, 4, 1)


def day(n: int, month: int = 4) -> datetime.date:
    return datetime.date(2026, month, n)


class CustomerStatementTests(ReceivablesTestsBase):
    def setUp(self):
        super().setUp()
        with tenant_context(organization_id=self.org.id):
            self.unapplied = create_account(
                organization=self.org, code="2300", name="Customer credits", account_type=AccountType.LIABILITY
            )

    def _pay(self, amount, on, allocations, customer=None):
        return record_payment(
            organization=self.org, customer=customer or self.customer_1, payment_date=on, amount=D(amount),
            destination_account=self.bank_account, unapplied_credit_account=self.unapplied,
            allocations=[{"invoice": inv, "amount": D(a)} for inv, a in allocations],
        )

    def _credit(self, invoice, amount, on):
        credit_note = create_credit_note(
            organization=self.org, customer=invoice.customer, credit_note_date=on, source_invoice=invoice,
            unapplied_credit_account=self.unapplied,
            lines=[{"item": self.item_a, "quantity": D("1"), "unit_price": D(amount)}],
        )
        return issue_credit_note(credit_note_id=credit_note.id, organization=self.org)

    def test_opening_running_and_closing_balance(self):
        with tenant_context(organization_id=self.org.id):
            march = self._make_invoice(self.customer_1, self.item_a, D("500"), day(10, 3), day(25, 3))
            self._pay("200", day(20, 3), [(march, "200")])
            april = self._make_invoice(self.customer_1, self.item_a, D("300"), day(5), day(20))
            self._credit(april, "50", day(8))
            self._pay("250", day(12), [(march, "250")])
            # After the period: must not appear and must not move the closing balance.
            self._make_invoice(self.customer_1, self.item_a, D("999"), day(2, 5), day(20, 5))
            # Another customer's documents never appear.
            self._make_invoice(self.customer_2, self.item_a, D("777"), day(6), day(20))

            result = get_customer_statement(
                organization=self.org, customer=self.customer_1, from_date=APRIL, to_date=day(30)
            )

        self.assertEqual(result["opening_balance"], D("300"))
        self.assertEqual(
            [(e["kind"], e["debit"], e["credit"], e["balance"]) for e in result["entries"]],
            [
                ("invoice", D("300"), D("0"), D("600")),
                ("credit_note", D("0"), D("50"), D("550")),
                ("payment", D("0"), D("250"), D("300")),
            ],
        )
        self.assertEqual(result["totals"], {
            "opening_balances": D("0"), "invoiced": D("300"), "credited": D("50"), "received": D("250"),
            "refunded": D("0"),
        })
        self.assertEqual(result["closing_balance"], D("300"))
        self.assertEqual(result["customer"]["display_name"], "Alpha Co")

    def test_draft_and_void_documents_are_excluded(self):
        with tenant_context(organization_id=self.org.id):
            create_invoice(
                organization=self.org, customer=self.customer_1, invoice_date=day(3), due_date=day(20),
                receivable_account=self.ar_account,
                lines=[{"item": self.item_a, "quantity": D("1"), "unit_price": D("400")}],
            )
            voided = self._make_invoice(self.customer_1, self.item_a, D("150"), day(4), day(20))
            void_invoice(invoice_id=voided.id, organization=self.org)
            kept = self._make_invoice(self.customer_1, self.item_a, D("100"), day(6), day(20))

            result = get_customer_statement(
                organization=self.org, customer=self.customer_1, from_date=APRIL, to_date=day(30)
            )

        self.assertEqual([e["document_id"] for e in result["entries"]], [kept.id])
        self.assertEqual(result["closing_balance"], D("100"))

    def test_closing_balance_reconciles_to_ar_balance_less_unapplied_credit(self):
        with tenant_context(organization_id=self.org.id):
            first = self._make_invoice(self.customer_1, self.item_a, D("1000"), day(1), day(15))
            second = self._make_invoice(self.customer_1, self.item_b, D("400"), day(3), day(18))
            third = self._make_invoice(self.customer_1, self.item_a, D("80"), day(4), day(19))
            self._pay("300", day(9), [(first, "300")])
            # Overpays the second invoice by 100: that 100 is unapplied credit.
            overpayment = self._pay("500", day(10), [(second, "400")])
            # Credits 120 against an 80 invoice: 40 of it exceeds the balance.
            excess_note = self._credit(third, "120", day(11))
            self._credit(first, "200", day(12))
            # Pays 30 of the overpayment back: a debit on the statement, and 30 less credit held.
            refund = record_refund(
                organization=self.org, payment_id=overpayment.id, refund_date=day(13), amount=D("30"),
                source_account=self.bank_account,
            )

            statement = get_customer_statement(
                organization=self.org, customer=self.customer_1, from_date=APRIL, to_date=day(30)
            )
            balances = {row["customer_id"]: row["balance"] for row in get_customer_balances(organization=self.org)}
            unapplied = (
                sum(a.amount for a in PaymentAllocation.objects.filter(payment=overpayment, invoice__isnull=True))
                + excess_note.total - excess_note.amount_applied_to_invoice
                - refund.amount
            )

        self.assertEqual(unapplied, D("110"))
        self.assertEqual(statement["totals"]["refunded"], D("30"))
        self.assertEqual(statement["entries"][-1]["kind"], "refund")
        self.assertEqual(balances[self.customer_1.id], D("500"))
        self.assertEqual(statement["closing_balance"], balances[self.customer_1.id] - unapplied)

    def test_opening_balance_is_zero_with_no_earlier_documents(self):
        with tenant_context(organization_id=self.org.id):
            result = get_customer_statement(
                organization=self.org, customer=self.customer_1, from_date=APRIL, to_date=day(30)
            )
        self.assertEqual(result["opening_balance"], D("0"))
        self.assertEqual(result["entries"], [])
        self.assertEqual(result["closing_balance"], D("0"))


class CustomerStatementAPITests(ReceivablesTestsBase):
    def setUp(self):
        super().setUp()
        self.api = APIClient()
        self.other_org, self.other_owner, _ = make_org_with_owner("Other", "statement-other@example.com")
        with tenant_context(organization_id=self.org.id):
            self._make_invoice(self.customer_1, self.item_a, D("250"), day(5), day(20))

    def _url(self, customer_id):
        return f"/api/v1/reports/receivables/customer-statement/{customer_id}/"

    def _get(self, user, org, customer_id, **params):
        self.api.force_authenticate(user=user)
        return self.api.get(self._url(customer_id), params, HTTP_X_ORGANIZATION_ID=str(org.id))

    def test_owner_gets_statement_with_decimal_strings(self):
        response = self._get(self.user, self.org, self.customer_1.id, from_date="2026-04-01", to_date="2026-04-30")
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.data["opening_balance"], "0")
        self.assertEqual(response.data["closing_balance"], "250.00")
        self.assertEqual(response.data["entries"][0]["debit"], "250.00")
        self.assertEqual(response.data["period"]["from_date"], day(1))

    def test_viewer_can_read_statement(self):
        viewer = make_user("statement-viewer@example.com")
        make_membership(self.org, viewer, role=Role.VIEWER)
        response = self._get(viewer, self.org, self.customer_1.id, from_date="2026-04-01", to_date="2026-04-30")
        self.assertEqual(response.status_code, 200)

    def test_customer_of_another_organization_is_not_found(self):
        response = self._get(
            self.other_owner, self.other_org, self.customer_1.id, from_date="2026-04-01", to_date="2026-04-30"
        )
        self.assertEqual(response.status_code, 404)

    def test_non_member_cannot_read_statement_by_naming_the_organization(self):
        response = self._get(
            self.other_owner, self.org, self.customer_1.id, from_date="2026-04-01", to_date="2026-04-30"
        )
        self.assertIn(response.status_code, (403, 404))

    def test_one_sided_or_inverted_period_is_rejected(self):
        response = self._get(self.user, self.org, self.customer_1.id, from_date="2026-04-01")
        self.assertEqual(response.status_code, 400)
        response = self._get(self.user, self.org, self.customer_1.id, from_date="2026-04-30", to_date="2026-04-01")
        self.assertEqual(response.status_code, 400)
        response = self._get(self.user, self.org, self.customer_1.id, from_date="2026-13-01", to_date="2026-04-01")
        self.assertEqual(response.status_code, 400)

    def test_default_period_is_fiscal_year_to_date(self):
        response = self._get(self.user, self.org, self.customer_1.id)
        self.assertEqual(response.status_code, 200)
        period = response.data["period"]
        self.assertLessEqual(period["from_date"], period["to_date"])
        self.assertLessEqual(period["to_date"], datetime.date.today() + datetime.timedelta(days=1))

    def test_unknown_customer_is_not_found(self):
        response = self._get(self.user, self.org, "00000000-0000-0000-0000-000000000000")
        self.assertEqual(response.status_code, 404)
