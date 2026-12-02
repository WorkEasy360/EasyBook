import type { Metadata } from "next";
import Link from "next/link";
import { appHref } from "@/lib/routes";
import { Money } from "@/components/ui/money";
import { ErrorState, ForbiddenState } from "@/components/ui/states";
import { Icons } from "@/components/ui/icons";
import { LinkButton } from "@/components/ui/link-button";
import { RECURRING_FREQUENCY_LABELS } from "@/components/ui/status-badge";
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
  Donut,
  KpiCard,
  PAYMENT_STATE_LABEL,
  Panel,
  PanelMessage,
  PaymentStateBadge,
} from "@/features/dashboard/widgets";
import type { InvoiceRow, PaymentState, SalesOverview } from "@/features/dashboard/types";

export const metadata: Metadata = { title: "Sales" };

/**
 * Sales dashboard (upgrade brief, section 08). One request:
 * GET reports/dashboard/sales/. "Total Invoiced" and the chart's bars are the
 * Sales-by-Customer report's figure: issued invoices dated in the period,
 * tax-inclusive and before credit notes — NOT the P&L's sales (Home), which is
 * posted income net of tax and credits. "Amount Received" is customer payments
 * dated in the period; Outstanding and Overdue are balances as of today and
 * equal the receivables reports they link to.
 */
export default async function SalesDashboardPage({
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
  const subtitle = "Track your sales, invoices and customer payments.";

  if (!roleHasPermission(session.role, PERMISSIONS.VIEW_INVOICES)) {
    return (
      <div className="flex flex-col gap-5 p-4 sm:p-6">
        <DashboardTitle title="Sales Dashboard" subtitle={subtitle} />
        <ForbiddenState resource="sales" />
      </div>
    );
  }

  const result = await tryServer(() =>
    serverApi.get<SalesOverview>("reports/dashboard/sales", {
      query: { from_date: period.from_date, to_date: period.to_date },
    }),
  );
  const canCreate = roleHasPermission(session.role, PERMISSIONS.CREATE_INVOICE);

  return (
    <div className="flex flex-col gap-5 p-4 sm:p-6">
      <DashboardTitle
        title="Sales Dashboard"
        subtitle={subtitle}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <PeriodPicker period={period} />
            {canCreate ? (
              <LinkButton href="/sales/invoices/new" variant="primary">
                <Icons.plus className="size-4" />
                New Invoice
              </LinkButton>
            ) : null}
          </div>
        }
      />
      {result.ok ? (
        <SalesDashboard data={result.data} />
      ) : (
        <ErrorState
          title="The sales dashboard could not be loaded"
          message={result.error.message}
          reference={referenceOf(result.error)}
        />
      )}
    </div>
  );
}

const STATE_COLOR: Record<PaymentState, string> = {
  paid: "var(--color-chart-sales)",
  part_paid: "var(--color-chart-collection)",
  unpaid: "var(--color-chart-warning)",
  overdue: "var(--color-danger-600)",
};

function SalesDashboard({ data }: { data: SalesOverview }) {
  const { kpis, period, as_of_date: asOf } = data;
  const range = { from_date: period.from_date, to_date: period.to_date };
  const spansYears = data.monthly.length > 12;
  const series: TrendSeries[] = [
    { key: "sales", label: "Invoiced", color: "var(--color-chart-sales)", kind: "bar" },
    { key: "collections", label: "Collections", color: "var(--color-chart-collection)", kind: "line" },
  ];
  const states: PaymentState[] = ["paid", "part_paid", "unpaid", "overdue"];

  return (
    <>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5">
        <KpiCard
          label="Total Invoiced"
          icon={Icons.chartBars}
          tone="green"
          kind="period"
          href={reportHref("/reports/sales/by-customer", range)}
          value={<Money value={kpis.total_sales.amount} />}
          footer={<ChangeLine change={kpis.total_sales} />}
        />
        <KpiCard
          label="Invoices Issued"
          icon={Icons.fileText}
          tone="blue"
          kind="period"
          href="/sales/invoices"
          value={<span className="tabular">{kpis.invoices.count}</span>}
          footer={
            <span className="text-xs text-ink-600 tabular">
              {kpis.invoices.paid_count} paid · {kpis.invoices.pending_count} pending
            </span>
          }
        />
        <KpiCard
          label="Amount Received"
          icon={Icons.wallet}
          tone="emerald"
          kind="period"
          href="/sales/payments"
          value={<Money value={kpis.amount_received.amount} />}
          footer={<ChangeLine change={kpis.amount_received} />}
        />
        <KpiCard
          label="Outstanding"
          icon={Icons.hourglass}
          tone="amber"
          kind="balance"
          href="/reports/receivables/outstanding-invoices"
          value={<Money value={kpis.outstanding.amount} />}
          footer={<CountLine count={kpis.outstanding.count} asOf={asOf} />}
        />
        <KpiCard
          label="Overdue"
          icon={Icons.alert}
          tone="red"
          kind="balance"
          href={reportHref("/reports/receivables/overdue-invoices", { as_of_date: asOf })}
          value={<Money value={kpis.overdue.amount} />}
          footer={<CountLine count={kpis.overdue.count} asOf={asOf} />}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1.5fr_1fr]">
        <Panel title="Sales Trend" icon={Icons.chartBars}>
          <div className="-mt-1 mb-2 flex justify-end">
            <ChartLegend series={series} />
          </div>
          <TrendChart
            series={series}
            ariaLabel={`Invoiced and collected by month, ${formatDate(period.from_date)} to ${formatDate(period.to_date)}`}
            points={data.monthly.map((month) => ({
              label: monthLabel(month.month, spansYears),
              title: monthLabel(month.month, true),
              values: { sales: month.sales, collections: month.collections },
              href: reportHref("/reports/sales/by-customer", monthBounds(month.month)),
            }))}
          />
        </Panel>
        <Panel title="Invoice Status" icon={Icons.fileText}>
          {data.invoice_status.total === 0 ? (
            <PanelMessage>No issued invoices dated in this period.</PanelMessage>
          ) : (
            <Donut
              ariaLabel="Issued invoices in the period by payment state"
              centre={<span className="tabular">{data.invoice_status.total}</span>}
              centreLabel="Invoices"
              segments={states.map((state) => ({
                key: state,
                label: PAYMENT_STATE_LABEL[state],
                detail: String(data.invoice_status.states[state].count),
                amount: data.invoice_status.states[state].amount,
                color: STATE_COLOR[state],
              }))}
            />
          )}
          <p className="mt-3 text-xs text-ink-500 tabular">
            Issued in the period, by what is still due today. Excludes {data.invoice_status.draft_count} draft and{" "}
            {data.invoice_status.void_count} void.
          </p>
        </Panel>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1.5fr_1fr]">
        <Panel title="Recent Invoices" action={{ label: "View All", href: "/sales/invoices" }}>
          <InvoiceTable rows={data.recent_invoices} empty="No invoices yet." />
        </Panel>
        <Panel
          title="Top Customers"
          icon={Icons.users}
          action={{ label: "View Report", href: reportHref("/reports/sales/by-customer", range) }}
        >
          {data.top_customers.length === 0 ? (
            <PanelMessage>No sales to customers in this period.</PanelMessage>
          ) : (
            <ol className="flex flex-col divide-y divide-ink-100">
              {data.top_customers.map((customer, index) => (
                <li key={customer.customer_id}>
                  <Link
                    href={appHref(`/sales/customers/${customer.customer_id}`)}
                    className="flex items-center gap-3 rounded-md py-2 hover:bg-ink-50"
                  >
                    <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-brand-50 text-xs font-bold text-brand-700 tabular">
                      {index + 1}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-ink-900">{customer.customer_name}</span>
                      <span className="block text-xs text-ink-500 tabular">
                        {customer.invoice_count} {customer.invoice_count === 1 ? "invoice" : "invoices"} · due{" "}
                        <Money value={customer.outstanding} />
                      </span>
                    </span>
                    <span className="text-sm font-semibold text-ink-900">
                      <Money value={customer.total_sales} />
                    </span>
                  </Link>
                </li>
              ))}
            </ol>
          )}
        </Panel>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1.5fr_1fr]">
        <Panel
          title="Overdue Invoices"
          icon={Icons.alert}
          action={{ label: "View Report", href: reportHref("/reports/receivables/overdue-invoices", { as_of_date: asOf }) }}
        >
          <InvoiceTable rows={data.overdue_invoices} empty="Nothing is overdue." />
        </Panel>
        {data.recurring_invoices ? (
          <Panel
            title="Recurring Invoices"
            icon={Icons.repeat}
            action={{ label: "View All", href: "/sales/recurring-invoices" }}
          >
            {data.recurring_invoices.length === 0 ? (
              <PanelMessage>No active recurring invoice profiles.</PanelMessage>
            ) : (
              <ul className="flex flex-col divide-y divide-ink-100">
                {data.recurring_invoices.map((profile) => (
                  <li key={profile.id}>
                    <Link
                      href={appHref(`/sales/recurring-invoices/${profile.id}`)}
                      className="flex items-center justify-between gap-3 rounded-md py-2 hover:bg-ink-50"
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-semibold text-ink-900">{profile.customer_name}</span>
                        <span className="block text-xs text-ink-500">
                          {RECURRING_FREQUENCY_LABELS[profile.frequency] ?? profile.frequency}
                        </span>
                      </span>
                      <span className="text-right text-xs text-ink-600">
                        Next run
                        <span className="block text-sm font-medium text-ink-900 tabular">
                          {formatDate(profile.next_run_at)}
                        </span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        ) : null}
      </div>
    </>
  );
}

function CountLine({ count, asOf }: { count: number; asOf: string }) {
  return (
    <span className="text-xs text-ink-600 tabular">
      {count} {count === 1 ? "invoice" : "invoices"} · as of {formatDate(asOf)}
    </span>
  );
}

function InvoiceTable({ rows, empty }: { rows: InvoiceRow[]; empty: string }) {
  if (rows.length === 0) return <PanelMessage>{empty}</PanelMessage>;
  return (
    <div className="-mx-2 overflow-x-auto">
      <table className="w-full min-w-[34rem] text-sm">
        <thead>
          <tr className="bg-ink-50 text-left text-ink-700">
            <th scope="col" className="rounded-l-md px-2 py-1.5 font-semibold">Invoice</th>
            <th scope="col" className="px-2 py-1.5 font-semibold">Customer</th>
            <th scope="col" className="px-2 py-1.5 font-semibold">Due</th>
            <th scope="col" className="px-2 py-1.5 text-right font-semibold">Amount</th>
            <th scope="col" className="px-2 py-1.5 text-right font-semibold">Balance</th>
            <th scope="col" className="rounded-r-md px-2 py-1.5 text-center font-semibold">Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className="border-b border-ink-100 last:border-0">
              <td className="px-2 py-2">
                <Link href={appHref(`/sales/invoices/${row.id}`)} className="font-semibold text-brand-700 hover:underline">
                  {row.invoice_number || "Draft"}
                </Link>
              </td>
              <td className="max-w-48 truncate px-2 py-2 text-ink-800">{row.customer_name}</td>
              <td className="px-2 py-2 text-ink-600 tabular">{formatDate(row.due_date)}</td>
              <td className="px-2 py-2 text-right text-ink-900">
                <Money value={row.total} />
              </td>
              <td className="px-2 py-2 text-right font-medium text-ink-900">
                <Money value={row.balance} />
              </td>
              <td className="px-2 py-2 text-center">
                <PaymentStateBadge state={row.payment_state} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
