import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui/page-header";
import { PageBody } from "@/components/ui/detail";
import { Card, CardBody } from "@/components/ui/card";
import { Money } from "@/components/ui/money";
import { PrintButton } from "@/components/ui/print-button";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { ErrorState, ForbiddenState } from "@/components/ui/states";
import { serverApi, tryServer } from "@/lib/api/server";
import { ApiError, referenceOf } from "@/lib/api/errors";
import { requireSession } from "@/lib/auth/context";
import { PERMISSIONS, roleHasPermission } from "@/lib/authz/permissions";
import { money } from "@/lib/money";
import { formatDate, todayInZone } from "@/lib/datetime";
import type { RawSearchParams } from "@/lib/list-query";
import { isReversedRange, rangePresets, reportTimestamp, resolveReportRange } from "@/features/reports/period";
import { EngineNote, PeriodCaption, RangeControls, ReversedRangeNotice } from "@/features/reports/report-shell";
import {
  isVendorStatementCredit,
  VENDOR_STATEMENT_KIND_LABELS,
  vendorStatementDocumentHref,
} from "@/features/purchases/statement";
import type { VendorStatement } from "@/types/api/reports";

export const metadata: Metadata = { title: "Vendor statement" };

const BREADCRUMBS = [{ label: "Vendors", href: "/purchases/vendors" as const }, { label: "Statement" }];

/**
 * Statement of account with a vendor: what we owe them, brought forward, every
 * bill, vendor credit and payment in the period with the running balance, and
 * the closing balance — all as computed by
 * reports/selectors/payables.py::get_vendor_statement. Nothing is added up here.
 */
export default async function VendorStatementPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<RawSearchParams>;
}) {
  const session = await requireSession();
  const { id } = await params;
  const query = await searchParams;

  const allowed = [PERMISSIONS.VIEW_BILLS, PERMISSIONS.VIEW_VENDOR_PAYMENTS, PERMISSIONS.VIEW_VENDOR_CREDITS].every(
    (permission) => roleHasPermission(session.role, permission),
  );
  if (!allowed) {
    return (
      <>
        <PageHeader title="Vendor statement" />
        <ForbiddenState resource="vendor statements" />
      </>
    );
  }

  const path = `/purchases/vendors/${id}/statement`;
  const fiscalStart = session.organization.fiscal_year_start_month;
  const range = resolveReportRange(query, session.timeZone, fiscalStart);
  const controls = (
    <RangeControls path={path} range={range} presets={rangePresets(todayInZone(session.timeZone), fiscalStart)} />
  );

  if (isReversedRange(range)) {
    return (
      <>
        <PageHeader title="Vendor statement" breadcrumbs={BREADCRUMBS} />
        <PageBody>
          {controls}
          <ReversedRangeNotice />
        </PageBody>
      </>
    );
  }

  const result = await tryServer(() =>
    serverApi.get<VendorStatement>(`reports/payables/vendor-statement/${id}`, { query: range }),
  );

  if (!result.ok) {
    const error = result.error;
    if (error instanceof ApiError && error.isNotFound) notFound();
    return (
      <>
        <PageHeader title="Vendor statement" breadcrumbs={BREADCRUMBS} />
        <PageBody>
          {controls}
          <ErrorState message={error.message} reference={referenceOf(error)} />
        </PageBody>
      </>
    );
  }

  const statement = result.data;
  const currency = statement.currency ?? undefined;
  const { vendor } = statement;

  return (
    <>
      <PageHeader
        title={`Statement — ${vendor.display_name}`}
        breadcrumbs={[
          { label: "Vendors", href: "/purchases/vendors" },
          { label: vendor.display_name, href: `/purchases/vendors/${vendor.id}` },
          { label: "Statement" },
        ]}
        description={
          <span className="tabular">
            {vendor.vendor_code}
            {vendor.gstin ? ` · GSTIN ${vendor.gstin}` : ""}
          </span>
        }
        actions={<PrintButton />}
      />
      <PageBody className="print-document">
        {controls}
        <PeriodCaption from={statement.period.from_date} to={statement.period.to_date} />

        <StatGrid columns={4}>
          <StatCard
            label="Brought forward"
            value={<Money value={statement.opening_balance} currency={currency} />}
            hint={`Owed before ${formatDate(statement.period.from_date)}`}
          />
          <StatCard
            label="Billed"
            value={<Money value={statement.totals.billed} currency={currency} />}
            {...(money(statement.totals.opening_balances).gt(0)
              ? {
                  hint: (
                    <>
                      Plus opening balances <Money value={statement.totals.opening_balances} currency={currency} />
                    </>
                  ),
                }
              : {})}
          />
          <StatCard
            label="Paid"
            value={<Money value={statement.totals.paid} currency={currency} />}
            hint={
              <>
                Vendor credits <Money value={statement.totals.credited} currency={currency} />
              </>
            }
          />
          <StatCard
            label="Closing balance"
            value={<Money value={statement.closing_balance} currency={currency} strong />}
            hint={`As at ${formatDate(statement.period.to_date)}`}
          />
        </StatGrid>

        <Card>
          <CardBody className="overflow-x-auto p-0">
            <table className="w-full text-sm">
              <caption className="sr-only">
                Statement of account with {vendor.display_name}, {formatDate(statement.period.from_date)} to{" "}
                {formatDate(statement.period.to_date)}
              </caption>
              <thead className="border-b border-ink-200 bg-ink-50 text-left text-xs font-medium text-ink-600">
                <tr>
                  <th scope="col" className="px-4 py-2.5">Date</th>
                  <th scope="col" className="px-4 py-2.5">Transaction</th>
                  <th scope="col" className="px-4 py-2.5">Number</th>
                  <th scope="col" className="hidden px-4 py-2.5 md:table-cell">Reference</th>
                  <th scope="col" className="px-4 py-2.5 text-right">Debit</th>
                  <th scope="col" className="px-4 py-2.5 text-right">Credit</th>
                  <th scope="col" className="px-4 py-2.5 text-right">Balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                <tr>
                  <td className="px-4 py-2.5 tabular text-ink-600">{formatDate(statement.period.from_date)}</td>
                  <td className="px-4 py-2.5 font-medium text-ink-800" colSpan={3}>
                    Brought forward
                  </td>
                  <td className="px-4 py-2.5" />
                  <td className="px-4 py-2.5" />
                  <td className="px-4 py-2.5 text-right">
                    <Money value={statement.opening_balance} currency={currency} />
                  </td>
                </tr>
                {statement.entries.map((entry) => (
                  <tr key={`${entry.kind}-${entry.document_id}`}>
                    <td className="px-4 py-2.5 tabular text-ink-600">{formatDate(entry.date)}</td>
                    <td className="px-4 py-2.5 text-ink-800">
                      {VENDOR_STATEMENT_KIND_LABELS[entry.kind]}
                      {entry.due_date ? (
                        <span className="block text-xs text-ink-500">Due {formatDate(entry.due_date)}</span>
                      ) : null}
                    </td>
                    <td className="px-4 py-2.5 tabular">
                      <Link href={vendorStatementDocumentHref(entry)} className="text-brand-700 hover:underline">
                        {entry.number || "—"}
                      </Link>
                    </td>
                    <td className="hidden px-4 py-2.5 text-ink-600 md:table-cell">{entry.reference || "—"}</td>
                    <td className="px-4 py-2.5 text-right">
                      {isVendorStatementCredit(entry.kind) ? null : <Money value={entry.debit} currency={currency} />}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {isVendorStatementCredit(entry.kind) ? <Money value={entry.credit} currency={currency} /> : null}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <Money value={entry.balance} currency={currency} />
                    </td>
                  </tr>
                ))}
                {statement.entries.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-6 text-center text-sm text-ink-500">
                      No bills, payments or vendor credits in this period.
                    </td>
                  </tr>
                ) : null}
              </tbody>
              <tfoot className="border-t border-ink-300">
                <tr>
                  <td className="px-4 py-2.5 tabular text-ink-600">{formatDate(statement.period.to_date)}</td>
                  <td className="px-4 py-2.5 font-semibold text-ink-900" colSpan={3}>
                    Balance owed
                  </td>
                  <td className="px-4 py-2.5" />
                  <td className="px-4 py-2.5" />
                  <td className="px-4 py-2.5 text-right">
                    <Money value={statement.closing_balance} currency={currency} strong />
                  </td>
                </tr>
              </tfoot>
            </table>
          </CardBody>
        </Card>

        <p className="text-xs text-ink-500">
          Bills and opening balances are credits (what we owe); payments made and issued vendor credits are debits. A
          bill counts at the amount payable to the vendor: its total less TDS withheld and, under reverse charge, less
          the tax owed to the government. Draft and void documents are not shown. A negative balance is held for us by
          the vendor (an advance or unused credit).
        </p>
        <EngineNote generatedAt={reportTimestamp()} timeZone={session.timeZone} />
      </PageBody>
    </>
  );
}
