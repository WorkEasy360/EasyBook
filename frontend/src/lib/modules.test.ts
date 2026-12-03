import { describe, expect, it } from "vitest";
import { enabledModules, moduleEnabled } from "./modules";

describe("optional modules", () => {
  it("treats a missing flag as on (the backend default)", () => {
    expect(moduleEnabled({}, "sales_orders")).toBe(true);
  });

  it("reads each flag", () => {
    expect(
      enabledModules({
        sales_orders_enabled: false,
        delivery_challans_enabled: true,
        purchase_orders_enabled: true,
        goods_receipts_enabled: false,
      }),
    ).toEqual({ sales_orders: false, delivery_challans: true, purchase_orders: true, goods_receipts: false });
  });
});
