"""An invoice is settled against what the customer owes (`Invoice.receivable_amount`):
the total plus any TCS collected, exactly what `post_invoice` debits to the receivable."""

import datetime
from decimal import Decimal

from accounting.models.account import AccountType
from accounting.services.accounts import create_account
from core.tenancy import tenant_context
from reports.selectors.receivables import get_customer_statement
from sales.models.invoice import Invoice, InvoiceStatus
from sales.selectors import annotate_invoice_settlement, get_invoice_amount_due
from sales.services.payments import record_payment
from sales.tests.test_gst import MAHARASHTRA, SalesGstTestsBase
from tax.enums import WithholdingAppliesTo, WithholdingKind
from tax.services.withholding import create_withholding_section


class InvoiceSettlementAmountTests(SalesGstTestsBase):
    def setUp(self):
        super().setUp()
        self.map_components()
        with tenant_context(organization_id=self.org_a.id):
            tcs_account = create_account(
                organization=self.org_a, code="2160", name="TCS Payable", account_type=AccountType.LIABILITY,
            )
            self.bank = create_account(
                organization=self.org_a, code="1015", name="Settlement Bank", account_type=AccountType.ASSET,
            )
            self.section = create_withholding_section(
                organization=self.org_a, code="206C(1H)", kind=WithholdingKind.TCS,
                applies_to=WithholdingAppliesTo.SALES, rate=Decimal("0.10"), account=tcs_account,
            )
        self.customer = self.make_customer("TCS-C", MAHARASHTRA, gstin="27AAPFU0939F1ZV")
        self.invoice = self.make_invoice(self.customer, withholding_section=self.section)

    def _pay(self, amount):
        with tenant_context(organization_id=self.org_a.id):
            record_payment(
                organization=self.org_a, customer=self.customer, payment_date=self.invoice.invoice_date,
                amount=amount, destination_account=self.bank,
                allocations=[{"invoice": self.invoice, "amount": amount}],
            )
        self.invoice.refresh_from_db()

    def _annotated_due(self):
        with tenant_context(organization_id=self.org_a.id):
            return annotate_invoice_settlement(Invoice.objects.filter(pk=self.invoice.pk)).get().amount_due

    def test_tcs_invoice_is_due_the_total_plus_tcs(self):
        expected = self.invoice.total + Decimal("0.20")
        self.assertEqual(self.invoice.receivable_amount, expected)
        with tenant_context(organization_id=self.org_a.id):
            self.assertEqual(get_invoice_amount_due(invoice=self.invoice), expected)
        self.assertEqual(self._annotated_due(), expected)

    def test_paying_only_the_total_leaves_the_tcs_due(self):
        self._pay(self.invoice.total)
        self.assertEqual(self.invoice.status, InvoiceStatus.PARTIALLY_PAID)
        self.assertEqual(self._annotated_due(), Decimal("0.20"))
        self._pay(Decimal("0.20"))
        self.assertEqual(self.invoice.status, InvoiceStatus.PAID)
        self.assertEqual(self._annotated_due(), Decimal("0.00"))

    def test_customer_statement_charges_the_receivable_amount(self):
        day = self.invoice.invoice_date
        with tenant_context(organization_id=self.org_a.id):
            statement = get_customer_statement(
                organization=self.org_a, customer=self.customer, from_date=day, to_date=day
            )
            later = get_customer_statement(
                organization=self.org_a, customer=self.customer,
                from_date=day + datetime.timedelta(days=1), to_date=day + datetime.timedelta(days=1),
            )
        self.assertEqual(statement["entries"][0]["debit"], self.invoice.receivable_amount)
        self.assertEqual(statement["closing_balance"], self.invoice.receivable_amount)
        self.assertEqual(later["opening_balance"], self.invoice.receivable_amount)
