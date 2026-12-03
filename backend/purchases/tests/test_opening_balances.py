"""Vendor opening balances (services/opening_balances.py): payables carried
over from before the books started, settled by vendor payments like a bill."""

import datetime
from decimal import Decimal

from rest_framework.test import APIClient

from accounting.models.account import AccountType
from accounting.models.journal import JournalEntry, JournalLine
from accounting.services.accounts import create_account
from authz.roles import Role
from core.exceptions import ApplicationError
from core.tenancy import tenant_context
from core.tests.factories import make_membership, make_user
from purchases.models.bill import BillStatus
from purchases.models.opening_balance import VendorOpeningBalance, VendorOpeningBalanceStatus
from purchases.models.payment import VendorPaymentAllocation
from purchases.selectors import (
    get_outstanding_vendor_opening_balances,
    get_payment_unapplied_amount,
    get_vendor_opening_balance_amount_due,
)
from purchases.services.bills import create_bill, post_bill
from purchases.services.opening_balances import record_vendor_opening_balance, void_vendor_opening_balance
from purchases.services.payments import record_vendor_payment
from purchases.services.vendors import archive_vendor, create_vendor
from purchases.tests.base import DUE_DATE, ORDER_DATE, PurchasesTestsBase
from reports.selectors.dashboard import payables_position
from reports.selectors.payables import get_ap_ageing, get_vendor_balances

D = Decimal


def day(n: int) -> datetime.date:
    return datetime.date(2026, 4, n)


class VendorOpeningBalanceTestsBase(PurchasesTestsBase):
    def setUp(self):
        super().setUp()
        with tenant_context(organization_id=self.org_a.id):
            self.equity = create_account(
                organization=self.org_a, code="3900", name="Opening Balance Equity", account_type=AccountType.EQUITY
            )

    def _opening(self, amount="500", on=None, due=None, vendor=None):
        return record_vendor_opening_balance(
            organization=self.org_a, vendor_id=(vendor or self.vendor).id, opening_date=on or day(1),
            due_date=due, amount=D(amount), payable_account=self.ap_account, contra_account=self.equity,
            reference="Old system #77", actor=self.user_a,
        )

    def _bill(self, amount):
        bill = create_bill(
            organization=self.org_a, vendor=self.vendor, bill_date=ORDER_DATE, due_date=DUE_DATE,
            payable_account=self.ap_account, lines=self._service_lines(quantity=D("1"), unit_price=D(amount)),
        )
        return post_bill(bill_id=bill.id, organization=self.org_a)

    def _pay(self, amount, allocations, on=None):
        return record_vendor_payment(
            organization=self.org_a, vendor=self.vendor, payment_date=on or day(12), amount=D(amount),
            source_account=self.bank_account, vendor_advance_account=self.vendor_advance_account,
            allocations=allocations,
        )

    def _journal_lines(self, journal_id):
        return {
            (line.account_id, line.debit, line.credit)
            for line in JournalLine.objects.filter(journal_entry_id=journal_id)
        }


class VendorOpeningBalanceServiceTests(VendorOpeningBalanceTestsBase):
    def test_records_and_posts_equity_against_payable_never_an_expense(self):
        with tenant_context(organization_id=self.org_a.id):
            opening = self._opening("500")
            self.assertTrue(opening.number.startswith("VOB-"))
            self.assertEqual(opening.status, VendorOpeningBalanceStatus.OPEN)
            self.assertEqual(opening.due_date, day(1))  # defaults to the opening date
            self.assertEqual(
                self._journal_lines(opening.accounting_journal_id),
                {(self.equity.id, D("500"), D("0")), (self.ap_account.id, D("0"), D("500"))},
            )
            self.assertFalse(JournalLine.objects.filter(account=self.purchase_expense_account).exists())
            self.assertEqual(get_vendor_opening_balance_amount_due(opening_balance=opening), D("500"))

    def test_rejects_bad_inputs(self):
        with tenant_context(organization_id=self.org_a.id):
            cases = [
                ({"amount": D("0")}, "opening_balance_amount_invalid"),
                ({"payable_account": self.bank_account}, "invalid_account_type"),
                ({"contra_account": self.purchase_expense_account}, "invalid_account_type"),
                ({"due_date": datetime.date(2026, 3, 31), "opening_date": day(1)}, "due_date_before_opening_date"),
                ({"vendor_id": self.vendor_b.id}, "vendor_not_found"),
            ]
            for overrides, code in cases:
                kwargs = {
                    "organization": self.org_a, "vendor_id": self.vendor.id, "opening_date": day(1),
                    "amount": D("10"), "payable_account": self.ap_account, "contra_account": self.equity,
                    **overrides,
                }
                with self.subTest(code=code), self.assertRaises(ApplicationError) as ctx:
                    record_vendor_opening_balance(**kwargs)
                self.assertEqual(ctx.exception.get_codes(), code)

            archive_vendor(vendor=self.vendor)
            with self.assertRaises(ApplicationError) as ctx:
                self._opening("10")
            self.assertEqual(ctx.exception.get_codes(), "vendor_inactive")
            self.assertFalse(VendorOpeningBalance.objects.exists())

    def test_is_append_only(self):
        with tenant_context(organization_id=self.org_a.id):
            opening = self._opening()
            opening.amount = D("1")
            with self.assertRaises(ValueError):
                opening.save()
            with self.assertRaises(ValueError):
                opening.delete()

    def test_payment_settles_opening_balance_and_debits_its_payable(self):
        with tenant_context(organization_id=self.org_a.id):
            opening = self._opening("500")
            payment = self._pay("300", [{"opening_balance": opening, "amount": D("300")}])

            allocation = VendorPaymentAllocation.objects.get(payment=payment)
            self.assertEqual((allocation.opening_balance_id, allocation.bill_id), (opening.id, None))
            self.assertEqual(get_vendor_opening_balance_amount_due(opening_balance=opening), D("200"))
            self.assertEqual(get_payment_unapplied_amount(payment=payment), D("0"))
            self.assertEqual(
                self._journal_lines(payment.accounting_journal_id),
                {(self.ap_account.id, D("300"), D("0")), (self.bank_account.id, D("0"), D("300"))},
            )

    def test_one_payment_across_a_bill_and_an_opening_balance_with_an_advance(self):
        with tenant_context(organization_id=self.org_a.id):
            opening = self._opening("500")
            bill = self._bill("100")
            payment = self._pay("650", [
                {"opening_balance": opening, "amount": D("500")},
                {"bill": bill, "amount": D("100")},
            ])
            bill.refresh_from_db()
            self.assertEqual(bill.status, BillStatus.PAID)
            self.assertEqual(get_vendor_opening_balance_amount_due(opening_balance=opening), D("0"))
            self.assertEqual(get_payment_unapplied_amount(payment=payment), D("50"))
            self.assertEqual(list(get_outstanding_vendor_opening_balances(organization=self.org_a)), [])

    def test_payment_allocation_guards(self):
        with tenant_context(organization_id=self.org_a.id):
            opening = self._opening("100")
            other = create_vendor(
                organization=self.org_a, vendor_code="VEN-2", display_name="Other", currency=self.currency
            )
            others_opening = self._opening("100", vendor=other)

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
            self.assertEqual(ctx.exception.get_codes(), "opening_balance_vendor_mismatch")

            void_vendor_opening_balance(opening_balance_id=opening.id, organization=self.org_a)
            with self.assertRaises(ApplicationError) as ctx:
                self._pay("10", [{"opening_balance": opening, "amount": D("10")}])
            self.assertEqual(ctx.exception.get_codes(), "opening_balance_not_payable")

    def test_void_reverses_the_journal_and_is_refused_once_paid(self):
        with tenant_context(organization_id=self.org_a.id):
            opening = self._opening("500")
            voided = void_vendor_opening_balance(opening_balance_id=opening.id, organization=self.org_a)
            self.assertEqual(voided.status, VendorOpeningBalanceStatus.VOID)
            self.assertEqual(get_vendor_opening_balance_amount_due(opening_balance=voided), D("0"))
            reversal = JournalEntry.objects.get(reverses_id=opening.accounting_journal_id)
            self.assertEqual(
                self._journal_lines(reversal.id),
                {(self.equity.id, D("0"), D("500")), (self.ap_account.id, D("500"), D("0"))},
            )
            # Voiding twice is a no-op, not a second reversal.
            void_vendor_opening_balance(opening_balance_id=opening.id, organization=self.org_a)
            self.assertEqual(JournalEntry.objects.filter(reverses_id=opening.accounting_journal_id).count(), 1)

            paid = self._opening("200")
            self._pay("50", [{"opening_balance": paid, "amount": D("50")}])
            with self.assertRaises(ApplicationError) as ctx:
                void_vendor_opening_balance(opening_balance_id=paid.id, organization=self.org_a)
            self.assertEqual(ctx.exception.get_codes(), "opening_balance_has_payments")


class VendorOpeningBalanceReportTests(VendorOpeningBalanceTestsBase):
    def test_ap_ageing_vendor_balances_and_dashboard_include_open_opening_balances(self):
        as_of = day(30)
        with tenant_context(organization_id=self.org_a.id):
            opening = self._opening("500", due=day(5))  # 25 days overdue on the 30th
            voided = self._opening("70")
            void_vendor_opening_balance(opening_balance_id=voided.id, organization=self.org_a)
            bill = self._bill("100")  # due 10 May: current on the 30th
            self._pay("200", [{"opening_balance": opening, "amount": D("150")}, {"bill": bill, "amount": D("50")}])

            ageing = get_ap_ageing(organization=self.org_a, as_of=as_of)
            self.assertEqual(ageing["grand_total"], D("400"))  # 350 opening + 50 bill
            self.assertEqual(ageing["totals"]["1-30"], D("350"))
            row = ageing["buckets"]["1-30"][0]
            self.assertEqual(
                (row["document_type"], row["document_id"], row["bill_id"], row["bill_number"]),
                ("opening_balance", opening.id, None, opening.number),
            )
            self.assertEqual((row["amount_due"], row["days_overdue"]), (D("350"), 25))
            current = ageing["buckets"]["current"][0]
            self.assertEqual((current["document_type"], current["document_id"]), ("bill", bill.id))

            self.assertEqual(get_vendor_balances(organization=self.org_a)[0]["balance"], D("400"))

            position = payables_position(organization=self.org_a, as_of=as_of)
            self.assertEqual(position["amount"], ageing["grand_total"])
            self.assertEqual(position["overdue_amount"], D("350"))
            self.assertEqual((position["count"], position["overdue_count"]), (2, 1))


class VendorOpeningBalanceAPITests(VendorOpeningBalanceTestsBase):
    url = "/api/v1/purchases/opening-balances/"

    def setUp(self):
        super().setUp()
        self.api = APIClient()

    def _as(self, role):
        user = make_user(f"vendor-opening-{role}@example.com")
        make_membership(self.org_a, user, role=role)
        self.api.force_authenticate(user=user)

    def _body(self, **overrides):
        return {
            "vendor_id": str(self.vendor.id), "opening_date": "2026-04-01", "due_date": "2026-04-15",
            "amount": "500.00", "payable_account_id": str(self.ap_account.id),
            "contra_account_id": str(self.equity.id), "reference": "Old #1", **overrides,
        }

    def _post(self, url, body=None, **headers):
        return self.api.post(url, body or {}, format="json", HTTP_X_ORGANIZATION_ID=str(self.org_a.id), **headers)

    def _get(self, url):
        return self.api.get(url, HTTP_X_ORGANIZATION_ID=str(self.org_a.id))

    def test_accountant_records_reads_and_voids_and_a_repeated_key_records_once(self):
        self._as(Role.ACCOUNTANT)
        first = self._post(self.url, self._body(), HTTP_IDEMPOTENCY_KEY="vob-key-1")
        self.assertEqual(first.status_code, 201, first.content)
        self.assertEqual((first.data["amount"], first.data["amount_due"]), ("500.00", "500.00"))
        again = self._post(self.url, self._body(), HTTP_IDEMPOTENCY_KEY="vob-key-1")
        self.assertEqual(again.data["id"], first.data["id"])
        with tenant_context(organization_id=self.org_a.id):
            self.assertEqual(VendorOpeningBalance.objects.count(), 1)

        listed = self._get(f"{self.url}?vendor={self.vendor.id}")
        self.assertEqual(listed.status_code, 200)
        self.assertEqual([row["id"] for row in listed.data["results"]], [first.data["id"]])
        self.assertEqual(listed.data["results"][0]["amount_due"], "500.00")

        voided = self._post(f"{self.url}{first.data['id']}/void/")
        self.assertEqual(voided.status_code, 200, voided.content)
        self.assertEqual((voided.data["status"], voided.data["amount_due"]), ("void", "0.00"))

    def test_payment_api_applies_to_an_opening_balance(self):
        with tenant_context(organization_id=self.org_a.id):
            opening = self._opening("500")
        self._as(Role.ACCOUNTANT)
        response = self._post("/api/v1/purchases/payments/", {
            "vendor_id": str(self.vendor.id), "payment_date": "2026-04-12", "amount": "200.00",
            "source_account_id": str(self.bank_account.id),
            "allocations": [{"opening_balance_id": str(opening.id), "amount": "200.00"}],
        })
        self.assertEqual(response.status_code, 201, response.content)
        self.assertEqual(response.data["allocations"][0]["opening_balance"], opening.id)
        self.assertIsNone(response.data["allocations"][0]["bill"])
        detail = self._get(f"{self.url}{opening.id}/")
        self.assertEqual((detail.data["amount_paid"], detail.data["amount_due"]), ("200.00", "300.00"))

        neither = self._post("/api/v1/purchases/payments/", {
            "vendor_id": str(self.vendor.id), "payment_date": "2026-04-12", "amount": "10.00",
            "source_account_id": str(self.bank_account.id), "allocations": [{"amount": "10.00"}],
        })
        self.assertEqual(neither.status_code, 400)

    def test_staff_and_viewer_may_read_but_not_record_or_void(self):
        with tenant_context(organization_id=self.org_a.id):
            opening = self._opening()
        for role in (Role.STAFF, Role.VIEWER):
            with self.subTest(role=role):
                self._as(role)
                self.assertEqual(self._post(self.url, self._body()).status_code, 403)
                self.assertEqual(self._post(f"{self.url}{opening.id}/void/").status_code, 403)
                self.assertEqual(self._get(f"{self.url}{opening.id}/").status_code, 200)

    def test_another_organization_cannot_see_or_void_it(self):
        with tenant_context(organization_id=self.org_a.id):
            opening = self._opening()
        self.api.force_authenticate(user=self.user_b)
        headers = {"HTTP_X_ORGANIZATION_ID": str(self.org_b.id)}
        self.assertEqual(self.api.get(f"{self.url}{opening.id}/", **headers).status_code, 404)
        self.assertEqual(self.api.post(f"{self.url}{opening.id}/void/", **headers).status_code, 404)
        self.assertEqual(self.api.get(self.url, **headers).data["count"], 0)
        with tenant_context(organization_id=self.org_a.id):
            opening.refresh_from_db()
            self.assertEqual(opening.status, VendorOpeningBalanceStatus.OPEN)
