import { describe, expect, it } from "vitest";
import { payableDocumentHref } from "./payables";

describe("payableDocumentHref", () => {
  it("links an ageing row to a bill or a vendor opening balance", () => {
    expect(payableDocumentHref({ document_type: "bill", document_id: "a1" })).toBe("/purchases/bills/a1");
    expect(payableDocumentHref({ document_type: "opening_balance", document_id: "e5" })).toBe(
      "/purchases/opening-balances/e5",
    );
  });
});
