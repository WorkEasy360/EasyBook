import { describe, expect, it } from "vitest";
import { STATEMENT_KIND_LABELS, isStatementDebit, receivableDocumentHref, statementDocumentHref } from "./statement";

describe("customer statement helpers", () => {
  it("links each line to its own document", () => {
    expect(statementDocumentHref({ kind: "invoice", document_id: "a1" })).toBe("/sales/invoices/a1");
    expect(statementDocumentHref({ kind: "credit_note", document_id: "b2" })).toBe("/sales/credit-notes/b2");
    expect(statementDocumentHref({ kind: "payment", document_id: "c3" })).toBe("/sales/payments/c3");
    expect(statementDocumentHref({ kind: "refund", document_id: "d4" })).toBe("/sales/refunds/d4");
    expect(statementDocumentHref({ kind: "opening_balance", document_id: "e5" })).toBe("/sales/opening-balances/e5");
  });

  it("links an ageing row to an invoice or an opening balance", () => {
    expect(receivableDocumentHref({ document_type: "invoice", document_id: "a1" })).toBe("/sales/invoices/a1");
    expect(receivableDocumentHref({ document_type: "opening_balance", document_id: "e5" })).toBe(
      "/sales/opening-balances/e5",
    );
  });

  it("labels every kind the backend returns", () => {
    expect(Object.keys(STATEMENT_KIND_LABELS).sort()).toEqual(["credit_note", "invoice", "opening_balance", "payment", "refund"]);
  });
  it("treats opening balances, invoices and refunds as debits", () => {
    expect(isStatementDebit("opening_balance")).toBe(true);
    expect(isStatementDebit("invoice")).toBe(true);
    expect(isStatementDebit("refund")).toBe(true);
    expect(isStatementDebit("payment")).toBe(false);
    expect(isStatementDebit("credit_note")).toBe(false);
  });
});
