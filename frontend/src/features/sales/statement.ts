import type { Route } from "next";
import { appHref } from "@/lib/routes";
import type { CustomerStatementEntry, CustomerStatementEntryKind } from "@/types/api/reports";

/** Transaction labels on a customer statement (reports/selectors/receivables.py STATEMENT_*). */
export const STATEMENT_KIND_LABELS: Record<CustomerStatementEntryKind, string> = {
  invoice: "Invoice",
  credit_note: "Credit note",
  payment: "Payment received",
  refund: "Refund",
};

const DOCUMENT_PATHS: Record<CustomerStatementEntryKind, string> = {
  invoice: "/sales/invoices",
  credit_note: "/sales/credit-notes",
  payment: "/sales/payments",
  refund: "/sales/refunds",
};

/** The detail page of the document behind a statement line. */
export function statementDocumentHref(entry: Pick<CustomerStatementEntry, "kind" | "document_id">): Route {
  return appHref(`${DOCUMENT_PATHS[entry.kind]}/${entry.document_id}`);
}

/** Invoices and refunds raise what the customer owes (debit); payments and credit notes lower it. */
export function isStatementDebit(kind: CustomerStatementEntryKind): boolean {
  return kind === "invoice" || kind === "refund";
}
