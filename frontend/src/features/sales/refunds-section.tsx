import { DataTable, type Column } from "@/components/ui/data-table";
import { Section } from "@/components/ui/detail";
import { Money } from "@/components/ui/money";
import { PAYMENT_METHOD_LABELS } from "@/components/ui/status-badge";
import type { ApiError } from "@/lib/api/errors";
import { formatDate } from "@/lib/datetime";
import type { Paginated } from "@/lib/api/types";
import type { CustomerRefund } from "@/types/api/sales";

/** Refunds paid out of one payment's or credit note's credit, on that document's page. */
export function RefundsSection({
  result,
  documentNumber,
  listHref,
}: {
  result: { ok: true; data: Paginated<CustomerRefund> } | { ok: false; error: Error };
  documentNumber: string;
  listHref: string;
}) {
  const columns: Column<CustomerRefund>[] = [
    { key: "refund_number", header: "Refund", cell: (row) => <span className="tabular">{row.refund_number}</span> },
    { key: "refund_date", header: "Date", cell: (row) => formatDate(row.refund_date) },
    {
      key: "method",
      header: "Method",
      hideBelow: "sm",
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
    <Section title="Refunds" description={`Credit from ${documentNumber} paid back to the customer.`}>
      <DataTable
        caption={`Refunds of ${documentNumber}`}
        columns={columns}
        data={result.ok ? result.data : undefined}
        error={result.ok ? null : (result.error as ApiError)}
        getRowId={(row) => row.id}
        getRowHref={(row) => `/sales/refunds/${row.id}`}
        emptyTitle="No refunds"
        emptyDescription="Credit refunded to the customer will appear here."
        page={1}
        pageSize={50}
        buildPageHref={() => listHref}
      />
    </Section>
  );
}
