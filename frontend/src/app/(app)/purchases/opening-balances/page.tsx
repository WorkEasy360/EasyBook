import type { Metadata } from "next";
import { PageHeader } from "@/components/ui/page-header";
import { PageBody } from "@/components/ui/detail";
import { DataTable, type Column } from "@/components/ui/data-table";
import { FilterBar, SortNote } from "@/components/ui/filter-bar";
import { LinkButton } from "@/components/ui/link-button";
import { Money } from "@/components/ui/money";
import { OPENING_BALANCE_STATUS, StatusBadge } from "@/components/ui/status-badge";
import { ForbiddenState } from "@/components/ui/states";
import { serverApi, tryServer } from "@/lib/api/server";
import { indexList } from "@/lib/api/lookups";
import { capabilitiesFor } from "@/lib/api/capabilities";
import { parseListQuery, type RawSearchParams } from "@/lib/list-query";
import { requireSession } from "@/lib/auth/context";
import { PERMISSIONS, roleHasPermission } from "@/lib/authz/permissions";
import { formatDate } from "@/lib/datetime";
import type { ApiError } from "@/lib/api/errors";
import type { Vendor, VendorOpeningBalance } from "@/types/api/purchases";

export const metadata: Metadata = { title: "Vendor opening balances" };

const RESOURCE = "purchases/opening-balances";

/** Vendor payables carried over from before the books started. */
export default async function VendorOpeningBalancesPage({ searchParams }: { searchParams: Promise<RawSearchParams> }) {
  const session = await requireSession();
  const params = await searchParams;

  if (!roleHasPermission(session.role, PERMISSIONS.VIEW_BILLS)) {
    return (
      <>
        <PageHeader title="Vendor opening balances" />
        <ForbiddenState resource="vendor opening balances" />
      </>
    );
  }

  const canRecord = roleHasPermission(session.role, PERMISSIONS.MANAGE_ACCOUNTING);
  const query = parseListQuery("/purchases/opening-balances", RESOURCE, params);
  const result = await tryServer(() => serverApi.list<VendorOpeningBalance>(RESOURCE, { query: query.apiParams }));

  const vendorFilter = query.filters["vendor"];
  const vendorIds = result.ok ? result.data.results.map((row) => row.vendor) : [];
  if (vendorFilter) vendorIds.push(vendorFilter);
  const vendors = roleHasPermission(session.role, PERMISSIONS.VIEW_VENDORS)
    ? await indexList<Vendor>("purchases/vendors", vendorIds)
    : new Map<string, Vendor>();

  const newHref = vendorFilter ? `/purchases/opening-balances/new?vendor=${vendorFilter}` : "/purchases/opening-balances/new";

  const columns: Column<VendorOpeningBalance>[] = [
    { key: "number", header: "Number", cell: (row) => <span className="tabular">{row.number}</span> },
    {
      key: "vendor",
      header: "Vendor",
      cell: (row) => vendors.get(row.vendor)?.display_name ?? <span className="text-ink-400">Vendor</span>,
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
        title="Vendor opening balances"
        description="Amounts you owed vendors before you started using these books. They count as payables, never as purchases or GST input."
        actions={
          canRecord ? (
            <LinkButton href={newHref} variant="primary">
              Add opening balance
            </LinkButton>
          ) : null
        }
      />
      <PageBody>
        {vendorFilter ? (
          <FilterBar
            groups={[
              {
                key: "vendor",
                label: "Vendor",
                value: vendorFilter,
                options: [{ value: vendorFilter, label: vendors.get(vendorFilter)?.display_name ?? "Selected vendor" }],
              },
            ]}
            buildFilterHref={query.buildFilterHref}
            clearHref={query.clearHref}
            activeFilterCount={query.activeFilterCount}
          />
        ) : null}
        <DataTable
          caption="Vendor opening balances"
          columns={columns}
          data={result.ok ? result.data : undefined}
          error={result.ok ? null : (result.error as ApiError)}
          getRowId={(row) => row.id}
          getRowHref={(row) => `/purchases/opening-balances/${row.id}`}
          emptyTitle={query.activeFilterCount > 0 ? "No opening balances for this vendor" : "No opening balances"}
          emptyDescription="Add one for each vendor you owed money to when you started using these books."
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
