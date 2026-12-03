import { describe, expect, it } from "vitest";
import { allocationInput, openingBalanceKey } from "./payment-allocation";

/** Mirrors VendorPaymentAllocationInputSerializer: exactly one of bill_id / opening_balance_id. */

describe("allocationInput", () => {
  it("sends a bill row as bill_id", () => {
    expect(allocationInput("bill-1", "10")).toEqual({ bill_id: "bill-1", amount: "10" });
  });

  it("sends an opening balance row as opening_balance_id", () => {
    expect(allocationInput(openingBalanceKey("ob-1"), "25.50")).toEqual({ opening_balance_id: "ob-1", amount: "25.50" });
  });

  it("keys opening balances apart from bills", () => {
    expect(openingBalanceKey("abc")).toBe("ob:abc");
    expect(openingBalanceKey("abc")).not.toBe("abc");
  });
});
