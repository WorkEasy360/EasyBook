"""Customer refunds (services/refunds.py): paying back credit held for a customer."""

import datetime
import threading
from decimal import Decimal

from django.db import connection
from django.db.models import Sum
from django.test import TestCase, TransactionTestCase
from rest_framework.test import APIClient

from accounting.models.account import AccountType
from accounting.models.journal import JournalLine
from accounting.services.accounts import create_account
from accounts.models import FiscalYear
from authz.roles import Role
from core.exceptions import ApplicationError
from core.tenancy import tenant_context
from core.tests.factories import make_currency, make_membership, make_org_with_owner, make_user
from items.models.item import ItemType
from items.services.items import create_item
from items.services.units import create_unit
from sales.models.refund import CustomerRefund
from sales.selectors import get_credit_note_available_credit, get_payment_available_credit
from sales.services.credit_notes import create_credit_note, issue_credit_note, void_credit_note
from sales.services.customers import create_customer
from sales.services.invoices import create_invoice, post_invoice
from sales.services.payments import record_payment
from sales.services.refunds import record_refund

D = Decimal


def day(n: int) -> datetime.date:
    return datetime.date(2026, 4, n)


class RefundFixtures:
    """Shared setup; combined with TestCase or TransactionTestCase below."""

    email = "refund-owner@example.com"

    def setUp(self):
        self.org, self.owner, _ = make_org_with_owner("Refund Org", self.email)
        self.currency = make_currency("INR")
        with tenant_context(organization_id=self.org.id):
            FiscalYear.objects.create(organization=self.org, start_date=day(1), end_date=datetime.date(2027, 3, 31))
            self.ar = create_account(organization=self.org, code="1100", name="AR", account_type=AccountType.ASSET)
            self.bank = create_account(organization=self.org, code="1000", name="Bank", account_type=AccountType.ASSET)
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

    def _invoice(self, amount, on=None):
        invoice = create_invoice(
            organization=self.org, customer=self.customer, invoice_date=on or day(2), due_date=day(30),
            receivable_account=self.ar, lines=[{"item": self.item, "quantity": D("1"), "unit_price": D(amount)}],
        )
        return post_invoice(invoice_id=invoice.id, organization=self.org)

    def _credit_note(self, invoice, amount, issue=True):
        note = create_credit_note(
            organization=self.org, customer=self.customer, credit_note_date=day(5), source_invoice=invoice,
            unapplied_credit_account=self.credits,
            lines=[{"item": self.item, "quantity": D("1"), "unit_price": D(amount)}],
        )
        return issue_credit_note(credit_note_id=note.id, organization=self.org) if issue else note

    def _overpayment(self, invoice, amount, allocated):
        return record_payment(
            organization=self.org, customer=self.customer, payment_date=day(6), amount=D(amount),
            destination_account=self.bank, unapplied_credit_account=self.credits,
            allocations=[{"invoice": invoice, "amount": D(allocated)}],
        )


class RefundServiceTests(RefundFixtures, TestCase):
    def _journal(self, refund):
        return {
            (line.account_id, line.debit, line.credit)
            for line in JournalLine.objects.filter(journal_entry_id=refund.accounting_journal_id)
        }

    def test_refunds_credit_note_excess_and_posts_balanced_journal(self):
        with tenant_context(organization_id=self.org.id):
            invoice = self._invoice("100")
            note = self._credit_note(invoice, "160")  # 100 settles the invoice, 60 is held as credit
            self.assertEqual(get_credit_note_available_credit(credit_note=note), D("60"))

            refund = record_refund(
                organization=self.org, credit_note_id=note.id, refund_date=day(8), amount=D("60"),
                source_account=self.bank, actor=self.owner,
            )

            self.assertTrue(refund.refund_number.startswith("RF-"))
            self.assertEqual(refund.customer_id, self.customer.id)
            self.assertEqual(refund.credit_account_id, self.credits.id)
            self.assertEqual(
                self._journal(refund), {(self.credits.id, D("60"), D("0")), (self.bank.id, D("0"), D("60"))}
            )
            self.assertEqual(get_credit_note_available_credit(credit_note=note), D("0"))

    def test_refunds_payment_overpayment_from_the_liability_the_payment_credited(self):
        with tenant_context(organization_id=self.org.id):
            invoice = self._invoice("100")
            payment = self._overpayment(invoice, "150", "100")
            refund = record_refund(
                organization=self.org, payment_id=payment.id, refund_date=day(9), amount=D("50"),
                source_account=self.bank,
            )
            self.assertEqual(refund.credit_account_id, self.credits.id)
            self.assertEqual(
                self._journal(refund), {(self.credits.id, D("50"), D("0")), (self.bank.id, D("0"), D("50"))}
            )
            self.assertEqual(get_payment_available_credit(payment=payment), D("0"))

    def test_partial_refunds_never_exceed_the_credit_held(self):
        with tenant_context(organization_id=self.org.id):
            invoice = self._invoice("100")
            payment = self._overpayment(invoice, "150", "100")
            with self.assertRaises(ApplicationError) as ctx:
                record_refund(
                    organization=self.org, payment_id=payment.id, refund_date=day(9), amount=D("50.01"),
                    source_account=self.bank,
                )
            self.assertEqual(ctx.exception.get_codes(), "refund_exceeds_credit")

            record_refund(
                organization=self.org, payment_id=payment.id, refund_date=day(9), amount=D("30"),
                source_account=self.bank,
            )
            record_refund(
                organization=self.org, payment_id=payment.id, refund_date=day(10), amount=D("20"),
                source_account=self.bank,
            )
            with self.assertRaises(ApplicationError) as ctx:
                record_refund(
                    organization=self.org, payment_id=payment.id, refund_date=day(10), amount=D("0.01"),
                    source_account=self.bank,
                )
            self.assertEqual(ctx.exception.get_codes(), "no_refundable_credit")

    def test_credit_fully_applied_to_its_invoice_has_nothing_to_refund(self):
        with tenant_context(organization_id=self.org.id):
            note = self._credit_note(self._invoice("100"), "40")
            with self.assertRaises(ApplicationError) as ctx:
                record_refund(
                    organization=self.org, credit_note_id=note.id, refund_date=day(8), amount=D("1"),
                    source_account=self.bank,
                )
            self.assertEqual(ctx.exception.get_codes(), "no_refundable_credit")

    def test_draft_credit_note_cannot_be_refunded(self):
        with tenant_context(organization_id=self.org.id):
            note = self._credit_note(self._invoice("100"), "160", issue=False)
            with self.assertRaises(ApplicationError) as ctx:
                record_refund(
                    organization=self.org, credit_note_id=note.id, refund_date=day(8), amount=D("1"),
                    source_account=self.bank,
                )
            self.assertEqual(ctx.exception.get_codes(), "credit_note_not_refundable")

    def test_refunded_credit_note_cannot_be_voided(self):
        with tenant_context(organization_id=self.org.id):
            note = self._credit_note(self._invoice("100"), "160")
            record_refund(
                organization=self.org, credit_note_id=note.id, refund_date=day(8), amount=D("10"),
                source_account=self.bank,
            )
            with self.assertRaises(ApplicationError) as ctx:
                void_credit_note(credit_note_id=note.id, organization=self.org)
            self.assertEqual(ctx.exception.get_codes(), "credit_note_refunded")

    def test_rejects_bad_inputs(self):
        with tenant_context(organization_id=self.org.id):
            payment = self._overpayment(self._invoice("100"), "150", "100")
            note = self._credit_note(self._invoice("100"), "160")
            cases = [
                ({"payment_id": payment.id, "refund_date": day(5)}, "refund_before_source"),
                ({"payment_id": payment.id, "source_account": self.credits}, "invalid_account_type"),
                ({"payment_id": payment.id, "amount": D("0")}, "refund_amount_invalid"),
                ({"payment_id": payment.id, "credit_note_id": note.id}, "refund_source_required"),
                ({}, "refund_source_required"),
            ]
            for overrides, code in cases:
                kwargs = {"refund_date": day(9), "amount": D("10"), "source_account": self.bank, **overrides}
                with self.subTest(code=code), self.assertRaises(ApplicationError) as ctx:
                    record_refund(organization=self.org, **kwargs)
                self.assertEqual(ctx.exception.get_codes(), code)
            self.assertFalse(CustomerRefund.objects.exists())

    def test_refund_is_append_only(self):
        with tenant_context(organization_id=self.org.id):
            payment = self._overpayment(self._invoice("100"), "150", "100")
            refund = record_refund(
                organization=self.org, payment_id=payment.id, refund_date=day(9), amount=D("10"),
                source_account=self.bank,
            )
            refund.notes = "edited"
            with self.assertRaises(ValueError):
                refund.save()
            with self.assertRaises(ValueError):
                refund.delete()


class RefundAPITests(RefundFixtures, TestCase):
    url = "/api/v1/sales/refunds/"

    def setUp(self):
        super().setUp()
        self.api = APIClient()
        with tenant_context(organization_id=self.org.id):
            self.payment = self._overpayment(self._invoice("100"), "150", "100")

    def _as(self, role):
        user = make_user(f"refund-{role}@example.com")
        make_membership(self.org, user, role=role)
        self.api.force_authenticate(user=user)

    def _body(self, **overrides):
        return {
            "payment_id": str(self.payment.id), "refund_date": "2026-04-09", "amount": "50.00",
            "source_account_id": str(self.bank.id), "payment_method": "bank_transfer", **overrides,
        }

    def _post(self, body, **headers):
        return self.api.post(self.url, body, format="json", HTTP_X_ORGANIZATION_ID=str(self.org.id), **headers)

    def test_accountant_records_a_refund_and_a_repeated_key_does_not_pay_twice(self):
        self._as(Role.ACCOUNTANT)
        first = self._post(self._body(), HTTP_IDEMPOTENCY_KEY="refund-key-1")
        self.assertEqual(first.status_code, 201, first.content)
        self.assertEqual(first.data["amount"], "50.00")
        again = self._post(self._body(), HTTP_IDEMPOTENCY_KEY="refund-key-1")
        self.assertEqual(again.status_code, 201)
        self.assertEqual(again.data["id"], first.data["id"])
        with tenant_context(organization_id=self.org.id):
            self.assertEqual(CustomerRefund.objects.count(), 1)

    def test_staff_cannot_refund_but_can_read_refunds(self):
        self._as(Role.STAFF)
        self.assertEqual(self._post(self._body()).status_code, 403)
        listed = self.api.get(self.url, HTTP_X_ORGANIZATION_ID=str(self.org.id))
        self.assertEqual(listed.status_code, 200)

    def test_viewer_cannot_refund(self):
        self._as(Role.VIEWER)
        self.assertEqual(self._post(self._body()).status_code, 403)

    def test_payment_detail_reports_available_credit(self):
        self._as(Role.VIEWER)
        response = self.api.get(f"/api/v1/sales/payments/{self.payment.id}/", HTTP_X_ORGANIZATION_ID=str(self.org.id))
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["available_credit"], "50.00")

    def test_another_organizations_payment_is_not_found(self):
        other_org, other_owner, _ = make_org_with_owner("Other Org", "refund-other@example.com")
        with tenant_context(organization_id=other_org.id):
            other_bank = create_account(
                organization=other_org, code="1000", name="Bank", account_type=AccountType.ASSET
            )
        self.api.force_authenticate(user=other_owner)
        response = self.api.post(
            self.url, self._body(source_account_id=str(other_bank.id)), format="json",
            HTTP_X_ORGANIZATION_ID=str(other_org.id),
        )
        self.assertEqual(response.status_code, 404)
        with tenant_context(organization_id=self.org.id):
            self.assertFalse(CustomerRefund.objects.exists())


class ConcurrentRefundTests(RefundFixtures, TransactionTestCase):
    email = "refund-race@example.com"

    def test_concurrent_refunds_of_the_same_credit_pay_out_once(self):
        with tenant_context(organization_id=self.org.id):
            payment = self._overpayment(self._invoice("100"), "150", "100")
        results, errors = [], []
        lock = threading.Lock()

        def do_refund():
            try:
                with tenant_context(organization_id=self.org.id):
                    refund = record_refund(
                        organization=self.org, payment_id=payment.id, refund_date=day(9), amount=D("50"),
                        source_account=self.bank,
                    )
                with lock:
                    results.append(refund.id)
            except ApplicationError as exc:
                with lock:
                    errors.append(exc.get_codes())
            finally:
                connection.close()

        threads = [threading.Thread(target=do_refund) for _ in range(4)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()

        self.assertEqual(len(results), 1)
        self.assertEqual(errors, ["no_refundable_credit"] * 3)
        with tenant_context(organization_id=self.org.id):
            total = CustomerRefund.objects.aggregate(total=Sum("amount"))["total"]
        self.assertEqual(total, D("50"))
