"use client";

import * as React from "react";
import { cn } from "@/lib/cn";
import type { DecimalString } from "@/lib/api/types";
import { formatCompactMoney, formatMoney, ratio } from "@/lib/money";
import { useFormatSettings } from "@/components/providers/org-provider";
import { niceScale } from "./chart-scale";

/**
 * A monthly chart: grouped bars, optionally one series drawn as a line (Sales
 * Trend's collections). Hover or focus a month for its figures; each month is
 * a link to the report behind it when `href` is given.
 *
 * Geometry is the only thing computed here (`ratio`); every number shown is
 * the backend's decimal string, formatted by lib/money.
 */

export interface TrendSeries {
  key: string;
  label: string;
  /** A CSS colour — a token reference such as var(--color-chart-sales). */
  color: string;
  kind: "bar" | "line";
}

export interface TrendPoint {
  label: string;
  /** The full name shown in the tooltip, e.g. "April 2026". */
  title: string;
  values: Record<string, DecimalString | null>;
  href?: string;
}

const WIDTH = 640;
const HEIGHT = 230;
const LEFT = 52;
const RIGHT = 8;
const TOP = 10;
const BOTTOM = 26;

export function TrendChart({
  series,
  points,
  ariaLabel,
}: {
  series: TrendSeries[];
  points: TrendPoint[];
  ariaLabel: string;
}) {
  const settings = useFormatSettings();
  const [active, setActive] = React.useState<number | null>(null);
  const ticks = niceScale(points.flatMap((point) => series.map((s) => point.values[s.key] ?? null)));
  const top = ticks[ticks.length - 1] ?? "1";
  const plotWidth = WIDTH - LEFT - RIGHT;
  const plotHeight = HEIGHT - TOP - BOTTOM;
  const slot = plotWidth / Math.max(points.length, 1);
  const bars = series.filter((s) => s.kind === "bar");
  const lines = series.filter((s) => s.kind === "line");
  const barWidth = Math.min(22, (slot * 0.62) / Math.max(bars.length, 1));
  const y = (value: DecimalString | null) => TOP + plotHeight - ratio(value ?? "0", top) * plotHeight;
  const centre = (index: number) => LEFT + slot * index + slot / 2;
  const compact = (value: DecimalString) => formatCompactMoney(value, { currency: settings.currency, locale: settings.locale });
  const full = (value: DecimalString | null) =>
    value === null ? "—" : formatMoney(value, { currency: settings.currency, locale: settings.locale });

  const activePoint = active !== null ? points[active] : undefined;

  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        className="h-auto w-full overflow-visible"
        role="img"
        aria-label={ariaLabel}
        onMouseLeave={() => setActive(null)}
      >
        {ticks.map((tick) => (
          <g key={tick}>
            <line x1={LEFT} x2={WIDTH - RIGHT} y1={y(tick)} y2={y(tick)} stroke="var(--color-chart-track)" />
            <text
              x={LEFT - 8}
              y={y(tick)}
              textAnchor="end"
              dominantBaseline="middle"
              className="fill-ink-500 text-[12px] tabular"
            >
              {compact(tick)}
            </text>
          </g>
        ))}

        {points.map((point, index) => {
          const groupLeft = centre(index) - (barWidth * bars.length) / 2;
          const body = (
            <>
              <rect
                x={LEFT + slot * index}
                y={TOP}
                width={slot}
                height={plotHeight}
                className={cn("fill-transparent", active === index && "fill-ink-100/60")}
              />
              {bars.map((s, barIndex) => {
                const value = point.values[s.key] ?? null;
                const barTop = y(value);
                return (
                  <rect
                    key={s.key}
                    x={groupLeft + barWidth * barIndex + 1}
                    y={barTop}
                    width={Math.max(barWidth - 2, 1)}
                    height={Math.max(TOP + plotHeight - barTop, 0)}
                    rx={2.5}
                    fill={s.color}
                  />
                );
              })}
              <text
                x={centre(index)}
                y={HEIGHT - 8}
                textAnchor="middle"
                className={cn("text-[12.5px]", active === index ? "fill-ink-900 font-semibold" : "fill-ink-600")}
              >
                {point.label}
              </text>
            </>
          );
          const label = `${point.title}: ${series.map((s) => `${s.label} ${full(point.values[s.key] ?? null)}`).join(", ")}`;
          return point.href ? (
            <a
              key={point.title}
              href={point.href}
              aria-label={label}
              onMouseEnter={() => setActive(index)}
              onFocus={() => setActive(index)}
              onBlur={() => setActive(null)}
              className="cursor-pointer outline-none"
            >
              {body}
            </a>
          ) : (
            <g
              key={point.title}
              aria-label={label}
              onMouseEnter={() => setActive(index)}
            >
              {body}
            </g>
          );
        })}

        {lines.map((s) => {
          const path = points
            .map((point, index) => `${index === 0 ? "M" : "L"}${centre(index)},${y(point.values[s.key] ?? null)}`)
            .join(" ");
          return (
            <g key={s.key} pointerEvents="none">
              <path d={path} fill="none" stroke={s.color} strokeWidth={2.25} strokeLinejoin="round" />
              {points.map((point, index) => (
                <circle
                  key={point.title}
                  cx={centre(index)}
                  cy={y(point.values[s.key] ?? null)}
                  r={active === index ? 4.5 : 3.5}
                  fill="var(--color-white)"
                  stroke={s.color}
                  strokeWidth={2}
                />
              ))}
            </g>
          );
        })}
      </svg>

      {activePoint && active !== null ? (
        <div
          role="status"
          className="pointer-events-none absolute top-1 z-10 min-w-40 -translate-x-1/2 rounded-lg border border-ink-200 bg-white px-3 py-2 text-xs shadow-overlay"
          style={{ left: `${Math.min(Math.max((centre(active) / WIDTH) * 100, 14), 86)}%` }}
        >
          <p className="mb-1 font-semibold text-ink-900">{activePoint.title}</p>
          {series.map((s) => (
            <p key={s.key} className="flex items-center justify-between gap-4">
              <span className="flex items-center gap-1.5 text-ink-600">
                <span aria-hidden="true" className="size-2 rounded-full" style={{ background: s.color }} />
                {s.label}
              </span>
              <span className="tabular font-medium text-ink-900">{full(activePoint.values[s.key] ?? null)}</span>
            </p>
          ))}
          {activePoint.href ? <p className="mt-1 text-2xs text-ink-500">Click to open the report</p> : null}
        </div>
      ) : null}
    </div>
  );
}

export function ChartLegend({ series }: { series: TrendSeries[] }) {
  return (
    <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-ink-700">
      {series.map((s) => (
        <li key={s.key} className="flex items-center gap-1.5">
          <span aria-hidden="true" className="size-2.5 rounded-full" style={{ background: s.color }} />
          {s.label}
        </li>
      ))}
    </ul>
  );
}
