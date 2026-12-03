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
import { isStatementDebit, statementDocumentHref, STATEMENT_KIND_LABELS } from "@/features/sales/statement";
import type { CustomerStatement } from "@/types/api/reports";

export const metadata: Metadata = { title: "Customer statement" };

/**
 * Statement of account: opening balance, every invoice, credit note and
 * payment in the period with the running balance, and the closing balance —
 * all as computed by reports/selectors/receivables.py::get_customer_statement.
 * Nothing is added up here. Print gives the paper/PDF copy.
 */
export default async function CustomerStatementPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<RawSearchParams>;
}) {
  const session = await requireSession();
  const { id } = await params;
  const query = await searchParams;

  const allowed = [PERMISSIONS.VIEW_INVOICES, PERMISSIONS.VIEW_PAYMENTS, PERMISSIONS.VIEW_CREDIT_NOTES].every(
    (permission) => roleHasPermission(session.role, permission),
  );
  if (!allowed) {
    return (
      <>
        <PageHeader title="Customer statement" />
        <ForbiddenState resource="customer statements" />
      </>
    );
  }

  const path = `/sales/customers/${id}/statement`;
  const fiscalStart = session.organization.fiscal_year_start_month;
  const range = resolveReportRange(query, session.timeZone, fiscalStart);
  const reversed = isReversedRange(range);
  const controls = (
    <RangeControls path={path} range={range} presets={rangePresets(todayInZone(session.timeZone), fiscalStart)} />
  );

  if (reversed) {
    return (
      <>
        <PageHeader
          title="Customer statement"
          breadcrumbs={[{ label: "Customers", href: "/sales/customers" }, { label: "Statement" }]}
        />
        <PageBody>
          {controls}
          <ReversedRangeNotice />
        </PageBody>
      </>
    );
  }

  const result = await tryServer(() =>
    serverApi.get<CustomerStatement>(`reports/receivables/customer-statement/${id}`, { query: range }),
  );

  if (!result.ok) {
    const error = result.error;
    if (error instanceof ApiError && error.isNotFound) notFound();
    return (
      <>
        <PageHeader
          title="Customer statement"
          breadcrumbs={[{ label: "Customers", href: "/sales/customers" }, { label: "Statement" }]}
        />
        <PageBody>
          {controls}
          <ErrorState message={error.message} reference={referenceOf(error)} />
        </PageBody>
      </>
    );
  }

  const statement = result.data;
  const currency = statement.currency ?? undefined;
  const { customer } = statement;

  return (
    <>
      <PageHeader
        title={`Statement — ${customer.display_name}`}
        breadcrumbs={[
          { label: "Customers", href: "/sales/customers" },
          { label: customer.display_name, href: `/sales/customers/${customer.id}` },
          { label: "Statement" },
        ]}
        description={
          <span className="tabular">
            {customer.customer_code}
            {customer.gstin ? ` · GSTIN ${customer.gstin}` : ""}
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
            label="Invoiced"
            value={<Money value={statement.totals.invoiced} currency={currency} />}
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
            label="Received"
            value={<Money value={statement.totals.received} currency={currency} />}
            hint={
              <>
                Credit notes <Money value={statement.totals.credited} currency={currency} />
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
                Statement of account for {customer.display_name}, {formatDate(statement.period.from_date)} to{" "}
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
                      {STATEMENT_KIND_LABELS[entry.kind]}
                      {entry.due_date ? (
                        <span className="block text-xs text-ink-500">Due {formatDate(entry.due_date)}</span>
                      ) : null}
                    </td>
                    <td className="px-4 py-2.5 tabular">
                      <Link href={statementDocumentHref(entry)} className="text-brand-700 hover:underline">
                        {entry.number || "—"}
                      </Link>
                    </td>
                    <td className="hidden px-4 py-2.5 text-ink-600 md:table-cell">{entry.reference || "—"}</td>
                    <td className="px-4 py-2.5 text-right">
                      {isStatementDebit(entry.kind) ? <Money value={entry.debit} currency={currency} /> : null}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {isStatementDebit(entry.kind) ? null : <Money value={entry.credit} currency={currency} />}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <Money value={entry.balance} currency={currency} />
                    </td>
                  </tr>
                ))}
                {statement.entries.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-6 text-center text-sm text-ink-500">
                      No invoices, payments or credit notes in this period.
                    </td>
                  </tr>
                ) : null}
              </tbody>
              <tfoot className="border-t border-ink-300">
                <tr>
                  <td className="px-4 py-2.5 tabular text-ink-600">{formatDate(statement.period.to_date)}</td>
                  <td className="px-4 py-2.5 font-semibold text-ink-900" colSpan={3}>
                    Balance due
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
          Invoices and refunds are debits; payments received and issued credit notes are credits. Draft and void documents are
          not shown. A negative balance is credit held for the customer.
        </p>
        <EngineNote generatedAt={reportTimestamp()} timeZone={session.timeZone} />
      </PageBody>
    </>
  );
}
