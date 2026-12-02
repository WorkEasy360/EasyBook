import type * as React from "react";
import Link from "next/link";
import { appHref } from "@/lib/routes";
import { cn } from "@/lib/cn";
import type { DecimalString } from "@/lib/api/types";
import { compare, formatPercent, ratio, sum } from "@/lib/money";
import { Money } from "@/components/ui/money";
import { Icons } from "@/components/ui/icons";
import type { Change, PaymentState } from "./types";

/**
 * The dashboards' building blocks. Server-renderable; every amount goes
 * through <Money>, every link through appHref.
 */

export type Tone = "green" | "rose" | "emerald" | "blue" | "amber" | "violet" | "red";

const TONE: Record<Tone, string> = {
  green: "bg-brand-50 text-brand-700",
  rose: "bg-danger-50 text-danger-600",
  emerald: "bg-success-50 text-success-700",
  blue: "bg-info-50 text-info-600",
  amber: "bg-warning-50 text-warning-600",
  violet: "bg-ai-50 text-ai-700",
  red: "bg-danger-50 text-danger-600",
};

type IconComponent = (props: { className?: string }) => React.ReactNode;

export function DashboardTitle({
  title,
  subtitle,
  actions,
}: {
  title: React.ReactNode;
  subtitle: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-2xl font-bold tracking-tight text-ink-900 sm:text-[1.75rem]">{title}</h1>
        <p className="mt-1 text-[0.9375rem] text-ink-600">{subtitle}</p>
      </div>
      {actions}
    </div>
  );
}

/** Period-over-period change. Null percentage = the previous period was zero. */
export function ChangeLine({ change, label = "vs previous period" }: { change: Change; label?: string }) {
  const direction = compare(change.amount, change.previous);
  if (change.change_percent === null) {
    return <p className="text-xs text-ink-500">No figures for the previous period</p>;
  }
  const rounded = formatPercent(change.change_percent.replace(/^-/, ""), { maximumFractionDigits: 1 }).replace(/%$/, "");
  return (
    <p
      className={cn(
        "flex items-center gap-1 text-xs font-semibold",
        direction > 0 ? "text-success-700" : direction < 0 ? "text-danger-600" : "text-ink-500",
      )}
    >
      {direction > 0 ? <Icons.arrowUp className="size-3.5" /> : direction < 0 ? <Icons.arrowDown className="size-3.5" /> : null}
      <span className="tabular">
        {direction < 0 ? "−" : direction > 0 ? "+" : ""}
        {rounded}%
      </span>
      <span className="font-normal text-ink-500">{label}</span>
    </p>
  );
}

export function KpiCard({
  label,
  icon: Icon,
  tone,
  value,
  footer,
  href,
  kind,
}: {
  label: string;
  icon: IconComponent;
  tone: Tone;
  value: React.ReactNode;
  footer: React.ReactNode;
  href: string;
  /** "period" totals vs "as of" balances — said in the card's accessible name. */
  kind: "period" | "balance";
}) {
  return (
    <Link
      href={appHref(href)}
      className="group flex min-w-0 items-start gap-3 rounded-xl border border-ink-200 bg-white p-4 shadow-xs transition-shadow hover:border-ink-300 hover:shadow-md"
      title={kind === "balance" ? `${label} — balance as of the date shown` : `${label} — total for the period`}
    >
      <span className={cn("flex size-12 shrink-0 items-center justify-center rounded-xl", TONE[tone])}>
        <Icon className="size-6" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5 text-sm font-medium text-ink-700">
          {label}
          <span className="sr-only">{kind === "balance" ? "(balance)" : "(for the period)"}</span>
        </span>
        <span className="mt-0.5 block truncate text-xl font-bold text-ink-900 xl:text-[1.375rem]">{value}</span>
        <span className="mt-1 block">{footer}</span>
      </span>
    </Link>
  );
}

export function Panel({
  title,
  icon: Icon,
  action,
  className,
  children,
}: {
  title: React.ReactNode;
  icon?: IconComponent;
  action?: { label: string; href: string } | null;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section className={cn("flex min-w-0 flex-col rounded-xl border border-ink-200 bg-white shadow-xs", className)}>
      <header className="flex items-center justify-between gap-3 px-5 pt-4 pb-2">
        <h2 className="flex items-center gap-2 text-lg font-bold text-ink-900">
          {Icon ? <Icon className="size-5 text-brand-600" /> : null}
          {title}
        </h2>
        {action ? (
          <Link
            href={appHref(action.href)}
            className="flex items-center gap-1 text-sm font-semibold text-brand-700 hover:underline"
          >
            {action.label}
          </Link>
        ) : null}
      </header>
      <div className="flex min-h-0 flex-1 flex-col px-5 pb-4">{children}</div>
    </section>
  );
}

export interface DonutSegment {
  key: string;
  label: string;
  amount: DecimalString;
  /** Shown under the label, e.g. "8 invoices". */
  detail?: string;
  color: string;
  href?: string;
}

/**
 * A donut over decimal amounts. Segments and legend rows are links to the
 * filtered records. With everything at zero it draws an empty track and says so.
 */
export function Donut({
  segments,
  centre,
  centreLabel,
  ariaLabel,
  legend = "side",
}: {
  segments: DonutSegment[];
  centre: React.ReactNode;
  centreLabel: string;
  ariaLabel: string;
  legend?: "side" | "below";
}) {
  const total = sum(segments.map((segment) => segment.amount));
  const radius = 15.5;
  const circumference = 2 * Math.PI * radius;
  const lengths = segments.map((segment) => ratio(segment.amount, total) * circumference);
  const arcs = segments.map((segment, index) => ({
    segment,
    length: lengths[index] ?? 0,
    offset: lengths.slice(0, index).reduce((start, length) => start + length, 0),
  }));

  return (
    <div className={cn("flex items-center gap-5", legend === "below" && "flex-col")}>
      <div className="relative size-40 shrink-0">
        <svg viewBox="0 0 40 40" className="size-full -rotate-90" role="img" aria-label={ariaLabel}>
          <circle cx="20" cy="20" r={radius} fill="none" stroke="var(--color-chart-track)" strokeWidth="5" />
          {arcs.map(({ segment, length, offset: start }) =>
            length > 0 ? (
              <circle
                key={segment.key}
                cx="20"
                cy="20"
                r={radius}
                fill="none"
                stroke={segment.color}
                strokeWidth="5"
                strokeDasharray={`${length} ${circumference - length}`}
                strokeDashoffset={-start}
              />
            ) : null,
          )}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="text-lg font-bold text-ink-900">{centre}</span>
          <span className="text-xs text-ink-600">{centreLabel}</span>
        </div>
      </div>
      <ul className="flex min-w-0 flex-1 flex-col gap-3">
        {segments.map((segment) => {
          const body = (
            <>
              <span aria-hidden="true" className="mt-1.5 size-3 shrink-0 rounded-full" style={{ background: segment.color }} />
              <span className="min-w-0">
                <span className="block text-[0.9375rem] font-bold text-ink-900">
                  <Money value={segment.amount} />
                </span>
                <span className="block text-sm text-ink-600">
                  {segment.label}
                  {segment.detail ? ` (${segment.detail})` : ""}
                </span>
              </span>
            </>
          );
          return (
            <li key={segment.key}>
              {segment.href ? (
                <Link href={appHref(segment.href)} className="flex items-start gap-2.5 rounded-md hover:bg-ink-50">
                  {body}
                </Link>
              ) : (
                <span className="flex items-start gap-2.5">{body}</span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function QuickAction({
  label,
  href,
  icon: Icon,
  tone,
}: {
  label: string;
  href: string;
  icon: IconComponent;
  tone: Tone;
}) {
  return (
    <Link
      href={appHref(href)}
      className={cn(
        "flex min-h-24 flex-col items-center justify-center gap-2 rounded-xl px-2 py-3 text-center text-sm font-semibold text-ink-800 transition-transform hover:-translate-y-0.5 hover:shadow-sm",
        TONE[tone].split(" ")[0],
      )}
    >
      <Icon className={cn("size-7", TONE[tone].split(" ")[1])} />
      {label}
    </Link>
  );
}

const STATE_META: Record<PaymentState, { label: string; className: string }> = {
  paid: { label: "Paid", className: "bg-success-50 text-success-700" },
  part_paid: { label: "Part-Paid", className: "bg-info-50 text-info-700" },
  unpaid: { label: "Unpaid", className: "bg-warning-50 text-warning-700" },
  overdue: { label: "Overdue", className: "bg-danger-50 text-danger-700" },
};

export const PAYMENT_STATE_LABEL: Record<PaymentState, string> = {
  paid: STATE_META.paid.label,
  part_paid: STATE_META.part_paid.label,
  unpaid: STATE_META.unpaid.label,
  overdue: STATE_META.overdue.label,
};

export function PaymentStateBadge({ state }: { state: PaymentState }) {
  const meta = STATE_META[state];
  return (
    <span className={cn("inline-flex rounded-md px-2.5 py-1 text-xs font-semibold", meta.className)}>{meta.label}</span>
  );
}

export function PanelMessage({ children }: { children: React.ReactNode }) {
  return <p className="flex flex-1 items-center justify-center py-6 text-center text-sm text-ink-500">{children}</p>;
}
