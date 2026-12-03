import type { Metadata } from "next";
import { PageHeader } from "@/components/ui/page-header";
import { PageBody } from "@/components/ui/detail";
import { DataTable, type Column } from "@/components/ui/data-table";
import { FilterBar, SortNote } from "@/components/ui/filter-bar";
import { LinkButton } from "@/components/ui/link-button";
import { Money } from "@/components/ui/money";
import { OPENING_BALANCE_STATUS, StatusBadge } from "@/components/ui/status-badge";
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
import type { Customer, CustomerOpeningBalance } from "@/types/api/sales";

export const metadata: Metadata = { title: "Opening balances" };

const RESOURCE = "sales/opening-balances";

/** Customer receivables carried over from before the books started. */
export default async function OpeningBalancesPage({ searchParams }: { searchParams: Promise<RawSearchParams> }) {
  const session = await requireSession();
  const params = await searchParams;

  if (!roleHasPermission(session.role, PERMISSIONS.VIEW_INVOICES)) {
    return (
      <>
        <PageHeader title="Opening balances" />
        <ForbiddenState resource="opening balances" />
      </>
    );
  }

  const canRecord = roleHasPermission(session.role, PERMISSIONS.MANAGE_ACCOUNTING);
  const query = parseListQuery("/sales/opening-balances", RESOURCE, params);
  const result = await tryServer(() => serverApi.list<CustomerOpeningBalance>(RESOURCE, { query: query.apiParams }));

  const customerIds = result.ok ? result.data.results.map((row) => row.customer) : [];
  if (query.filters["customer"]) customerIds.push(query.filters["customer"]);
  const customers = roleHasPermission(session.role, PERMISSIONS.VIEW_CUSTOMERS)
    ? await indexList<Customer>("sales/customers", customerIds)
    : new Map<string, Customer>();

  const newHref = query.filters["customer"]
    ? `/sales/opening-balances/new?customer=${query.filters["customer"]}`
    : "/sales/opening-balances/new";

  const columns: Column<CustomerOpeningBalance>[] = [
    { key: "number", header: "Number", cell: (row) => <span className="tabular">{row.number}</span> },
    {
      key: "customer",
      header: "Customer",
      cell: (row) => customers.get(row.customer)?.display_name ?? <span className="text-ink-400">Customer</span>,
    },
    {
      key: "opening_date",
      header: "Opening date",
      hideBelow: "sm",
      cell: (row) => <span className="tabular whitespace-nowrap">{formatDate(row.opening_date)}</span>,
    },
    {
      key: "due_date",
      header: "Due",
      hideBelow: "md",
      cell: (row) => <span className="tabular whitespace-nowrap">{formatDate(row.due_date)}</span>,
    },
    {
      key: "status",
      header: "Status",
      hideBelow: "lg",
      cell: (row) => <StatusBadge status={row.status} map={OPENING_BALANCE_STATUS} size="sm" />,
    },
    {
      key: "amount",
      header: "Amount",
      numeric: true,
      hideBelow: "md",
      cell: (row) => <Money value={row.amount} currency={row.currency} />,
    },
    {
      key: "amount_due",
      header: "Balance due",
      numeric: true,
      cell: (row) => <Money value={row.amount_due} currency={row.currency} strong />,
    },
  ];

  return (
    <>
      <PageHeader
        title="Opening balances"
        description="Amounts customers owed before you started using these books. They count as receivables, never as sales or GST."
        actions={
          canRecord ? (
            <LinkButton href={newHref} variant="primary">
              Add opening balance
            </LinkButton>
          ) : null
        }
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
          caption="Customer opening balances"
          columns={columns}
          data={result.ok ? result.data : undefined}
          error={result.ok ? null : (result.error as ApiError)}
          getRowId={(row) => row.id}
          getRowHref={(row) => `/sales/opening-balances/${row.id}`}
          emptyTitle={query.activeFilterCount > 0 ? "No opening balances for this customer" : "No opening balances"}
          emptyDescription="Add one for each customer who owed you money when you started using these books."
          {...(canRecord ? { emptyAction: { label: "Add opening balance", href: newHref } } : {})}
          page={query.page}
          pageSize={query.pageSize}
          buildPageHref={query.buildPageHref}
          note={<SortNote description={capabilitiesFor(RESOURCE).defaultOrder ?? "oldest first"} />}
        />
      </PageBody>
    </>
  );
}
