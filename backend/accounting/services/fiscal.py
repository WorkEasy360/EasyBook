import datetime

from django.db import connection, transaction

from accounts.models import FiscalYear
from audit.models import AuditLog
from audit.services import record as record_audit
from core.exceptions import ApplicationError

# A typo guard, not a compliance rule: it stops "2026-04-01 → 2028-03-31"
# from silently becoming one two-year period. A first fiscal year may be
# longer than twelve months in some jurisdictions, so the cap is generous.
MAX_FISCAL_YEAR_MONTHS = 18


def get_fiscal_year_for_date(*, organization, posting_date) -> FiscalYear:
    fiscal_year = FiscalYear.objects.filter(
        organization=organization, start_date__lte=posting_date, end_date__gte=posting_date
    ).first()
    if fiscal_year is None:
        raise ApplicationError(
            "No fiscal year covers this posting date.", code="fiscal_year_not_found"
        )
    return fiscal_year


def assert_period_open(fiscal_year: FiscalYear) -> None:
    """Refuses a posting into a closed year.

    Re-reads ``is_closed`` under a FOR SHARE row lock rather than trusting the
    instance: close_fiscal_year takes FOR UPDATE on the same row, so a posting
    in flight and a close of its year serialize - the close waits for the
    posting to commit, or the posting waits for the close and then sees it.
    Postings in the same year only share the lock, so they never block each
    other. Must run inside the posting's transaction (post_journal is atomic).
    """
    with connection.cursor() as cursor:
        cursor.execute(
            # accounts.FiscalYear's table; a literal, so nothing is interpolated into the SQL.
            "SELECT is_closed FROM accounts_fiscalyear WHERE id = %s FOR SHARE",
            [fiscal_year.pk],
        )
        row = cursor.fetchone()
    if row is None or row[0]:
        raise ApplicationError(
            "This fiscal period is closed to new postings.", code="fiscal_period_closed"
        )


def _first_day_months_after(date: datetime.date, months: int) -> datetime.date:
    index = date.month - 1 + months
    return datetime.date(date.year + index // 12, index % 12 + 1, 1)


@transaction.atomic
def create_fiscal_year(*, organization, start_date, end_date, actor=None) -> tuple[FiscalYear, bool]:
    """The only path that creates a FiscalYear. Returns (fiscal_year, created).

    - Idempotent: the exact same range again returns the existing row
      (created=False) — a double-submitted onboarding form is harmless.
    - Refuses a range that overlaps any existing year of the organization, so
      get_fiscal_year_for_date can never be ambiguous.
    - Concurrency-safe: a per-organization transaction-scoped advisory lock
      serializes the check-then-insert, so two simultaneous setup requests
      cannot both pass the overlap check.
    - Audited like every other financial-configuration mutation.
    """
    if end_date <= start_date:
        raise ApplicationError("The fiscal year must end after it starts.", code="fiscal_year_invalid_range")
    if end_date >= _first_day_months_after(start_date, MAX_FISCAL_YEAR_MONTHS):
        raise ApplicationError(
            f"A fiscal year cannot be longer than {MAX_FISCAL_YEAR_MONTHS} months.", code="fiscal_year_too_long"
        )

    with connection.cursor() as cursor:
        cursor.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))", [f"fiscal_year:{organization.id}"])

    existing = FiscalYear.objects.filter(organization=organization, start_date=start_date, end_date=end_date).first()
    if existing is not None:
        return existing, False
    if FiscalYear.objects.filter(organization=organization, start_date__lte=end_date, end_date__gte=start_date).exists():
        raise ApplicationError(
            "This period overlaps an existing fiscal year.", code="fiscal_year_overlap", status_code=409
        )

    fiscal_year = FiscalYear.objects.create(organization=organization, start_date=start_date, end_date=end_date)
    record_audit(
        organization_id=organization.id,
        actor=actor,
        action=AuditLog.Action.CREATE,
        object_type="accounts.FiscalYear",
        object_id=fiscal_year.id,
        changes={"start_date": start_date, "end_date": end_date},
    )
    return fiscal_year, True


def current_fiscal_year(*, organization, today: datetime.date) -> FiscalYear | None:
    return FiscalYear.objects.filter(organization=organization, start_date__lte=today, end_date__gte=today).first()


def _get_fiscal_year_for_update(*, fiscal_year_id, organization) -> FiscalYear:
    try:
        return FiscalYear.objects.select_for_update().get(id=fiscal_year_id, organization=organization)
    except FiscalYear.DoesNotExist:
        raise ApplicationError("Fiscal year not found.", code="fiscal_year_not_found", status_code=404)


@transaction.atomic
def close_fiscal_year(*, fiscal_year_id, organization, today: datetime.date, actor=None) -> FiscalYear:
    """Locks a finished fiscal year against new postings (post_journal refuses
    any posting dated inside it with ``fiscal_period_closed``). Every document
    that posts - invoices, bills, payments, expenses, credit notes, stock
    adjustments, manual journals - goes through post_journal, so this one flag
    locks them all. Nothing already posted changes.

    Only a year that has ended (``end_date`` before the organization's today)
    can be closed: closing the current year would stop all of today's
    bookkeeping. Closing an already-closed year is a no-op.
    """
    fiscal_year = _get_fiscal_year_for_update(fiscal_year_id=fiscal_year_id, organization=organization)
    if fiscal_year.is_closed:
        return fiscal_year
    if fiscal_year.end_date >= today:
        raise ApplicationError(
            "A fiscal year can only be closed after it has ended.", code="fiscal_year_not_ended"
        )
    fiscal_year.is_closed = True
    fiscal_year.save(update_fields=["is_closed", "updated_at"])
    record_audit(
        organization_id=organization.id,
        actor=actor,
        action=AuditLog.Action.UPDATE,
        object_type="accounts.FiscalYear",
        object_id=fiscal_year.id,
        changes={"is_closed": {"from": False, "to": True}},
    )
    return fiscal_year


@transaction.atomic
def reopen_fiscal_year(*, fiscal_year_id, organization, reason: str, actor=None) -> FiscalYear:
    """Unlocks a closed fiscal year so postings dated inside it are accepted
    again. Deliberate and audited with the caller's reason: reopening lets
    books that may already have been reported or filed change."""
    reason = (reason or "").strip()
    if not reason:
        raise ApplicationError("Give a reason for reopening the fiscal year.", code="reopen_reason_required")
    fiscal_year = _get_fiscal_year_for_update(fiscal_year_id=fiscal_year_id, organization=organization)
    if not fiscal_year.is_closed:
        return fiscal_year
    fiscal_year.is_closed = False
    fiscal_year.save(update_fields=["is_closed", "updated_at"])
    record_audit(
        organization_id=organization.id,
        actor=actor,
        action=AuditLog.Action.UPDATE,
        object_type="accounts.FiscalYear",
        object_id=fiscal_year.id,
        changes={"is_closed": {"from": True, "to": False}, "reason": reason},
    )
    return fiscal_year
