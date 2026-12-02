import type { Metadata } from "next";
import Link from "next/link";
import { appHref } from "@/lib/routes";
import { cn } from "@/lib/cn";
import { Money, Quantity } from "@/components/ui/money";
import { ErrorState, ForbiddenState } from "@/components/ui/states";
import { Icons } from "@/components/ui/icons";
import { serverApi, tryServer } from "@/lib/api/server";
import { referenceOf } from "@/lib/api/errors";
import { requireSession } from "@/lib/auth/context";
import { PERMISSIONS, roleHasPermission, type Permission } from "@/lib/authz/permissions";
import { formatDate, todayInZone } from "@/lib/datetime";
import { greeting, hourInZone, monthBounds, monthLabel, resolveDashboardPeriod } from "@/features/dashboard/period";
import { PeriodPicker } from "@/features/dashboard/period-picker";
import { reportHref } from "@/features/dashboard/links";
import { ChartLegend, TrendChart, type TrendSeries } from "@/features/dashboard/trend-chart";
import {
  ChangeLine,
  DashboardTitle,
  Donut,
  KpiCard,
  Panel,
  PanelMessage,
  QuickAction,
} from "@/features/dashboard/widgets";
import type { BusinessSummary, ChecklistStep, RecentTransaction } from "@/features/dashboard/types";

export const metadata: Metadata = { title: "Home" };

/**
 * Home — the business summary (WorkEasy360 Books upgrade, section 07).
 *
 * One request: GET reports/dashboard/summary/, whose every figure is the
 * figure of the report its card opens (backend/reports/selectors/dashboard.py,
 * reconciliation asserted in reports/tests/test_dashboard.py). Nothing is
 * added up here. Period totals (Sales, Expenses, Net Profit, the chart) follow
 * the date filter; Receivables, Payables and Cash & Bank are balances as of
 * today, and say so.
 */
export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ period?: string; from?: string; to?: string }>;
}) {
  const session = await requireSession();
  const params = await searchParams;
  const today = todayInZone(session.timeZone);
  const period = resolveDashboardPeriod(params, today, session.organization.fiscal_year_start_month);
  const firstName = session.user.first_name.trim() || session.user.email.split("@")[0];
  const title = `${greeting(hourInZone(session.timeZone))}, ${firstName}!`;
  const subtitle = "Here’s your business and accounting overview.";

  if (!roleHasPermission(session.role, PERMISSIONS.VIEW_REPORTS)) {
    return (
      <div className="flex flex-col gap-5 p-4 sm:p-6">
        <DashboardTitle title={title} subtitle={subtitle} />
        <ForbiddenState resource="the business summary" />
      </div>
    );
  }

  const result = await tryServer(() =>
    serverApi.get<BusinessSummary>("reports/dashboard/summary", {
      query: { from_date: period.from_date, to_date: period.to_date },
    }),
  );

  return (
    <div className="flex flex-col gap-5 p-4 sm:p-6">
      <DashboardTitle title={title} subtitle={subtitle} actions={<PeriodPicker period={period} />} />
      {result.ok ? (
        <HomeDashboard data={result.data} can={(permission) => roleHasPermission(session.role, permission)} />
      ) : (
        <ErrorState title="The business summary could not be loaded" message={result.error.message} reference={referenceOf(result.error)} />
      )}
    </div>
  );
}

function HomeDashboard({ data, can }: { data: BusinessSummary; can: (permission: Permission) => boolean }) {
  const { kpis, period, as_of_date: asOf } = data;
  const range = { from_date: period.from_date, to_date: period.to_date };
  const pnlHref = reportHref("/reports/profit-loss", range);
  const spansYears = data.monthly.length > 12;

  const series: TrendSeries[] = [
    { key: "sales", label: "Sales", color: "var(--color-chart-sales)", kind: "bar" },
    { key: "expenses", label: "Expenses", color: "var(--color-chart-expense)", kind: "bar" },
  ];

  return (
    <>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 min-[1800px]:grid-cols-6">
        <KpiCard
          label="Sales"
          icon={Icons.chartBars}
          tone="green"
          kind="period"
          href={pnlHref}
          value={<Money value={kpis.sales.amount} />}
          footer={<ChangeLine change={kpis.sales} />}
        />
        <KpiCard
          label="Expenses"
          icon={Icons.cart}
          tone="rose"
          kind="period"
          href={pnlHref}
          value={<Money value={kpis.expenses.amount} />}
          footer={<ChangeLine change={kpis.expenses} />}
        />
        <KpiCard
          label="Net Profit"
          icon={Icons.coins}
          tone="emerald"
          kind="period"
          href={pnlHref}
          value={<Money value={kpis.net_profit.amount} />}
          footer={<ChangeLine change={kpis.net_profit} />}
        />
        <KpiCard
          label="Receivables"
          icon={Icons.users}
          tone="blue"
          kind="balance"
          href={reportHref("/reports/receivables/ageing", { as_of_date: asOf })}
          value={<Money value={kpis.receivables.amount} />}
          footer={<CountLine count={kpis.receivables.count} one="invoice" many="invoices" />}
        />
        <KpiCard
          label="Payables"
          icon={Icons.handCoin}
          tone="amber"
          kind="balance"
          href={reportHref("/reports/payables/ageing", { as_of_date: asOf })}
          value={<Money value={kpis.payables.amount} />}
          footer={<CountLine count={kpis.payables.count} one="bill" many="bills" />}
        />
        <KpiCard
          label="Cash & Bank"
          icon={Icons.bank}
          tone="violet"
          kind="balance"
          href="/banking/accounts"
          value={kpis.cash_and_bank.configured ? <Money value={kpis.cash_and_bank.amount} /> : "—"}
          footer={
            <span className="text-xs text-ink-600">
              {kpis.cash_and_bank.configured ? `As of ${formatDate(asOf)}` : "Add a bank account"}
            </span>
          }
        />
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1.35fr_1fr_1fr]">
        <Panel title="Sales vs Expenses" icon={Icons.chartBars}>
          <div className="-mt-1 mb-2 flex justify-end">
            <ChartLegend series={series} />
          </div>
          <TrendChart
            series={series}
            ariaLabel={`Sales and expenses by month, ${formatDate(period.from_date)} to ${formatDate(period.to_date)}`}
            points={data.monthly.map((month) => ({
              label: monthLabel(month.month, spansYears),
              title: monthLabel(month.month, true),
              values: { sales: month.sales, expenses: month.expenses },
              href: reportHref("/reports/profit-loss", monthBounds(month.month)),
            }))}
          />
        </Panel>

        <Panel title="Invoice Collection">
          <Donut
            ariaLabel="Outstanding receivables: current and overdue"
            centre={<Money value={kpis.receivables.amount} />}
            centreLabel="Outstanding"
            segments={[
              {
                key: "current",
                label: "Current",
                detail: String(kpis.receivables.current_count),
                amount: kpis.receivables.current_amount,
                color: "var(--color-chart-sales)",
                href: "/reports/receivables/outstanding-invoices",
              },
              {
                key: "overdue",
                label: "Overdue",
                detail: String(kpis.receivables.overdue_count),
                amount: kpis.receivables.overdue_amount,
                color: "var(--color-chart-warning)",
                href: reportHref("/reports/receivables/overdue-invoices", { as_of_date: asOf }),
              },
            ]}
          />
        </Panel>

        <Panel title="Bills to Pay">
          <Donut
            ariaLabel="Outstanding payables: due soon and overdue"
            centre={<Money value={kpis.payables.amount} />}
            centreLabel="Payable"
            segments={[
              {
                key: "upcoming",
                label: "Upcoming",
                detail: String(kpis.payables.current_count),
                amount: kpis.payables.current_amount,
                color: "var(--color-chart-collection)",
                href: "/reports/payables/outstanding-bills",
              },
              {
                key: "overdue",
                label: "Overdue",
                detail: String(kpis.payables.overdue_count),
                amount: kpis.payables.overdue_amount,
                color: "var(--color-info-700)",
                href: reportHref("/reports/payables/overdue-bills", { as_of_date: asOf }),
              },
            ]}
          />
        </Panel>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Panel title="Quick Actions">
          <QuickActions can={can} />
        </Panel>
        <SetupChecklist steps={data.setup_checklist} />
        <LowStock data={data.low_stock} />
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_1.3fr]">
        <Panel
          title="Recent Transactions"
          action={can(PERMISSIONS.VIEW_TRANSACTIONS) ? { label: "View All", href: "/reports/journals" } : null}
        >
          <RecentTransactions rows={data.recent_transactions} />
        </Panel>
        {data.gst ? (
          <Panel
            title={
              <>
                GST Summary <span className="text-base font-medium text-ink-500">({labelOfRange(data)})</span>
              </>
            }
            icon={Icons.layers}
            action={{ label: "View Report", href: reportHref("/tax/gstr-3b", range) }}
          >
            <GstSummary data={data} />
          </Panel>
        ) : null}
      </div>
    </>
  );
}

function labelOfRange(data: BusinessSummary): string {
  return `${formatDate(data.period.from_date)} – ${formatDate(data.period.to_date)}`;
}

function CountLine({ count, one, many }: { count: number; one: string; many: string }) {
  return (
    <span className="text-xs text-ink-600 tabular">
      {count} {count === 1 ? one : many}
    </span>
  );
}

function QuickActions({ can }: { can: (permission: Permission) => boolean }) {
  const actions = [
    { label: "New Invoice", href: "/sales/invoices/new", icon: Icons.fileText, tone: "green", permission: PERMISSIONS.CREATE_INVOICE },
    { label: "Record Payment", href: "/sales/payments/new", icon: Icons.wallet, tone: "blue", permission: PERMISSIONS.RECORD_PAYMENT },
    { label: "Add Expense", href: "/purchases/expenses/new", icon: Icons.receipt, tone: "rose", permission: PERMISSIONS.MANAGE_EXPENSES },
    { label: "Add Bill", href: "/purchases/bills/new", icon: Icons.fileText, tone: "violet", permission: PERMISSIONS.CREATE_BILL },
  ] as const;
  const allowed = actions.filter((action) => can(action.permission));
  if (allowed.length === 0) return <PanelMessage>Your role can view the books but not create records.</PanelMessage>;
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {allowed.map((action) => (
        <QuickAction key={action.label} label={action.label} href={action.href} icon={action.icon} tone={action.tone} />
      ))}
    </div>
  );
}

const STEP_HREF: Record<ChecklistStep["key"], string> = {
  business: "/settings",
  tax: "/settings",
  items: "/items/new",
  opening_balances: "/accounting/journals/new",
  invoice_template: "/settings",
};

function SetupChecklist({ steps }: { steps: ChecklistStep[] }) {
  const available = steps.filter((step) => step.available);
  const done = available.filter((step) => step.done).length;
  const percent = available.length > 0 ? Math.round((done / available.length) * 100) : 0;
  return (
    <Panel
      title="Setup Checklist"
      icon={Icons.rocket}
    >
      <div className="mb-3 flex items-center gap-3">
        <div
          className="h-2.5 flex-1 overflow-hidden rounded-full bg-ink-100"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={available.length}
          aria-valuenow={done}
          aria-label="Setup progress"
        >
          <div className="h-full rounded-full bg-brand-500" style={{ width: `${percent}%` }} />
        </div>
        <span className="text-sm text-ink-600 tabular">
          {done} of {available.length} completed
        </span>
      </div>
      <ul className="flex flex-col divide-y divide-ink-100">
        {steps.map((step) => {
          const body = (
            <>
              {step.done ? (
                <Icons.checkCircle className="size-5 shrink-0 text-brand-600" />
              ) : (
                <span aria-hidden="true" className="size-5 shrink-0 rounded-md border-2 border-ink-300" />
              )}
              <span className={cn("flex-1 text-sm", step.done ? "text-ink-600" : "text-ink-900")}>
                {step.label}
                <span className="sr-only">{step.done ? " — done" : step.available ? " — to do" : " — not available yet"}</span>
              </span>
              {step.available ? (
                <Icons.chevronRight className="size-4 text-ink-400" />
              ) : (
                <span className="rounded bg-ink-100 px-1.5 py-0.5 text-2xs font-medium text-ink-600">Coming soon</span>
              )}
            </>
          );
          return (
            <li key={step.key}>
              {step.available && !step.done ? (
                <Link href={appHref(STEP_HREF[step.key])} className="flex items-center gap-3 rounded-md py-2 hover:bg-ink-50">
                  {body}
                </Link>
              ) : (
                <span className="flex items-center gap-3 py-2">{body}</span>
              )}
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

function LowStock({ data }: { data: BusinessSummary["low_stock"] }) {
  if (!data || !data.enabled) {
    return (
      <Panel title="Low Stock Items" icon={Icons.box}>
        <PanelMessage>
          {data ? "Stock tracking is not on for any item. Turn on “Track inventory” on a product to see low stock here." : "Your role cannot view stock."}
        </PanelMessage>
      </Panel>
    );
  }
  return (
    <Panel
      title={`Low Stock Items (${data.count})`}
      icon={Icons.box}
      action={{ label: "View All", href: "/reports/inventory/low-stock" }}
    >
      {data.items.length === 0 ? (
        <PanelMessage>Every tracked item is above its reorder level.</PanelMessage>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="bg-ink-50 text-left text-ink-700">
              <th scope="col" className="rounded-l-md px-2 py-1.5 font-semibold">Item</th>
              <th scope="col" className="px-2 py-1.5 text-right font-semibold">Stock</th>
              <th scope="col" className="rounded-r-md px-2 py-1.5 text-center font-semibold">Status</th>
            </tr>
          </thead>
          <tbody>
            {data.items.map((item) => (
              <tr key={item.item_id} className="border-b border-ink-100 last:border-0">
                <td className="px-2 py-2">
                  <Link href={appHref(`/items/${item.item_id}`)} className="flex items-center gap-2 text-ink-900 hover:underline">
                    <Icons.box className="size-4 shrink-0 text-ink-500" />
                    <span className="truncate">{item.item_name}</span>
                  </Link>
                </td>
                <td className="px-2 py-2 text-right font-semibold text-danger-600">
                  <Quantity value={item.on_hand} />
                </td>
                <td className="px-2 py-2 text-center">
                  <span className="rounded-md bg-danger-50 px-2 py-0.5 text-xs font-semibold text-danger-700">Low</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Panel>
  );
}

const TRANSACTION_META: Record<RecentTransaction["type"], { label: string; href: string; icon: keyof typeof Icons }> = {
  invoice: { label: "Invoice", href: "/sales/invoices", icon: "fileText" },
  credit_note: { label: "Credit note", href: "/sales/credit-notes", icon: "fileText" },
  payment_received: { label: "Payment received", href: "/sales/payments", icon: "wallet" },
  bill: { label: "Bill", href: "/purchases/bills", icon: "receipt" },
  vendor_credit: { label: "Vendor credit", href: "/purchases/vendor-credits", icon: "receipt" },
  expense: { label: "Expense", href: "/purchases/expenses", icon: "receipt" },
  payment_made: { label: "Payment made", href: "/purchases/payments", icon: "wallet" },
};

function RecentTransactions({ rows }: { rows: RecentTransaction[] }) {
  if (rows.length === 0) {
    return <PanelMessage>No transactions yet. Issued invoices, bills, expenses and payments appear here.</PanelMessage>;
  }
  return (
    <ul className="flex flex-col divide-y divide-ink-100">
      {rows.map((row) => {
        const meta = TRANSACTION_META[row.type];
        const Glyph = Icons[meta.icon];
        return (
          <li key={`${row.type}-${row.id}`}>
            <Link
              href={appHref(`${meta.href}/${row.id}`)}
              className="grid grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-x-3 rounded-md py-2 hover:bg-ink-50 sm:grid-cols-[auto_7rem_minmax(0,1fr)_auto_auto]"
            >
              <span
                className={cn(
                  "flex size-7 items-center justify-center rounded-full",
                  row.direction === "in"
                    ? "bg-success-50 text-success-700"
                    : row.direction === "out"
                      ? "bg-danger-50 text-danger-600"
                      : "bg-warning-50 text-warning-700",
                )}
              >
                <Glyph className="size-4" />
              </span>
              <span className="hidden truncate text-sm font-semibold text-ink-900 sm:block">{row.number || "—"}</span>
              <span className="min-w-0 truncate text-sm text-ink-700">
                <span className="sm:hidden font-semibold text-ink-900">{row.number || "—"} · </span>
                {row.party}
                <span className="block text-xs text-ink-500">{meta.label}</span>
              </span>
              <span
                className={cn(
                  "text-right text-sm font-semibold tabular",
                  row.direction === "in" ? "text-success-700" : row.direction === "out" ? "text-danger-600" : "text-ink-900",
                )}
              >
                {row.direction === "in" ? "+" : row.direction === "out" ? "−" : ""}
                <Money value={row.amount} colorNegative={false} />
                <span className="sr-only">
                  {row.direction === "in" ? " received" : row.direction === "out" ? " paid" : " (not yet paid or received)"}
                </span>
              </span>
              <span className="text-right text-sm text-ink-600 tabular">{formatDate(row.date)}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function GstSummary({ data }: { data: BusinessSummary }) {
  const gst = data.gst;
  if (!gst) return null;
  const tiles = [
    { label: "Output GST", value: gst.output_tax, tone: "bg-brand-50", iconTone: "text-brand-700" },
    { label: "Input GST (eligible ITC)", value: gst.input_tax, tone: "bg-info-50", iconTone: "text-info-600" },
    {
      label: gst.position === "credit" ? "Net GST Credit" : "Net GST Payable",
      value: gst.net_before_set_off.replace(/^-/, ""),
      tone: "bg-ai-50",
      iconTone: "text-ai-700",
    },
  ];
  return (
    <>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {tiles.map((tile) => (
          <div key={tile.label} className={cn("flex items-center gap-3 rounded-xl p-3.5", tile.tone)}>
            <span className={cn("flex size-11 shrink-0 items-center justify-center rounded-lg bg-white/70", tile.iconTone)}>
              <Icons.percent className="size-6" />
            </span>
            <span className="min-w-0">
              <span className="block text-sm text-ink-700">{tile.label}</span>
              <span className="block truncate text-lg font-bold text-ink-900">
                <Money value={tile.value} />
              </span>
            </span>
          </div>
        ))}
      </div>
      <p className="mt-2 text-xs text-ink-500">
        From the GSTR-3B figures for this period, before the statutory set-off of credits. Not a filed return.
      </p>
    </>
  );
}
