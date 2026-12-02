import { describe, expect, it } from "vitest";
import { greeting, hourInZone, monthBounds, monthLabel, resolveDashboardPeriod } from "./period";

describe("dashboard periods", () => {
  const today = "2026-11-12";

  it("defaults to the financial year", () => {
    expect(resolveDashboardPeriod({}, today, 4)).toMatchObject({
      key: "fy",
      from_date: "2026-04-01",
      to_date: "2027-03-31",
    });
  });

  it("resolves the presets", () => {
    expect(resolveDashboardPeriod({ period: "month" }, today, 4)).toMatchObject({
      from_date: "2026-11-01",
      to_date: "2026-11-30",
    });
    expect(resolveDashboardPeriod({ period: "quarter" }, today, 4)).toMatchObject({
      from_date: "2026-10-01",
      to_date: "2026-12-31",
    });
    expect(resolveDashboardPeriod({ period: "last_fy" }, today, 4)).toMatchObject({
      from_date: "2025-04-01",
      to_date: "2026-03-31",
    });
  });

  it("accepts a valid custom range and falls back on a bad one", () => {
    expect(
      resolveDashboardPeriod({ period: "custom", from: "2026-05-01", to: "2026-05-31" }, today, 4),
    ).toMatchObject({ key: "custom", from_date: "2026-05-01" });
    expect(resolveDashboardPeriod({ period: "custom", from: "2026-02-30", to: "2026-05-31" }, today, 4).key).toBe(
      "fy",
    );
    expect(resolveDashboardPeriod({ period: "custom", from: "2026-06-01", to: "2026-05-31" }, today, 4).key).toBe(
      "fy",
    );
  });

  it("knows month bounds and labels", () => {
    expect(monthBounds("2028-02")).toEqual({ from_date: "2028-02-01", to_date: "2028-02-29" });
    expect(monthLabel("2026-04")).toBe("Apr");
    expect(monthLabel("2027-01", true)).toBe("Jan 27");
  });

  it("greets by the organization's hour", () => {
    expect(greeting(9)).toBe("Good Morning");
    expect(greeting(14)).toBe("Good Afternoon");
    expect(greeting(19)).toBe("Good Evening");
    expect(hourInZone("Asia/Kolkata", new Date("2026-11-12T13:00:00Z"))).toBe(18);
  });
});
