import type { Route } from "next";
import { appHref } from "@/lib/routes";
import type { CustomerStatementEntry, CustomerStatementEntryKind } from "@/types/api/reports";

/** Transaction labels on a customer statement (reports/selectors/receivables.py STATEMENT_*). */
export const STATEMENT_KIND_LABELS: Record<CustomerStatementEntryKind, string> = {
  opening_balance: "Opening balance",
  invoice: "Invoice",
  credit_note: "Credit note",
  payment: "Payment received",
  refund: "Refund",
};

const DOCUMENT_PATHS: Record<CustomerStatementEntryKind, string> = {
  opening_balance: "/sales/opening-balances",
  invoice: "/sales/invoices",
  credit_note: "/sales/credit-notes",
  payment: "/sales/payments",
  refund: "/sales/refunds",
};

/** The detail page of the document behind a statement line. */
export function statementDocumentHref(entry: Pick<CustomerStatementEntry, "kind" | "document_id">): Route {
  return appHref(`${DOCUMENT_PATHS[entry.kind]}/${entry.document_id}`);
}

/** Opening balances, invoices and refunds raise what the customer owes (debit); payments and credit notes lower it. */
export function isStatementDebit(kind: CustomerStatementEntryKind): boolean {
  return kind === "opening_balance" || kind === "invoice" || kind === "refund";
}

/** The detail page of a receivables report row: an invoice or a customer opening balance. */
export function receivableDocumentHref(row: { document_type: "invoice" | "opening_balance"; document_id: string }): Route {
  return statementDocumentHref({ kind: row.document_type, document_id: row.document_id });
}
