import { describe, expect, it } from "vitest";
import { STATEMENT_KIND_LABELS, isStatementDebit, statementDocumentHref } from "./statement";

describe("customer statement helpers", () => {
  it("links each line to its own document", () => {
    expect(statementDocumentHref({ kind: "invoice", document_id: "a1" })).toBe("/sales/invoices/a1");
    expect(statementDocumentHref({ kind: "credit_note", document_id: "b2" })).toBe("/sales/credit-notes/b2");
    expect(statementDocumentHref({ kind: "payment", document_id: "c3" })).toBe("/sales/payments/c3");
    expect(statementDocumentHref({ kind: "refund", document_id: "d4" })).toBe("/sales/refunds/d4");
  });

  it("labels every kind the backend returns", () => {
    expect(Object.keys(STATEMENT_KIND_LABELS).sort()).toEqual(["credit_note", "invoice", "payment", "refund"]);
  });
  it("treats invoices and refunds as debits", () => {
    expect(isStatementDebit("invoice")).toBe(true);
    expect(isStatementDebit("refund")).toBe(true);
    expect(isStatementDebit("payment")).toBe(false);
    expect(isStatementDebit("credit_note")).toBe(false);
  });
});
