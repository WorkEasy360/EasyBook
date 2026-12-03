import datetime

from django.core.exceptions import ValidationError as DjangoValidationError
from rest_framework import generics
from rest_framework.response import Response
from rest_framework.views import APIView

from accounting.api.serializers import AccountSerializer, JournalEntrySerializer
from accounting.models.account import Account
from accounting.selectors import get_trial_balance
from authz.permissions import HasOrgPermission
from authz.roles import Permission
from core.exceptions import ApplicationError
from core.pagination import DefaultPagination
from core.views import OrganizationScopedMixin
from reports.exports.csv import rows_to_csv_response, wants_csv
from reports.selectors.balance_sheet import get_balance_sheet
from reports.selectors.cash_flow import get_cash_flow_statement
from reports.selectors.gl_journal import get_general_ledger_report, get_journal_report_queryset
from reports.selectors.inventory import (
    get_inventory_movement_queryset,
    get_inventory_valuation,
    get_low_stock_report,
    get_stock_adjustment_queryset,
    get_stock_summary,
)
from reports.selectors.params import money, parse_date, to_json_safe
from reports.selectors.payables import (
    get_ap_ageing,
    get_expenses_by_category,
    get_outstanding_bills_report,
    get_overdue_bills_report,
    get_purchases_by_item,
    get_purchases_by_vendor,
    get_vendor_balances,
    get_vendor_statement,
)
from reports.selectors.pnl import get_profit_and_loss
from reports.selectors.projects import get_project_profitability_report
from reports.selectors.receivables import (
    get_ar_ageing,
    get_customer_balances,
    get_customer_statement,
    get_outstanding_invoices_report,
    get_overdue_invoices_report,
    get_sales_by_customer,
    get_sales_by_item,
)
from reports.selectors.tax import (
    get_gst_summary,
    get_gstr1_summary,
    get_gstr3b_summary,
    get_input_tax_register,
    get_output_tax_register,
)


def _pnl_totals_json(totals: dict) -> dict:
    return {key: money(value) for key, value in totals.items()}


def _pnl_sections_json(sections: dict) -> dict:
    return {
        section: [
            {
                "account_id": row["account_id"],
                "account_code": row["account_code"],
                "account_name": row["account_name"],
                "amount": money(row["amount"]),
            }
            for row in rows
        ]
        for section, rows in sections.items()
    }


class ProfitAndLossView(OrganizationScopedMixin, APIView):
    permission_classes = [HasOrgPermission]
    required_permission = Permission.VIEW_REPORTS

    def get(self, request):
        from_date = parse_date(request.query_params.get("from_date"), param_name="from_date")
        to_date = parse_date(request.query_params.get("to_date"), param_name="to_date") or datetime.date.today()
        comparison_from = parse_date(request.query_params.get("comparison_from"), param_name="comparison_from")
        comparison_to = parse_date(request.query_params.get("comparison_to"), param_name="comparison_to")

        result = get_profit_and_loss(
            organization=request.organization,
            from_date=from_date,
            to_date=to_date,
            comparison_from=comparison_from,
            comparison_to=comparison_to,
        )

        payload = {
            "period": result["period"],
            "currency": request.organization.default_currency_id,
            "sections": _pnl_sections_json(result["sections"]),
            "totals": _pnl_totals_json(result["totals"]),
        }
        if "comparison_period" in result:
            payload["comparison_period"] = result["comparison_period"]
            payload["comparison_totals"] = _pnl_totals_json(result["comparison_totals"])
            payload["variance"] = result["variance"]
        return Response(payload)


def _balance_sheet_sections_json(sections: dict) -> dict:
    return {
        section: [
            {
                "account_id": row["account_id"],
                "account_code": row["account_code"],
                "account_name": row["account_name"],
                "amount": money(row["amount"]),
            }
            for row in rows
        ]
        for section, rows in sections.items()
    }


class BalanceSheetView(OrganizationScopedMixin, APIView):
    permission_classes = [HasOrgPermission]
    required_permission = Permission.VIEW_REPORTS

    def get(self, request):
        as_of_date = parse_date(request.query_params.get("as_of_date"), param_name="as_of_date") or datetime.date.today()

        result = get_balance_sheet(organization=request.organization, as_of_date=as_of_date)

        return Response(
            {
                "as_of_date": result["as_of_date"],
                "currency": request.organization.default_currency_id,
                "assets": _balance_sheet_sections_json(result["assets"]),
                "liabilities": _balance_sheet_sections_json(result["liabilities"]),
                "equity": [
                    {
                        "account_id": row["account_id"],
                        "account_code": row["account_code"],
                        "account_name": row["account_name"],
                        "amount": money(row["amount"]),
                    }
                    for row in result["equity"]
                ],
                "totals": {key: money(value) for key, value in result["totals"].items()},
                "is_balanced": result["is_balanced"],
            }
        )


def _cash_flow_rows_json(rows):
    return [
        {
            "account_id": row["account_id"],
            "account_code": row["account_code"],
            "account_name": row["account_name"],
            "amount": money(row["amount"]),
        }
        for row in rows
    ]


class CashFlowView(OrganizationScopedMixin, APIView):
    permission_classes = [HasOrgPermission]
    required_permission = Permission.VIEW_REPORTS

    def get(self, request):
        from_date = parse_date(request.query_params.get("from_date"), param_name="from_date")
        if from_date is None:
            raise ApplicationError("from_date is required.", code="from_date_required")
        to_date = parse_date(request.query_params.get("to_date"), param_name="to_date") or datetime.date.today()

        result = get_cash_flow_statement(organization=request.organization, from_date=from_date, to_date=to_date)

        return Response(
            {
                "period": result["period"],
                "currency": request.organization.default_currency_id,
                "opening_cash": money(result["opening_cash"]),
                "operating_activities": {
                    "net_profit": money(result["operating_activities"]["net_profit"]),
                    "adjustments": _cash_flow_rows_json(result["operating_activities"]["adjustments"]),
                    "total": money(result["operating_activities"]["total"]),
                },
                "investing_activities": {
                    "items": _cash_flow_rows_json(result["investing_activities"]["items"]),
                    "total": money(result["investing_activities"]["total"]),
                },
                "financing_activities": {
                    "items": _cash_flow_rows_json(result["financing_activities"]["items"]),
                    "total": money(result["financing_activities"]["total"]),
                },
                "net_change_in_cash": money(result["net_change_in_cash"]),
                "closing_cash": money(result["closing_cash"]),
                "cash_accounts": result["cash_accounts"],
                "reconciles": result["reconciles"],
            }
        )


class TrialBalanceView(OrganizationScopedMixin, APIView):
    """Thin reporting-namespace wrapper — reuses `accounting.selectors.
    get_trial_balance` verbatim (PHASE 8 spec §6: do not duplicate). The
    authoritative Trial Balance endpoint remains
    `/api/v1/accounting/reports/trial-balance/`; this one exists only to
    give the reports API surface the URL the phase spec lists (§21)."""

    permission_classes = [HasOrgPermission]
    required_permission = Permission.VIEW_REPORTS

    def get(self, request):
        as_of_date = parse_date(request.query_params.get("as_of_date"), param_name="as_of_date") or datetime.date.today()
        from_date = parse_date(request.query_params.get("from_date"), param_name="from_date")

        result = get_trial_balance(organization=request.organization, as_of_date=as_of_date, from_date=from_date)

        return Response(
            {
                "as_of_date": as_of_date,
                "from_date": from_date,
                "is_balanced": result["is_balanced"],
                "total_period_debit": money(result["total_period_debit"]),
                "total_period_credit": money(result["total_period_credit"]),
                "total_closing_debit": money(result["total_closing_debit"]),
                "total_closing_credit": money(result["total_closing_credit"]),
                "rows": [
                    {
                        "account": AccountSerializer(row["account"]).data,
                        "opening_balance": money(row["opening_balance"]),
                        "period_debit": money(row["period_debit"]),
                        "period_credit": money(row["period_credit"]),
                        "closing_debit": money(row["closing_debit"]),
                        "closing_credit": money(row["closing_credit"]),
                    }
                    for row in result["rows"]
                ],
            }
        )


class GeneralLedgerReportView(OrganizationScopedMixin, APIView):
    """Paginated wrapper over `accounting.selectors.get_account_running_ledger`
    (PHASE 8 spec §7). The running balance is computed once over the full,
    deterministically-ordered entry list and only the requested page is
    sliced out of it, so pagination never changes a balance's value."""

    permission_classes = [HasOrgPermission]
    required_permission = Permission.VIEW_TRANSACTIONS
    pagination_class = DefaultPagination

    def get(self, request):
        account_id = request.query_params.get("account")
        if not account_id:
            raise ApplicationError("account is required.", code="account_required")
        try:
            account = Account.objects.get(pk=account_id)
        except (Account.DoesNotExist, ValueError, TypeError, DjangoValidationError):
            raise ApplicationError("Account not found.", code="account_not_found", status_code=404)

        from_date = parse_date(request.query_params.get("from_date"), param_name="from_date")
        to_date = parse_date(request.query_params.get("to_date"), param_name="to_date")

        ledger = get_general_ledger_report(account=account, from_date=from_date, to_date=to_date)

        paginator = self.pagination_class()
        page = paginator.paginate_queryset(ledger["entries"], request, view=self)
        entries_json = [
            {
                "journal_entry_id": entry["journal_entry"].id,
                "journal_number": entry["journal_entry"].journal_number,
                "posting_date": entry["journal_entry"].posting_date,
                "source_type": entry["journal_entry"].source_type,
                "source_id": entry["journal_entry"].source_id,
                "description": entry["line"].description,
                "debit": money(entry["debit"]),
                "credit": money(entry["credit"]),
                "running_balance": money(entry["running_balance"]),
            }
            for entry in page
        ]
        response = paginator.get_paginated_response(entries_json)
        response.data["account"] = AccountSerializer(account).data
        response.data["opening_balance"] = money(ledger["opening_balance"])
        response.data["closing_balance"] = money(ledger["closing_balance"])
        return response


class JournalReportView(OrganizationScopedMixin, generics.ListAPIView):
    """Journal report + detail drill-down list (PHASE 8 spec §8). Defaults
    to POSTED entries only; filters: date range, journal_number, account,
    source_type, status."""

    permission_classes = [HasOrgPermission]
    required_permission = Permission.VIEW_TRANSACTIONS
    serializer_class = JournalEntrySerializer
    pagination_class = DefaultPagination

    def get_queryset(self):
        params = self.request.query_params
        account = None
        account_id = params.get("account")
        if account_id:
            try:
                account = Account.objects.get(pk=account_id)
            except (Account.DoesNotExist, ValueError, TypeError, DjangoValidationError):
                raise ApplicationError("Account not found.", code="account_not_found", status_code=404)

        return get_journal_report_queryset(
            organization=self.request.organization,
            from_date=parse_date(params.get("from_date"), param_name="from_date"),
            to_date=parse_date(params.get("to_date"), param_name="to_date"),
            journal_number=params.get("journal_number"),
            account=account,
            source_type=params.get("source_type"),
            status=params.get("status"),
        )


_INVOICE_ROW_FIELDS = (
    "invoice_id", "invoice_number", "customer_id", "customer_name", "invoice_date", "due_date", "total",
    "amount_due", "status",
)
_BILL_ROW_FIELDS = (
    "bill_id", "bill_number", "vendor_id", "vendor_name", "bill_date", "due_date", "total", "amount_due", "status",
)


def _rows_response(request, rows, *, fieldnames, filename, extra_json=None):
    """Shared JSON/CSV responder for flat row-list reports (PHASE 8 spec
    §24: export uses the exact same filters/authorization as the displayed
    report — this is the same `rows` list either way, only the rendering
    differs)."""
    if wants_csv(request):
        return rows_to_csv_response(rows=to_json_safe(rows), fieldnames=fieldnames, filename=filename)
    payload = {"rows": to_json_safe(rows)}
    if extra_json:
        payload.update(to_json_safe(extra_json))
    return Response(payload)


# --- Receivables / Sales ----------------------------------------------------


class ARAgeingView(OrganizationScopedMixin, APIView):
    permission_classes = [HasOrgPermission]
    required_permission = Permission.VIEW_INVOICES

    def get(self, request):
        as_of = parse_date(request.query_params.get("as_of_date"), param_name="as_of_date") or datetime.date.today()
        return Response(to_json_safe(get_ar_ageing(organization=request.organization, as_of=as_of)))


class CustomerBalancesView(OrganizationScopedMixin, APIView):
    permission_classes = [HasOrgPermission]
    required_permission = Permission.VIEW_CUSTOMERS

    def get(self, request):
        rows = get_customer_balances(organization=request.organization)
        return _rows_response(
            request, rows, fieldnames=["customer_id", "customer_name", "balance"], filename="customer_balances.csv"
        )


def _statement_period(request):
    """A statement's period: both from_date and to_date, or neither (fiscal year to date)."""
    today = _organization_today(request.organization)
    from_date = parse_date(request.query_params.get("from_date"), param_name="from_date")
    to_date = parse_date(request.query_params.get("to_date"), param_name="to_date")
    if from_date is None or to_date is None:
        if from_date is not None or to_date is not None:
            raise ApplicationError("Give both from_date and to_date, or neither.", code="invalid_period")
        fiscal_start, fiscal_end = _fiscal_year_bounds(request.organization, today)
        from_date, to_date = fiscal_start, min(today, fiscal_end)
    if from_date > to_date:
        raise ApplicationError("from_date must not be after to_date.", code="invalid_period")
    return from_date, to_date


class CustomerStatementView(OrganizationScopedMixin, APIView):
    """Statement of account for one customer (reports/selectors/receivables.py::get_customer_statement).
    It lists invoices, credit notes and payments, so the caller must be able to read all three; a role
    missing one is refused outright rather than shown a statement whose balance has silent gaps."""

    permission_classes = [HasOrgPermission]
    required_permission = Permission.VIEW_INVOICES

    def get(self, request, customer_id):
        from django.http import Http404
        from rest_framework.exceptions import PermissionDenied

        from authz.roles import role_has_permission
        from sales.models.customer import Customer

        role = request.membership.role
        if not all(role_has_permission(role, p) for p in (Permission.VIEW_PAYMENTS, Permission.VIEW_CREDIT_NOTES)):
            raise PermissionDenied()
        customer = Customer.objects.filter(organization=request.organization, id=customer_id).first()
        if customer is None:
            raise Http404
        from_date, to_date = _statement_period(request)
        statement = get_customer_statement(
            organization=request.organization, customer=customer, from_date=from_date, to_date=to_date
        )
        payload = to_json_safe(statement)
        payload["currency"] = request.organization.default_currency_id
        return Response(payload)


class OutstandingInvoicesView(OrganizationScopedMixin, APIView):
    permission_classes = [HasOrgPermission]
    required_permission = Permission.VIEW_INVOICES

    def get(self, request):
        rows = get_outstanding_invoices_report(organization=request.organization)
        return _rows_response(request, rows, fieldnames=list(_INVOICE_ROW_FIELDS), filename="outstanding_invoices.csv")


class OverdueInvoicesView(OrganizationScopedMixin, APIView):
    permission_classes = [HasOrgPermission]
    required_permission = Permission.VIEW_INVOICES

    def get(self, request):
        as_of = parse_date(request.query_params.get("as_of_date"), param_name="as_of_date")
        rows = get_overdue_invoices_report(organization=request.organization, as_of=as_of)
        return _rows_response(request, rows, fieldnames=list(_INVOICE_ROW_FIELDS), filename="overdue_invoices.csv")


class SalesByCustomerView(OrganizationScopedMixin, APIView):
    permission_classes = [HasOrgPermission]
    required_permission = Permission.VIEW_INVOICES

    def get(self, request):
        from_date = parse_date(request.query_params.get("from_date"), param_name="from_date")
        to_date = parse_date(request.query_params.get("to_date"), param_name="to_date")
        rows = get_sales_by_customer(organization=request.organization, from_date=from_date, to_date=to_date)
        return _rows_response(
            request, rows,
            fieldnames=["customer_id", "customer_name", "invoice_count", "taxable_value", "tax_total", "total_sales"],
            filename="sales_by_customer.csv",
            extra_json={"period": {"from_date": from_date, "to_date": to_date}},
        )


class SalesByItemView(OrganizationScopedMixin, APIView):
    permission_classes = [HasOrgPermission]
    required_permission = Permission.VIEW_INVOICES

    def get(self, request):
        from_date = parse_date(request.query_params.get("from_date"), param_name="from_date")
        to_date = parse_date(request.query_params.get("to_date"), param_name="to_date")
        rows = get_sales_by_item(organization=request.organization, from_date=from_date, to_date=to_date)
        return _rows_response(
            request, rows,
            fieldnames=["item_id", "item_name", "item_sku", "quantity", "taxable_value", "tax_total", "total_sales"],
            filename="sales_by_item.csv",
            extra_json={"period": {"from_date": from_date, "to_date": to_date}},
        )


# --- Payables / Purchases ----------------------------------------------------


class APAgeingView(OrganizationScopedMixin, APIView):
    permission_classes = [HasOrgPermission]
    required_permission = Permission.VIEW_BILLS

    def get(self, request):
        as_of = parse_date(request.query_params.get("as_of_date"), param_name="as_of_date") or datetime.date.today()
        return Response(to_json_safe(get_ap_ageing(organization=request.organization, as_of=as_of)))


class VendorStatementView(OrganizationScopedMixin, APIView):
    """Statement of account with one vendor (reports/selectors/payables.py::get_vendor_statement).
    It lists bills, vendor credits and payments, so the caller must be able to read all three; a role
    missing one is refused outright rather than shown a balance with silent gaps."""

    permission_classes = [HasOrgPermission]
    required_permission = Permission.VIEW_BILLS

    def get(self, request, vendor_id):
        from django.http import Http404
        from rest_framework.exceptions import PermissionDenied

        from authz.roles import role_has_permission
        from purchases.models.vendor import Vendor

        role = request.membership.role
        needed = (Permission.VIEW_VENDOR_PAYMENTS, Permission.VIEW_VENDOR_CREDITS)
        if not all(role_has_permission(role, p) for p in needed):
            raise PermissionDenied()
        vendor = Vendor.objects.filter(organization=request.organization, id=vendor_id).first()
        if vendor is None:
            raise Http404
        from_date, to_date = _statement_period(request)
        statement = get_vendor_statement(
            organization=request.organization, vendor=vendor, from_date=from_date, to_date=to_date
        )
        payload = to_json_safe(statement)
        payload["currency"] = request.organization.default_currency_id
        return Response(payload)


class VendorBalancesView(OrganizationScopedMixin, APIView):
    permission_classes = [HasOrgPermission]
    required_permission = Permission.VIEW_VENDORS

    def get(self, request):
        rows = get_vendor_balances(organization=request.organization)
        return _rows_response(
            request, rows, fieldnames=["vendor_id", "vendor_name", "balance"], filename="vendor_balances.csv"
        )


class OutstandingBillsView(OrganizationScopedMixin, APIView):
    permission_classes = [HasOrgPermission]
    required_permission = Permission.VIEW_BILLS

    def get(self, request):
        rows = get_outstanding_bills_report(organization=request.organization)
        return _rows_response(request, rows, fieldnames=list(_BILL_ROW_FIELDS), filename="outstanding_bills.csv")


class OverdueBillsView(OrganizationScopedMixin, APIView):
    permission_classes = [HasOrgPermission]
    required_permission = Permission.VIEW_BILLS

    def get(self, request):
        as_of = parse_date(request.query_params.get("as_of_date"), param_name="as_of_date")
        rows = get_overdue_bills_report(organization=request.organization, as_of=as_of)
        return _rows_response(request, rows, fieldnames=list(_BILL_ROW_FIELDS), filename="overdue_bills.csv")


class PurchasesByVendorView(OrganizationScopedMixin, APIView):
    permission_classes = [HasOrgPermission]
    required_permission = Permission.VIEW_BILLS

    def get(self, request):
        from_date = parse_date(request.query_params.get("from_date"), param_name="from_date")
        to_date = parse_date(request.query_params.get("to_date"), param_name="to_date")
        rows = get_purchases_by_vendor(organization=request.organization, from_date=from_date, to_date=to_date)
        return _rows_response(
            request, rows,
            fieldnames=["vendor_id", "vendor_name", "bill_count", "taxable_value", "tax_total", "total_purchases"],
            filename="purchases_by_vendor.csv",
            extra_json={"period": {"from_date": from_date, "to_date": to_date}},
        )


class PurchasesByItemView(OrganizationScopedMixin, APIView):
    permission_classes = [HasOrgPermission]
    required_permission = Permission.VIEW_BILLS

    def get(self, request):
        from_date = parse_date(request.query_params.get("from_date"), param_name="from_date")
        to_date = parse_date(request.query_params.get("to_date"), param_name="to_date")
        rows = get_purchases_by_item(organization=request.organization, from_date=from_date, to_date=to_date)
        return _rows_response(
            request, rows,
            fieldnames=["item_id", "item_name", "item_sku", "quantity", "taxable_value", "tax_total", "total_purchases"],
            filename="purchases_by_item.csv",
            extra_json={"period": {"from_date": from_date, "to_date": to_date}},
        )


class ExpensesByCategoryView(OrganizationScopedMixin, APIView):
    permission_classes = [HasOrgPermission]
    required_permission = Permission.VIEW_EXPENSES

    def get(self, request):
        from_date = parse_date(request.query_params.get("from_date"), param_name="from_date")
        to_date = parse_date(request.query_params.get("to_date"), param_name="to_date")
        rows = get_expenses_by_category(organization=request.organization, from_date=from_date, to_date=to_date)
        return _rows_response(
            request, rows,
            fieldnames=["account_id", "account_code", "account_name", "expense_count", "tax_total", "total_amount"],
            filename="expenses_by_category.csv",
            extra_json={"period": {"from_date": from_date, "to_date": to_date}},
        )


# --- Inventory ----------------------------------------------------------


# A malformed id ("?item=notauuid") makes a UUID primary-key lookup raise
# Django's ValidationError, not ValueError — uncaught, it surfaced as a 500.
# Every id lookup below treats it the same as a missing record.
def _resolve_warehouse(request):
    warehouse_id = request.query_params.get("warehouse")
    if not warehouse_id:
        return None
    from inventory.models.warehouse import Warehouse

    try:
        return Warehouse.objects.get(pk=warehouse_id)
    except (Warehouse.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise ApplicationError("Warehouse not found.", code="warehouse_not_found", status_code=404)


def _resolve_item(request):
    item_id = request.query_params.get("item")
    if not item_id:
        return None
    from items.models.item import Item

    try:
        return Item.objects.get(pk=item_id)
    except (Item.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise ApplicationError("Item not found.", code="item_not_found", status_code=404)


class StockSummaryView(OrganizationScopedMixin, APIView):
    permission_classes = [HasOrgPermission]
    required_permission = Permission.VIEW_INVENTORY

    def get(self, request):
        warehouse = _resolve_warehouse(request)
        item = _resolve_item(request)
        as_of = parse_date(request.query_params.get("as_of_date"), param_name="as_of_date")
        rows = get_stock_summary(organization=request.organization, warehouse=warehouse, item=item, as_of=as_of)
        return _rows_response(
            request, rows,
            fieldnames=[
                "item_id", "item_name", "item_sku", "warehouse_id", "warehouse_name",
                "quantity_on_hand", "average_cost", "inventory_value",
            ],
            filename="stock_summary.csv",
            extra_json={"as_of": as_of},
        )


class InventoryValuationView(OrganizationScopedMixin, APIView):
    permission_classes = [HasOrgPermission]
    required_permission = Permission.VIEW_INVENTORY

    def get(self, request):
        warehouse = _resolve_warehouse(request)
        as_of = parse_date(request.query_params.get("as_of_date"), param_name="as_of_date")
        result = get_inventory_valuation(organization=request.organization, warehouse=warehouse, as_of=as_of)
        return Response(to_json_safe(result))


class InventoryMovementView(OrganizationScopedMixin, generics.ListAPIView):
    permission_classes = [HasOrgPermission]
    required_permission = Permission.VIEW_INVENTORY
    pagination_class = DefaultPagination

    def get_serializer_class(self):
        from inventory.api.serializers import StockMovementSerializer

        return StockMovementSerializer

    def get_queryset(self):
        params = self.request.query_params
        return get_inventory_movement_queryset(
            organization=self.request.organization,
            item=_resolve_item(self.request),
            warehouse=_resolve_warehouse(self.request),
            from_date=parse_date(params.get("from_date"), param_name="from_date"),
            to_date=parse_date(params.get("to_date"), param_name="to_date"),
        )


class StockAdjustmentReportView(OrganizationScopedMixin, generics.ListAPIView):
    permission_classes = [HasOrgPermission]
    required_permission = Permission.VIEW_INVENTORY
    pagination_class = DefaultPagination

    def get_serializer_class(self):
        from inventory.api.serializers import StockAdjustmentSerializer

        return StockAdjustmentSerializer

    def get_queryset(self):
        params = self.request.query_params
        return get_stock_adjustment_queryset(
            organization=self.request.organization,
            from_date=parse_date(params.get("from_date"), param_name="from_date"),
            to_date=parse_date(params.get("to_date"), param_name="to_date"),
            status=params.get("status"),
            warehouse=_resolve_warehouse(self.request),
        )


class LowStockReportView(OrganizationScopedMixin, APIView):
    permission_classes = [HasOrgPermission]
    required_permission = Permission.VIEW_INVENTORY

    def get(self, request):
        warehouse = _resolve_warehouse(request)
        rows = get_low_stock_report(organization=request.organization, warehouse=warehouse)
        return _rows_response(
            request, rows,
            fieldnames=["item_id", "item_name", "item_sku", "on_hand", "reorder_level"],
            filename="low_stock.csv",
        )


# --- GST / Tax ------------------------------------------------------------


def _tax_period(request):
    date_from = parse_date(request.query_params.get("from_date"), param_name="from_date")
    date_to = parse_date(request.query_params.get("to_date"), param_name="to_date")
    if date_from is None or date_to is None:
        raise ApplicationError("from_date and to_date are both required.", code="date_range_required")
    return date_from, date_to


class OutputTaxRegisterView(OrganizationScopedMixin, APIView):
    permission_classes = [HasOrgPermission]
    required_permission = Permission.VIEW_RETURNS

    def get(self, request):
        date_from, date_to = _tax_period(request)
        rows = get_output_tax_register(organization=request.organization, date_from=date_from, date_to=date_to)
        return Response(to_json_safe({"period": {"from_date": date_from, "to_date": date_to}, "rows": rows}))


class InputTaxRegisterView(OrganizationScopedMixin, APIView):
    permission_classes = [HasOrgPermission]
    required_permission = Permission.VIEW_RETURNS

    def get(self, request):
        date_from, date_to = _tax_period(request)
        rows = get_input_tax_register(organization=request.organization, date_from=date_from, date_to=date_to)
        return Response(to_json_safe({"period": {"from_date": date_from, "to_date": date_to}, "rows": rows}))


class GSTR1SummaryView(OrganizationScopedMixin, APIView):
    permission_classes = [HasOrgPermission]
    required_permission = Permission.VIEW_RETURNS

    def get(self, request):
        date_from, date_to = _tax_period(request)
        result = get_gstr1_summary(organization=request.organization, date_from=date_from, date_to=date_to)
        return Response(to_json_safe(result))


class GSTR3BSummaryView(OrganizationScopedMixin, APIView):
    permission_classes = [HasOrgPermission]
    required_permission = Permission.VIEW_RETURNS

    def get(self, request):
        date_from, date_to = _tax_period(request)
        result = get_gstr3b_summary(organization=request.organization, date_from=date_from, date_to=date_to)
        return Response(to_json_safe(result))


class GSTSummaryView(OrganizationScopedMixin, APIView):
    permission_classes = [HasOrgPermission]
    required_permission = Permission.VIEW_RETURNS

    def get(self, request):
        date_from, date_to = _tax_period(request)
        result = get_gst_summary(organization=request.organization, date_from=date_from, date_to=date_to)
        return Response(to_json_safe(result))


# --- Projects ---------------------------------------------------------------


class ProjectProfitabilityReportView(OrganizationScopedMixin, APIView):
    """Gated on VIEW_ALL_TIMESHEETS, not VIEW_PROJECTS — margin exposes
    labour cost (cost_rate), the same boundary projects/CLAUDE.md draws for
    the single-project profitability view (api/views.py there)."""

    permission_classes = [HasOrgPermission]
    required_permission = Permission.VIEW_ALL_TIMESHEETS

    def get(self, request):
        status_filter = request.query_params.get("status")
        rows = get_project_profitability_report(organization=request.organization, status=status_filter)
        return _rows_response(
            request, rows,
            fieldnames=[
                "project_id", "project_code", "name", "status", "billing_method", "revenue", "unbilled_value",
                "labour_cost", "expense_cost", "total_cost", "margin", "margin_percent", "total_hours",
                "billable_hours", "non_billable_hours",
            ],
            filename="project_profitability.csv",
        )


# --- Dashboards ---------------------------------------------------------------------------------------

#: The longest period a dashboard accepts: its chart has one bar per month.
DASHBOARD_MAX_DAYS = 366 * 3


def _organization_today(organization) -> datetime.date:
    """Today where the organization is, not on the server: "this month" must not move at UTC midnight."""
    import zoneinfo

    from django.utils import timezone

    try:
        zone = zoneinfo.ZoneInfo(organization.timezone or "UTC")
    except (zoneinfo.ZoneInfoNotFoundError, ValueError):
        zone = datetime.timezone.utc
    return timezone.now().astimezone(zone).date()


def _fiscal_year_bounds(organization, today: datetime.date) -> tuple[datetime.date, datetime.date]:
    """The organization's fiscal year containing ``today``: its FiscalYear row when there is one, else the
    year implied by ``fiscal_year_start_month`` (the same rule onboarding uses to create it)."""
    from accounting.services.fiscal import current_fiscal_year

    fiscal_year = current_fiscal_year(organization=organization, today=today)
    if fiscal_year is not None:
        return fiscal_year.start_date, fiscal_year.end_date
    month = organization.fiscal_year_start_month or 1
    start_year = today.year if today.month >= month else today.year - 1
    start = datetime.date(start_year, month, 1)
    end = datetime.date(start_year + 1, month, 1) - datetime.timedelta(days=1)
    return start, end


def _dashboard_params(request) -> dict:
    organization = request.organization
    today = _organization_today(organization)
    from_date = parse_date(request.query_params.get("from_date"), param_name="from_date")
    to_date = parse_date(request.query_params.get("to_date"), param_name="to_date")
    as_of = parse_date(request.query_params.get("as_of_date"), param_name="as_of_date")
    if from_date is None or to_date is None:
        if from_date is not None or to_date is not None:
            raise ApplicationError("Give both from_date and to_date, or neither.", code="invalid_period")
        from_date, to_date = _fiscal_year_bounds(organization, today)
    if from_date > to_date:
        raise ApplicationError("from_date must not be after to_date.", code="invalid_period")
    if (to_date - from_date).days > DASHBOARD_MAX_DAYS:
        raise ApplicationError("A dashboard period may span at most three years.", code="invalid_period")
    role = request.membership.role

    def allowed(permission: str) -> bool:
        from authz.roles import role_has_permission

        return role_has_permission(role, permission)

    return {
        "organization": organization,
        "from_date": from_date,
        "to_date": to_date,
        # Balances are "as of today" unless asked; a period that ended earlier is shown as of its end.
        "as_of": as_of or min(today, to_date),
        "allowed": allowed,
    }


def _dashboard_response(request, result: dict) -> Response:
    payload = to_json_safe(result)
    payload["currency"] = request.organization.default_currency_id
    return Response(payload)


class BusinessSummaryDashboardView(OrganizationScopedMixin, APIView):
    """Home: KPIs, Sales vs Expenses, receivables/payables, setup, stock, activity, GST
    (reports/selectors/dashboard.py). Every figure is the figure of the report its card opens."""

    permission_classes = [HasOrgPermission]
    required_permission = Permission.VIEW_REPORTS

    def get(self, request):
        from reports.selectors.dashboard import get_business_summary

        return _dashboard_response(request, get_business_summary(**_dashboard_params(request)))


class SalesDashboardView(OrganizationScopedMixin, APIView):
    permission_classes = [HasOrgPermission]
    required_permission = Permission.VIEW_INVOICES

    def get(self, request):
        from reports.selectors.dashboard import get_sales_overview

        return _dashboard_response(request, get_sales_overview(**_dashboard_params(request)))


class PurchasesDashboardView(OrganizationScopedMixin, APIView):
    permission_classes = [HasOrgPermission]
    required_permission = Permission.VIEW_BILLS

    def get(self, request):
        from reports.selectors.dashboard import get_purchases_overview

        return _dashboard_response(request, get_purchases_overview(**_dashboard_params(request)))
