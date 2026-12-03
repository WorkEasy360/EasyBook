import { describe, expect, it } from "vitest";
import { niceScale } from "./chart-scale";

describe("niceScale", () => {
  it("rounds the axis up to a round step", () => {
    expect(niceScale(["1285000.00", "720000.00"])).toEqual([
      "0.00",
      "500000.00",
      "1000000.00",
      "1500000.00",
      "2000000.00",
    ]);
    expect(niceScale(["58000"])).toEqual(["0.00", "20000.00", "40000.00", "60000.00", "80000.00"]);
    expect(niceScale(["900"])).toEqual(["0.00", "250.00", "500.00", "750.00", "1000.00"]);
  });

  it("never divides by zero for an empty organization", () => {
    expect(niceScale(["0.00", null])).toEqual(["0", "1", "2", "3", "4"]);
  });

  it("keeps the top tick at or above the largest value", () => {
    const ticks = niceScale(["1999999.99"]);
    expect(Number(ticks.at(-1))).toBeGreaterThanOrEqual(1999999.99);
  });
});
