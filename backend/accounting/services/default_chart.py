"""A standard starting chart of accounts, applied on request to an organization
whose chart is still empty.

Opt-in, never automatic: an organization migrating from another system brings
its own chart, and accounts created here cannot be deleted (only deactivated),
so seeding one nobody asked for would leave clutter forever.

Every ``account_subtype`` comes from the vocabulary reports actually read
(reports/selectors/classification.py), so the Balance Sheet, P&L and Cash Flow
group these accounts correctly from the first posting: fixed assets and
long-term liabilities are split out, cost of goods sold and other income /
expense get their own P&L sections. Accounts without a subtype fall into the
safe default bucket for their type, exactly as a hand-made account would.

The names are generic bookkeeping accounts plus the tax accounts an Indian
business commonly keeps (GST payable/input credit, TDS payable). Nothing here
decides any tax treatment: documents still name the accounts they post to,
and each account can be renamed, re-coded or deactivated afterwards.
"""

from django.db import connection, transaction

from accounting.models.account import Account, AccountType
from accounting.services.accounts import create_account
from core.exceptions import ApplicationError

ASSET, LIABILITY, EQUITY = AccountType.ASSET, AccountType.LIABILITY, AccountType.EQUITY
INCOME, EXPENSE = AccountType.INCOME, AccountType.EXPENSE

# (code, name, type, subtype) - subtypes only from reports/selectors/classification.py.
DEFAULT_CHART: tuple[tuple[str, str, str, str], ...] = (
    ("1000", "Cash in Hand", ASSET, "current_asset"),
    ("1010", "Bank Account", ASSET, "current_asset"),
    ("1100", "Accounts Receivable", ASSET, "current_asset"),
    ("1200", "Inventory Asset", ASSET, "current_asset"),
    ("1300", "GST Input Tax Credit", ASSET, "current_asset"),
    ("1400", "Advances to Vendors", ASSET, "current_asset"),
    ("1500", "Prepaid Expenses", ASSET, "current_asset"),
    ("1700", "Furniture and Equipment", ASSET, "fixed_asset"),
    ("1710", "Accumulated Depreciation", ASSET, "fixed_asset"),
    ("2000", "Accounts Payable", LIABILITY, "current_liability"),
    ("2100", "GST Payable", LIABILITY, "current_liability"),
    ("2200", "TDS Payable", LIABILITY, "current_liability"),
    ("2300", "Customer Credits and Advances", LIABILITY, "current_liability"),
    ("2400", "Accrued Expenses", LIABILITY, "current_liability"),
    ("2700", "Long-term Loans", LIABILITY, "long_term_liability"),
    ("3000", "Owner's Capital", EQUITY, ""),
    ("3100", "Owner's Drawings", EQUITY, ""),
    ("3900", "Opening Balance Equity", EQUITY, ""),
    ("4000", "Sales", INCOME, ""),
    ("4100", "Service Income", INCOME, ""),
    ("4900", "Other Income", INCOME, "other_income"),
    ("4910", "Interest Income", INCOME, "other_income"),
    ("5000", "Cost of Goods Sold", EXPENSE, "cogs"),
    ("5100", "Purchase Price Variance", EXPENSE, "cogs"),
    ("6000", "Salaries and Wages", EXPENSE, ""),
    ("6100", "Rent", EXPENSE, ""),
    ("6200", "Utilities", EXPENSE, ""),
    ("6300", "Office Supplies", EXPENSE, ""),
    ("6400", "Travel", EXPENSE, ""),
    ("6500", "Professional Fees", EXPENSE, ""),
    ("6600", "Bank Charges", EXPENSE, ""),
    ("6700", "Depreciation", EXPENSE, ""),
    ("6800", "Repairs and Maintenance", EXPENSE, ""),
    ("6900", "Advertising and Marketing", EXPENSE, ""),
    ("7000", "Interest Expense", EXPENSE, "other_expense"),
)


@transaction.atomic
def apply_default_chart_of_accounts(*, organization, actor=None) -> list[Account]:
    """Creates DEFAULT_CHART for ``organization``. Refused (409 ``chart_not_empty``)
    once the organization has any account, so it can never collide with or
    duplicate a chart someone already built. Each account is created through
    create_account, so each one is audited like a hand-made account.

    A per-organization advisory lock serializes concurrent requests: the second
    one waits, then sees the accounts the first created and is refused.
    """
    with connection.cursor() as cursor:
        cursor.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))", [f"default_chart:{organization.id}"])
    if Account.objects.filter(organization=organization).exists():
        raise ApplicationError(
            "The chart of accounts already has accounts; the standard chart can only start an empty one.",
            code="chart_not_empty",
            status_code=409,
        )
    return [
        create_account(
            organization=organization, code=code, name=name, account_type=account_type,
            account_subtype=subtype, actor=actor,
        )
        for code, name, account_type, subtype in DEFAULT_CHART
    ]
