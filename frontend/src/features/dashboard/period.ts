import type { DateString } from "@/lib/api/types";
import { currentFiscalYear, currentMonth, currentQuarter } from "@/lib/fiscal";

/**
 * The dashboards' common date filter: This Month, This Quarter, This Financial
 * Year, Last Financial Year, or a custom range — read from the URL
 * (`?period=…&from=…&to=…`) so a filtered dashboard is a link.
 *
 * Calendar arithmetic only: it picks the dates the backend is asked about.
 */

export const PERIOD_OPTIONS = [
  { key: "month", label: "This Month" },
  { key: "quarter", label: "This Quarter" },
  { key: "fy", label: "This Financial Year" },
  { key: "last_fy", label: "Last Financial Year" },
  { key: "custom", label: "Custom Date Range" },
] as const;

export type PeriodKey = (typeof PERIOD_OPTIONS)[number]["key"];

export interface DashboardPeriod {
  key: PeriodKey;
  label: string;
  from_date: DateString;
  to_date: DateString;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function isDate(value: unknown): value is DateString {
  if (typeof value !== "string" || !DATE.test(value)) return false;
  const [y, m, d] = value.split("-").map((part) => Number(part));
  const parsed = new Date(Date.UTC(y ?? 0, (m ?? 1) - 1, d ?? 1));
  return parsed.getUTCFullYear() === y && parsed.getUTCMonth() + 1 === m && parsed.getUTCDate() === d;
}

function labelOf(key: PeriodKey): string {
  return PERIOD_OPTIONS.find((option) => option.key === key)?.label ?? "";
}

export function resolveDashboardPeriod(
  params: { period?: string | string[]; from?: string | string[]; to?: string | string[] },
  today: DateString,
  fiscalStartMonth: number,
): DashboardPeriod {
  const key = typeof params.period === "string" ? params.period : "fy";

  if (key === "custom" && isDate(params.from) && isDate(params.to) && params.from <= params.to) {
    return { key, label: labelOf(key), from_date: params.from, to_date: params.to };
  }
  if (key === "month") {
    const period = currentMonth(today);
    return { key, label: labelOf(key), from_date: period.from_date, to_date: period.to_date };
  }
  if (key === "quarter") {
    const period = currentQuarter(today);
    return { key, label: labelOf(key), from_date: period.from_date, to_date: period.to_date };
  }
  const fiscal = currentFiscalYear(today, fiscalStartMonth);
  if (key === "last_fy") {
    const startYear = Number(fiscal.from_date.slice(0, 4)) - 1;
    const previous = currentFiscalYear(`${startYear}${fiscal.from_date.slice(4)}`, fiscalStartMonth);
    return { key, label: labelOf(key), from_date: previous.from_date, to_date: previous.to_date };
  }
  return { key: "fy", label: labelOf("fy"), from_date: fiscal.from_date, to_date: fiscal.to_date };
}

/** First and last day of a "YYYY-MM" month, for a chart bar's drill-down. */
export function monthBounds(month: string): { from_date: DateString; to_date: DateString } {
  const [year, monthPart] = month.split("-").map((part) => Number(part));
  const last = new Date(Date.UTC(year ?? 1970, monthPart ?? 1, 0)).getUTCDate();
  return { from_date: `${month}-01`, to_date: `${month}-${String(last).padStart(2, "0")}` };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-04" -> "Apr" (and "Apr 26" when a range spans more than a year). */
export function monthLabel(month: string, withYear = false): string {
  const [year, monthPart] = month.split("-");
  const name = MONTHS[Number(monthPart) - 1] ?? month;
  return withYear ? `${name} ${String(year).slice(-2)}` : name;
}

/** Greeting by the organization's local hour. */
export function greeting(hour: number): string {
  if (hour < 12) return "Good Morning";
  if (hour < 17) return "Good Afternoon";
  return "Good Evening";
}

/** The hour now in a time zone (the organization's), for the greeting. */
export function hourInZone(timeZone: string, now: Date = new Date()): number {
  try {
    const hour = new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone }).format(now);
    return Number(hour);
  } catch {
    return now.getUTCHours();
  }
}
