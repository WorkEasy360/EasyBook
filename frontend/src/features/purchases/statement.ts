import type { Route } from "next";
import { appHref } from "@/lib/routes";
import type { VendorStatementEntry, VendorStatementEntryKind } from "@/types/api/reports";

/** Transaction labels on a vendor statement (reports/selectors/payables.py VENDOR_STATEMENT_*). */
export const VENDOR_STATEMENT_KIND_LABELS: Record<VendorStatementEntryKind, string> = {
  opening_balance: "Opening balance",
  bill: "Bill",
  vendor_credit: "Vendor credit",
  payment: "Payment made",
};

const DOCUMENT_PATHS: Record<VendorStatementEntryKind, string> = {
  opening_balance: "/purchases/opening-balances",
  bill: "/purchases/bills",
  vendor_credit: "/purchases/vendor-credits",
  payment: "/purchases/payments",
};

/** The detail page of the document behind a vendor statement line. */
export function vendorStatementDocumentHref(entry: Pick<VendorStatementEntry, "kind" | "document_id">): Route {
  return appHref(`${DOCUMENT_PATHS[entry.kind]}/${entry.document_id}`);
}

/** Opening balances and bills raise what we owe the vendor (credit); payments and vendor credits lower it. */
export function isVendorStatementCredit(kind: VendorStatementEntryKind): boolean {
  return kind === "opening_balance" || kind === "bill";
}
