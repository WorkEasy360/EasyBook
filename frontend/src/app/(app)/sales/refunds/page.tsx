import type { Metadata } from "next";
import { PageHeader } from "@/components/ui/page-header";
import { PageBody } from "@/components/ui/detail";
import { DataTable, type Column } from "@/components/ui/data-table";
import { FilterBar, SortNote } from "@/components/ui/filter-bar";
import { Money } from "@/components/ui/money";
import { PAYMENT_METHOD_LABELS } from "@/components/ui/status-badge";
import { ForbiddenState } from "@/components/ui/states";
import { customerFilterGroups } from "@/features/sales/list-helpers";
import { serverApi, tryServer } from "@/lib/api/server";
import { indexList } from "@/lib/api/lookups";
import { capabilitiesFor } from "@/lib/api/capabilities";
import { parseListQuery, type RawSearchParams } from "@/lib/list-query";
import { requireSession } from "@/lib/auth/context";
import { PERMISSIONS, roleHasPermission } from "@/lib/authz/permissions";
import { formatDate } from "@/lib/datetime";
import type { ApiError } from "@/lib/api/errors";
import type { Customer, CustomerRefund } from "@/types/api/sales";

export const metadata: Metadata = { title: "Refunds" };

const RESOURCE = "sales/refunds";

/**
 * Money paid back to customers out of credit held for them. A refund is
 * started from the payment or credit note whose credit it pays out, so this
 * page has no "new" button.
 */
export default async function RefundsPage({ searchParams }: { searchParams: Promise<RawSearchParams> }) {
  const session = await requireSession();
  const params = await searchParams;

  if (!roleHasPermission(session.role, PERMISSIONS.VIEW_PAYMENTS)) {
    return (
      <>
        <PageHeader title="Refunds" />
        <ForbiddenState resource="refunds" />
      </>
    );
  }

  const query = parseListQuery("/sales/refunds", RESOURCE, params);
  const result = await tryServer(() => serverApi.list<CustomerRefund>(RESOURCE, { query: query.apiParams }));

  const customerIds = result.ok ? result.data.results.map((row) => row.customer) : [];
  if (query.filters["customer"]) customerIds.push(query.filters["customer"]);
  const customers = roleHasPermission(session.role, PERMISSIONS.VIEW_CUSTOMERS)
    ? await indexList<Customer>("sales/customers", customerIds)
    : new Map<string, Customer>();

  const columns: Column<CustomerRefund>[] = [
    { key: "refund_number", header: "Refund", cell: (row) => <span className="tabular">{row.refund_number}</span> },
    {
      key: "customer",
      header: "Customer",
      cell: (row) => customers.get(row.customer)?.display_name ?? <span className="text-ink-400">Customer</span>,
    },
    {
      key: "refund_date",
      header: "Date",
      hideBelow: "sm",
      cell: (row) => <span className="tabular whitespace-nowrap">{formatDate(row.refund_date)}</span>,
    },
    {
      key: "source",
      header: "Refund of",
      hideBelow: "md",
      cell: (row) => (row.source_credit_note ? "Credit note" : "Payment overpayment"),
    },
    {
      key: "method",
      header: "Method",
      hideBelow: "lg",
      cell: (row) => PAYMENT_METHOD_LABELS[row.payment_method] ?? row.payment_method,
    },
    {
      key: "amount",
      header: "Amount",
      numeric: true,
      cell: (row) => <Money value={row.amount} currency={row.currency} strong />,
    },
  ];

  return (
    <>
      <PageHeader
        title="Refunds"
        breadcrumbs={[{ label: "Payments received", href: "/sales/payments" }, { label: "Refunds" }]}
        description="Customer credit paid back. Start a refund from the payment or credit note that holds the credit."
      />
      <PageBody>
        {query.filters["customer"] ? (
          <FilterBar
            groups={customerFilterGroups(query, customers)}
            buildFilterHref={query.buildFilterHref}
            clearHref={query.clearHref}
            activeFilterCount={query.activeFilterCount}
          />
        ) : null}
        <DataTable
          caption="Refunds"
          columns={columns}
          data={result.ok ? result.data : undefined}
          error={result.ok ? null : (result.error as ApiError)}
          getRowId={(row) => row.id}
          getRowHref={(row) => `/sales/refunds/${row.id}`}
          emptyTitle={query.activeFilterCount > 0 ? "No refunds to this customer" : "No refunds yet"}
          emptyDescription="Refunds are recorded from a payment or credit note that holds customer credit."
          page={query.page}
          pageSize={query.pageSize}
          buildPageHref={query.buildPageHref}
          note={<SortNote description={capabilitiesFor(RESOURCE).defaultOrder ?? "newest first"} />}
        />
      </PageBody>
    </>
  );
}
