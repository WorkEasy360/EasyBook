import type { Metadata } from "next";
import Link from "next/link";
import { appHref } from "@/lib/routes";
import { Money } from "@/components/ui/money";
import { ErrorState, ForbiddenState } from "@/components/ui/states";
import { Icons } from "@/components/ui/icons";
import { LinkButton } from "@/components/ui/link-button";
import { serverApi, tryServer } from "@/lib/api/server";
import { referenceOf } from "@/lib/api/errors";
import { requireSession } from "@/lib/auth/context";
import { PERMISSIONS, roleHasPermission } from "@/lib/authz/permissions";
import { formatDate, todayInZone } from "@/lib/datetime";
import { monthBounds, monthLabel, resolveDashboardPeriod } from "@/features/dashboard/period";
import { PeriodPicker } from "@/features/dashboard/period-picker";
import { ChartLegend, TrendChart, type TrendSeries } from "@/features/dashboard/trend-chart";
import { reportHref } from "@/features/dashboard/links";
import {
  ChangeLine,
  DashboardTitle,
  KpiCard,
  Panel,
  PanelMessage,
  PaymentStateBadge,
} from "@/features/dashboard/widgets";
import type { PurchasesOverview } from "@/features/dashboard/types";

export const metadata: Metadata = { title: "Purchases & Expenses" };

/**
 * Purchases & Expenses overview. One request: GET reports/dashboard/purchases/.
 * Expense and vendor-payment figures are null when the role cannot see them,
 * and their cards are then left out rather than shown as zero.
 */
export default async function PurchasesDashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ period?: string; from?: string; to?: string }>;
}) {
  const session = await requireSession();
  const params = await searchParams;
  const period = resolveDashboardPeriod(
    params,
    todayInZone(session.timeZone),
    session.organization.fiscal_year_start_month,
  );
  const subtitle = "Track your bills, expenses and vendor payments.";

  if (!roleHasPermission(session.role, PERMISSIONS.VIEW_BILLS)) {
    return (
      <div className="flex flex-col gap-5 p-4 sm:p-6">
        <DashboardTitle title="Purchases & Expenses" subtitle={subtitle} />
        <ForbiddenState resource="purchases" />
      </div>
    );
  }

  const result = await tryServer(() =>
    serverApi.get<PurchasesOverview>("reports/dashboard/purchases", {
      query: { from_date: period.from_date, to_date: period.to_date },
    }),
  );
  const canBill = roleHasPermission(session.role, PERMISSIONS.CREATE_BILL);
  const canExpense = roleHasPermission(session.role, PERMISSIONS.MANAGE_EXPENSES);

  return (
    <div className="flex flex-col gap-5 p-4 sm:p-6">
      <DashboardTitle
        title="Purchases & Expenses"
        subtitle={subtitle}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <PeriodPicker period={period} />
            {canExpense ? (
              <LinkButton href="/purchases/expenses/new" variant="secondary">
                <Icons.plus className="size-4" />
                New Expense
              </LinkButton>
            ) : null}
            {canBill ? (
              <LinkButton href="/purchases/bills/new" variant="primary">
                <Icons.plus className="size-4" />
                New Bill
              </LinkButton>
            ) : null}
          </div>
        }
      />
      {result.ok ? (
        <PurchasesDashboard data={result.data} />
      ) : (
        <ErrorState
          title="The purchases dashboard could not be loaded"
          message={result.error.message}
          reference={referenceOf(result.error)}
        />
      )}
    </div>
  );
}

function PurchasesDashboard({ data }: { data: PurchasesOverview }) {
  const { kpis, period, as_of_date: asOf } = data;
  const range = { from_date: period.from_date, to_date: period.to_date };
  const spansYears = data.monthly.length > 12;
  const showExpenses = kpis.total_expenses !== null;
  const series: TrendSeries[] = [
    { key: "purchases", label: "Bills", color: "var(--color-chart-collection)", kind: "bar" },
    ...(showExpenses
      ? [{ key: "expenses", label: "Expenses", color: "var(--color-chart-expense)", kind: "bar" } as const]
      : []),
  ];

  return (
    <>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5">
        <KpiCard
          label="Bills"
          icon={Icons.fileText}
          tone="blue"
          kind="period"
          href={reportHref("/reports/purchases/by-vendor", range)}
          value={<Money value={kpis.total_purchases.amount} />}
          footer={<ChangeLine change={kpis.total_purchases} />}
        />
        {kpis.total_expenses ? (
          <KpiCard
            label="Expenses"
            icon={Icons.receipt}
            tone="rose"
            kind="period"
            href={reportHref("/reports/expenses/by-category", range)}
            value={<Money value={kpis.total_expenses.amount} />}
            footer={<ChangeLine change={kpis.total_expenses} />}
          />
        ) : null}
        {kpis.payments_made ? (
          <KpiCard
            label="Payments Made"
            icon={Icons.wallet}
            tone="emerald"
            kind="period"
            href="/purchases/payments"
            value={<Money value={kpis.payments_made.amount} />}
            footer={<ChangeLine change={kpis.payments_made} />}
          />
        ) : null}
        <KpiCard
          label="Bills to Pay"
          icon={Icons.hourglass}
          tone="amber"
          kind="balance"
          href="/reports/payables/outstanding-bills"
          value={<Money value={kpis.outstanding_bills.amount} />}
          footer={<CountLine count={kpis.outstanding_bills.count} asOf={asOf} />}
        />
        <KpiCard
          label="Overdue Bills"
          icon={Icons.alert}
          tone="red"
          kind="balance"
          href={reportHref("/reports/payables/overdue-bills", { as_of_date: asOf })}
          value={<Money value={kpis.overdue_bills.amount} />}
          footer={<CountLine count={kpis.overdue_bills.count} asOf={asOf} />}
        />
      </div>

      {/* The chart keeps the same width with or without the expenses panel: stretched full-width its fixed aspect makes it ~2x tall. */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1.5fr_1fr]">
        <Panel title={showExpenses ? "Bills vs Expenses" : "Bills by Month"} icon={Icons.chartBars}>
          <div className="-mt-1 mb-2 flex justify-end">
            <ChartLegend series={series} />
          </div>
          <TrendChart
            series={series}
            ariaLabel={`Bills${showExpenses ? " and expenses" : ""} by month, ${formatDate(period.from_date)} to ${formatDate(period.to_date)}`}
            points={data.monthly.map((month) => ({
              label: monthLabel(month.month, spansYears),
              title: monthLabel(month.month, true),
              values: { purchases: month.purchases, expenses: month.expenses },
              href: reportHref("/reports/purchases/by-vendor", monthBounds(month.month)),
            }))}
          />
        </Panel>
        {data.recent_expenses ? (
          <Panel title="Recent Expenses" icon={Icons.receipt} action={{ label: "View All", href: "/purchases/expenses" }}>
            {data.recent_expenses.length === 0 ? (
              <PanelMessage>No expenses yet.</PanelMessage>
            ) : (
              <ul className="flex flex-col divide-y divide-ink-100">
                {data.recent_expenses.map((expense) => (
                  <li key={expense.id}>
                    <Link
                      href={appHref(`/purchases/expenses/${expense.id}`)}
                      className="flex items-center justify-between gap-3 rounded-md py-2 hover:bg-ink-50"
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-semibold text-ink-900">
                          {expense.category}
                        </span>
                        <span className="block truncate text-xs text-ink-500">
                          {[expense.expense_number, expense.vendor_name || expense.description, formatDate(expense.expense_date)]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      </span>
                      <span className="text-sm font-semibold text-ink-900">
                        <Money value={expense.total} />
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        ) : null}
      </div>

      <Panel title="Recent Bills" action={{ label: "View All", href: "/purchases/bills" }}>
        {data.recent_bills.length === 0 ? (
          <PanelMessage>No bills yet.</PanelMessage>
        ) : (
          <div className="-mx-2 overflow-x-auto">
            <table className="w-full min-w-[34rem] text-sm">
              <thead>
                <tr className="bg-ink-50 text-left text-ink-700">
                  <th scope="col" className="rounded-l-md px-2 py-1.5 font-semibold">Bill</th>
                  <th scope="col" className="px-2 py-1.5 font-semibold">Vendor</th>
                  <th scope="col" className="px-2 py-1.5 font-semibold">Due</th>
                  <th scope="col" className="px-2 py-1.5 text-right font-semibold">Amount</th>
                  <th scope="col" className="px-2 py-1.5 text-right font-semibold">Balance</th>
                  <th scope="col" className="rounded-r-md px-2 py-1.5 text-center font-semibold">Status</th>
                </tr>
              </thead>
              <tbody>
                {data.recent_bills.map((bill) => (
                  <tr key={bill.id} className="border-b border-ink-100 last:border-0">
                    <td className="px-2 py-2">
                      <Link
                        href={appHref(`/purchases/bills/${bill.id}`)}
                        className="font-semibold text-brand-700 hover:underline"
                      >
                        {bill.bill_number || bill.vendor_bill_number || "Draft"}
                      </Link>
                    </td>
                    <td className="max-w-48 truncate px-2 py-2 text-ink-800">{bill.vendor_name}</td>
                    <td className="px-2 py-2 text-ink-600 tabular">{formatDate(bill.due_date)}</td>
                    <td className="px-2 py-2 text-right text-ink-900">
                      <Money value={bill.total} />
                    </td>
                    <td className="px-2 py-2 text-right font-medium text-ink-900">
                      <Money value={bill.balance} />
                    </td>
                    <td className="px-2 py-2 text-center">
                      <PaymentStateBadge state={bill.payment_state} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </>
  );
}

function CountLine({ count, asOf }: { count: number; asOf: string }) {
  return (
    <span className="text-xs text-ink-600 tabular">
      {count} {count === 1 ? "bill" : "bills"} · as of {formatDate(asOf)}
    </span>
  );
}
