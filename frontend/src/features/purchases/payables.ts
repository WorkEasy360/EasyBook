import type { Route } from "next";
import { appHref } from "@/lib/routes";
import type { BillReportRow } from "@/types/api/reports";

/** The detail page of a payables report row: a bill or a vendor opening balance. */
export function payableDocumentHref(row: Pick<BillReportRow, "document_type" | "document_id">): Route {
  return row.document_type === "opening_balance"
    ? appHref(`/purchases/opening-balances/${row.document_id}`)
    : appHref(`/purchases/bills/${row.document_id}`);
}
