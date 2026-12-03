"""A bill is settled against what the vendor is owed (`Bill.payable_amount`), not its total.

`post_bill` credits the payable with total - TDS (and - tax under reverse charge). Amount
due, payment allocation, vendor-credit netting and the PAID status must measure against
that same figure, or a fully settled TDS bill stays "partially paid" forever and a payment
of the bill total over-debits the payable account.
"""

from decimal import Decimal

from core.exceptions import ApplicationError
from core.tenancy import tenant_context
from purchases.models.bill import Bill, BillStatus
from purchases.selectors import annotate_bill_settlement, get_bill_amount_due
from purchases.services.payments import record_vendor_payment
from purchases.tests.base import ORDER_DATE
from purchases.tests.test_gst import MAHARASHTRA, PurchasesGstTestsBase
from tax.enums import TaxTreatment, WithholdingAppliesTo, WithholdingKind
from tax.services.withholding import create_withholding_section


class BillSettlementAmountTests(PurchasesGstTestsBase):
    def setUp(self):
        super().setUp()
        self.map_input_components()

    def _tds_bill(self):
        with tenant_context(organization_id=self.org_a.id):
            section = create_withholding_section(
                organization=self.org_a, code="194Q", kind=WithholdingKind.TDS,
                applies_to=WithholdingAppliesTo.PURCHASE, rate=Decimal("1"), account=self.tds_payable,
            )
        vendor = self.make_vendor("TDS-V", MAHARASHTRA, gstin="27AAPFU0939F1ZV")
        return vendor, self.make_bill(vendor, withholding_section=section)

    def _pay(self, vendor, bill, amount):
        with tenant_context(organization_id=self.org_a.id):
            return record_vendor_payment(
                organization=self.org_a, vendor=vendor, payment_date=ORDER_DATE, amount=amount,
                source_account=self.bank_account, allocations=[{"bill": bill, "amount": amount}],
            )

    def _annotated_due(self, bill):
        with tenant_context(organization_id=self.org_a.id):
            return annotate_bill_settlement(Bill.objects.filter(pk=bill.pk)).get().amount_due

    def test_tds_bill_is_due_net_of_the_withholding_and_matches_the_payable_posted(self):
        _vendor, bill = self._tds_bill()
        self.assertEqual(bill.withholding_amount, Decimal("2.00"))
        expected = bill.total - Decimal("2.00")
        with tenant_context(organization_id=self.org_a.id):
            self.assertEqual(bill.payable_amount, expected)
            self.assertEqual(get_bill_amount_due(bill=bill), expected)
            # The subledger figure is exactly what the journal credited to the payable.
            self.assertEqual(-self.account_movement(bill.accounting_journal, self.ap_account), expected)
        self.assertEqual(self._annotated_due(bill), expected)

    def test_paying_what_is_owed_settles_a_tds_bill_and_the_total_is_refused(self):
        vendor, bill = self._tds_bill()
        with self.assertRaises(ApplicationError) as ctx:
            self._pay(vendor, bill, bill.total)
        self.assertEqual(ctx.exception.get_codes(), "over_allocation")

        self._pay(vendor, bill, Decimal("100.00"))
        bill.refresh_from_db()
        self.assertEqual(bill.status, BillStatus.PARTIALLY_PAID)

        self._pay(vendor, bill, bill.payable_amount - Decimal("100.00"))
        bill.refresh_from_db()
        self.assertEqual(bill.status, BillStatus.PAID)
        with tenant_context(organization_id=self.org_a.id):
            self.assertEqual(get_bill_amount_due(bill=bill), Decimal("0.00"))
        self.assertEqual(self._annotated_due(bill), Decimal("0.00"))

    def test_reverse_charge_bill_is_due_without_the_tax(self):
        self.map_rcm()
        vendor = self.make_vendor("RCM-V", MAHARASHTRA, treatment=TaxTreatment.UNREGISTERED)
        bill = self.make_bill(vendor, is_reverse_charge=True)
        self.assertEqual(bill.total, Decimal("236.00"))
        with tenant_context(organization_id=self.org_a.id):
            self.assertEqual(get_bill_amount_due(bill=bill), Decimal("200.00"))
        self.assertEqual(self._annotated_due(bill), Decimal("200.00"))

        self._pay(vendor, bill, Decimal("200.00"))
        bill.refresh_from_db()
        self.assertEqual(bill.status, BillStatus.PAID)

    def test_ordinary_bill_is_still_due_its_total(self):
        vendor = self.make_vendor("PLAIN-V", MAHARASHTRA, gstin="27AAPFU0939F1ZV")
        bill = self.make_bill(vendor)
        self.assertEqual(bill.payable_amount, bill.total)
        self.assertEqual(self._annotated_due(bill), bill.total)
