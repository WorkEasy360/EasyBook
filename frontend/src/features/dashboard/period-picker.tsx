"use client";

import * as React from "react";
import { usePathname, useRouter } from "next/navigation";
import { appHref } from "@/lib/routes";
import { Icons } from "@/components/ui/icons";
import { formatDate } from "@/lib/datetime";
import { PERIOD_OPTIONS, type DashboardPeriod, type PeriodKey } from "./period";

/**
 * The dashboards' date filter. A preset navigates at once; "Custom Date Range"
 * shows two dates and an Apply button. The state lives in the URL, so the
 * server renders the dashboard for it and the filtered view is shareable.
 */
export function PeriodPicker({ period }: { period: DashboardPeriod }) {
  const router = useRouter();
  const pathname = usePathname();
  const [key, setKey] = React.useState<PeriodKey>(period.key);
  const [from, setFrom] = React.useState(period.from_date);
  const [to, setTo] = React.useState(period.to_date);
  const [pending, startTransition] = React.useTransition();

  function go(params: Record<string, string>) {
    startTransition(() => router.push(appHref(`${pathname}?${new URLSearchParams(params)}`)));
  }

  return (
    <div className="flex flex-wrap items-center gap-2" aria-busy={pending}>
      <label className="relative flex h-11 items-center gap-2 rounded-xl border border-ink-200 bg-white pr-3 pl-3.5 shadow-xs">
        <Icons.calendar className="size-5 text-ink-600" />
        <span className="sr-only">Period</span>
        <select
          value={key}
          onChange={(event) => {
            const next = event.target.value as PeriodKey;
            setKey(next);
            if (next !== "custom") go({ period: next });
          }}
          className="appearance-none bg-transparent pr-7 text-[0.9375rem] font-medium text-ink-900 focus:outline-none"
        >
          {PERIOD_OPTIONS.map((option) => (
            <option key={option.key} value={option.key}>
              {option.label}
            </option>
          ))}
        </select>
        <Icons.chevronDown className="pointer-events-none absolute right-3 size-4 text-ink-500" />
      </label>

      {key === "custom" ? (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (from && to && from <= to) go({ period: "custom", from, to });
          }}
        >
          <label className="sr-only" htmlFor="period-from">
            From
          </label>
          <input
            id="period-from"
            type="date"
            value={from}
            max={to}
            onChange={(event) => setFrom(event.target.value)}
            className="h-11 rounded-xl border border-ink-200 bg-white px-3 text-sm text-ink-900 shadow-xs"
          />
          <span aria-hidden="true" className="text-ink-500">
            –
          </span>
          <label className="sr-only" htmlFor="period-to">
            To
          </label>
          <input
            id="period-to"
            type="date"
            value={to}
            min={from}
            onChange={(event) => setTo(event.target.value)}
            className="h-11 rounded-xl border border-ink-200 bg-white px-3 text-sm text-ink-900 shadow-xs"
          />
          <button
            type="submit"
            className="h-11 rounded-xl bg-brand-700 px-4 text-sm font-semibold text-white hover:bg-brand-800"
          >
            Apply
          </button>
        </form>
      ) : (
        <p className="flex h-11 items-center rounded-xl border border-ink-200 bg-white px-4 text-[0.9375rem] font-medium text-ink-800 shadow-xs tabular">
          {formatDate(period.from_date)} – {formatDate(period.to_date)}
        </p>
      )}
    </div>
  );
}
