import datetime
import threading
from decimal import Decimal

from django.db import OperationalError, connection
from django.test import TestCase, TransactionTestCase
from rest_framework.test import APIClient

from accounting.models.account import AccountType
from accounting.models.journal import JournalStatus
from accounting.services.accounts import create_account
from accounting.services.fiscal import assert_period_open, close_fiscal_year, reopen_fiscal_year
from accounting.services.journals import create_draft_journal
from accounting.services.posting import post_journal
from accounts.models import FiscalYear
from audit.models import AuditLog
from authz.roles import Role
from core.exceptions import ApplicationError
from core.tenancy import tenant_context
from core.tests.factories import make_currency, make_membership, make_org_with_owner, make_user


class FiscalControlTests(TestCase):
    def setUp(self):
        self.org, self.user, _ = make_org_with_owner("Acme", "fiscal-owner@example.com")
        self.currency = make_currency("INR")
        with tenant_context(organization_id=self.org.id):
            self.cash = create_account(organization=self.org, code="1000", name="Cash", account_type=AccountType.ASSET)
            self.revenue = create_account(
                organization=self.org, code="4000", name="Revenue", account_type=AccountType.INCOME
            )
            self.open_year = FiscalYear.objects.create(
                organization=self.org, start_date=datetime.date(2026, 4, 1), end_date=datetime.date(2027, 3, 31)
            )
            self.closed_year = FiscalYear.objects.create(
                organization=self.org,
                start_date=datetime.date(2025, 4, 1),
                end_date=datetime.date(2026, 3, 31),
                is_closed=True,
            )

    def _draft(self, posting_date):
        with tenant_context(organization_id=self.org.id):
            return create_draft_journal(
                organization=self.org,
                posting_date=posting_date,
                currency=self.currency,
                lines=[
                    {"account_id": self.cash.id, "debit": Decimal("10.00")},
                    {"account_id": self.revenue.id, "credit": Decimal("10.00")},
                ],
                created_by=self.user,
            )

    def test_posting_to_open_period_works(self):
        journal = self._draft("2026-05-01")
        with tenant_context(organization_id=self.org.id):
            posted = post_journal(journal_id=journal.id, organization=self.org, actor=self.user)
        self.assertEqual(posted.status, JournalStatus.POSTED)

    def test_posting_to_closed_period_fails(self):
        journal = self._draft("2025-06-01")
        with tenant_context(organization_id=self.org.id):
            with self.assertRaises(ApplicationError):
                post_journal(journal_id=journal.id, organization=self.org, actor=self.user)


class CloseAndReopenFiscalYearTests(TestCase):
    def setUp(self):
        self.org, self.owner, _ = make_org_with_owner("Close Org", "fiscal-close-owner@example.com")
        self.currency = make_currency("INR")
        with tenant_context(organization_id=self.org.id):
            self.cash = create_account(organization=self.org, code="1000", name="Cash", account_type=AccountType.ASSET)
            self.revenue = create_account(
                organization=self.org, code="4000", name="Revenue", account_type=AccountType.INCOME
            )
            self.last_year = FiscalYear.objects.create(
                organization=self.org, start_date=datetime.date(2025, 4, 1), end_date=datetime.date(2026, 3, 31)
            )
            self.this_year = FiscalYear.objects.create(
                organization=self.org, start_date=datetime.date(2026, 4, 1), end_date=datetime.date(2027, 3, 31)
            )
        self.today = datetime.date(2026, 6, 1)

    def _post(self, posting_date):
        with tenant_context(organization_id=self.org.id):
            journal = create_draft_journal(
                organization=self.org, posting_date=posting_date, currency=self.currency,
                lines=[
                    {"account_id": self.cash.id, "debit": Decimal("10.00")},
                    {"account_id": self.revenue.id, "credit": Decimal("10.00")},
                ],
                created_by=self.owner,
            )
            return post_journal(journal_id=journal.id, organization=self.org, actor=self.owner)

    def _close(self, fiscal_year, today=None):
        with tenant_context(organization_id=self.org.id):
            return close_fiscal_year(
                fiscal_year_id=fiscal_year.id, organization=self.org, today=today or self.today, actor=self.owner
            )

    def test_closing_an_ended_year_refuses_postings_into_it_and_is_audited(self):
        self._post("2026-03-15")
        closed = self._close(self.last_year)
        self.assertTrue(closed.is_closed)
        with self.assertRaises(ApplicationError) as ctx:
            self._post("2026-03-20")
        self.assertEqual(ctx.exception.get_codes(), "fiscal_period_closed")
        # The open year is untouched.
        self.assertEqual(self._post("2026-05-01").status, JournalStatus.POSTED)
        # Closing again is a no-op: one audit entry.
        self._close(self.last_year)
        with tenant_context(organization_id=self.org.id):
            entries = AuditLog.objects.filter(object_type="accounts.FiscalYear", object_id=str(self.last_year.id))
            self.assertEqual([e.changes for e in entries], [{"is_closed": {"from": False, "to": True}}])

    def test_a_year_that_has_not_ended_cannot_be_closed(self):
        for today in (self.today, datetime.date(2027, 3, 31)):
            with self.subTest(today=today), self.assertRaises(ApplicationError) as ctx:
                self._close(self.this_year, today=today)
            self.assertEqual(ctx.exception.get_codes(), "fiscal_year_not_ended")
        self.assertTrue(self._close(self.this_year, today=datetime.date(2027, 4, 1)).is_closed)

    def test_reopening_needs_a_reason_and_accepts_postings_again(self):
        self._close(self.last_year)
        with tenant_context(organization_id=self.org.id):
            with self.assertRaises(ApplicationError) as ctx:
                reopen_fiscal_year(fiscal_year_id=self.last_year.id, organization=self.org, reason="  ")
            self.assertEqual(ctx.exception.get_codes(), "reopen_reason_required")
            reopened = reopen_fiscal_year(
                fiscal_year_id=self.last_year.id, organization=self.org, reason="Audit adjustment", actor=self.owner
            )
            self.assertFalse(reopened.is_closed)
            entry = AuditLog.objects.filter(object_type="accounts.FiscalYear").order_by("-created_at").first()
            self.assertEqual(entry.changes["reason"], "Audit adjustment")
        self.assertEqual(self._post("2026-03-20").status, JournalStatus.POSTED)


class FiscalYearCloseAPITests(TestCase):
    def setUp(self):
        self.org, self.owner, _ = make_org_with_owner("Close API Org", "fiscal-api-owner@example.com")
        with tenant_context(organization_id=self.org.id):
            # Ended long before any real "today" the API resolves.
            self.year = FiscalYear.objects.create(
                organization=self.org, start_date=datetime.date(2020, 4, 1), end_date=datetime.date(2021, 3, 31)
            )
        self.api = APIClient()

    def _as(self, role):
        user = make_user(f"fiscal-api-{role}@example.com")
        make_membership(self.org, user, role=role)
        self.api.force_authenticate(user=user)

    def _post(self, action, body=None, org=None):
        return self.api.post(
            f"/api/v1/accounting/fiscal-years/{self.year.id}/{action}/", body or {}, format="json",
            HTTP_X_ORGANIZATION_ID=str((org or self.org).id),
        )

    def test_accountant_closes_but_only_the_owner_reopens(self):
        self._as(Role.ACCOUNTANT)
        closed = self._post("close")
        self.assertEqual(closed.status_code, 200, closed.content)
        self.assertTrue(closed.data["is_closed"])
        self.assertEqual(self._post("reopen", {"reason": "Fix"}).status_code, 403)

        self.api.force_authenticate(user=self.owner)
        self.assertEqual(self._post("reopen").status_code, 400)  # no reason
        reopened = self._post("reopen", {"reason": "Late supplier bill"})
        self.assertEqual(reopened.status_code, 200, reopened.content)
        self.assertFalse(reopened.data["is_closed"])

    def test_staff_and_viewer_cannot_close(self):
        for role in (Role.STAFF, Role.VIEWER):
            with self.subTest(role=role):
                self._as(role)
                self.assertEqual(self._post("close").status_code, 403)
        with tenant_context(organization_id=self.org.id):
            self.year.refresh_from_db()
        self.assertFalse(self.year.is_closed)

    def test_another_organization_cannot_close_it(self):
        other_org, other_owner, _ = make_org_with_owner("Other Close Org", "fiscal-api-other@example.com")
        self.api.force_authenticate(user=other_owner)
        self.assertEqual(self._post("close", org=other_org).status_code, 404)
        with tenant_context(organization_id=self.org.id):
            self.year.refresh_from_db()
        self.assertFalse(self.year.is_closed)


class CloseWaitsForInFlightPostingTests(TransactionTestCase):
    """A posting holds FOR SHARE on its fiscal year until it commits, so a close of that year
    cannot slip in between the period check and the posting's commit."""

    def setUp(self):
        self.org, self.owner, _ = make_org_with_owner("Race Org", "fiscal-race-owner@example.com")
        with tenant_context(organization_id=self.org.id):
            self.year = FiscalYear.objects.create(
                organization=self.org, start_date=datetime.date(2025, 4, 1), end_date=datetime.date(2026, 3, 31)
            )

    def _close_in_another_connection(self, outcome):
        try:
            with tenant_context(organization_id=self.org.id):
                with connection.cursor() as cursor:
                    cursor.execute("SET LOCAL lock_timeout = '300ms'")
                close_fiscal_year(
                    fiscal_year_id=self.year.id, organization=self.org, today=datetime.date(2026, 6, 1)
                )
            outcome.append("closed")
        except OperationalError:
            outcome.append("blocked")
        finally:
            connection.close()

    def test_close_blocks_while_a_posting_holds_the_period_check(self):
        outcome = []
        with tenant_context(organization_id=self.org.id):
            assert_period_open(self.year)  # what post_journal does, inside its transaction
            thread = threading.Thread(target=self._close_in_another_connection, args=(outcome,))
            thread.start()
            thread.join()
        self.assertEqual(outcome, ["blocked"])

        # Once the posting's transaction has ended, the close goes through.
        thread = threading.Thread(target=self._close_in_another_connection, args=(outcome,))
        thread.start()
        thread.join()
        self.assertEqual(outcome, ["blocked", "closed"])
