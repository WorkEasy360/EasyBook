import type { Route } from "next";
import { appHref } from "@/lib/routes";
import type { CustomerStatementEntry, CustomerStatementEntryKind } from "@/types/api/reports";

/** Transaction labels on a customer statement (reports/selectors/receivables.py STATEMENT_*). */
export const STATEMENT_KIND_LABELS: Record<CustomerStatementEntryKind, string> = {
  invoice: "Invoice",
  credit_note: "Credit note",
  payment: "Payment received",
};

const DOCUMENT_PATHS: Record<CustomerStatementEntryKind, string> = {
  invoice: "/sales/invoices",
  credit_note: "/sales/credit-notes",
  payment: "/sales/payments",
};

/** The detail page of the document behind a statement line. */
export function statementDocumentHref(entry: Pick<CustomerStatementEntry, "kind" | "document_id">): Route {
  return appHref(`${DOCUMENT_PATHS[entry.kind]}/${entry.document_id}`);
}
