import { describe, expect, it } from "vitest";
import { VENDOR_STATEMENT_KIND_LABELS, isVendorStatementCredit, vendorStatementDocumentHref } from "./statement";

describe("vendor statement helpers", () => {
  it("links each line to its own document", () => {
    expect(vendorStatementDocumentHref({ kind: "bill", document_id: "a1" })).toBe("/purchases/bills/a1");
    expect(vendorStatementDocumentHref({ kind: "vendor_credit", document_id: "b2" })).toBe("/purchases/vendor-credits/b2");
    expect(vendorStatementDocumentHref({ kind: "payment", document_id: "c3" })).toBe("/purchases/payments/c3");
    expect(vendorStatementDocumentHref({ kind: "opening_balance", document_id: "d4" })).toBe(
      "/purchases/opening-balances/d4",
    );
  });

  it("labels every kind the backend returns", () => {
    expect(Object.keys(VENDOR_STATEMENT_KIND_LABELS).sort()).toEqual(["bill", "opening_balance", "payment", "vendor_credit"]);
  });

  it("treats opening balances and bills as credits", () => {
    expect(isVendorStatementCredit("opening_balance")).toBe(true);
    expect(isVendorStatementCredit("bill")).toBe(true);
    expect(isVendorStatementCredit("payment")).toBe(false);
    expect(isVendorStatementCredit("vendor_credit")).toBe(false);
  });
});
