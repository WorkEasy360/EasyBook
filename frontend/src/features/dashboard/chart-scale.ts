import type { DecimalString } from "@/lib/api/types";
import { money, toDecimalString, type Money } from "@/lib/money";

/**
 * A "nice" axis for a chart of amounts: a top value just above the largest
 * amount, split into `steps` equal ticks that land on round figures (1, 2, 2.5
 * or 5 times a power of ten). Decimal throughout — the tick values are labels.
 */
export function niceScale(values: Array<DecimalString | null | undefined>, steps = 4): DecimalString[] {
  const max = values.reduce<Money>((largest, value) => {
    const amount = money(value ?? "0");
    return amount.gt(largest) ? amount : largest;
  }, money("0"));
  if (max.lte(0)) return Array.from({ length: steps + 1 }, (_, index) => String(index));

  const rough = max.div(steps);
  const digits = rough.toFixed(0).length;
  const magnitude = money(`1e${Math.max(digits - 1, 0)}`);
  const multipliers = ["1", "2", "2.5", "5", "10"];
  let step = magnitude.times("10");
  for (const multiplier of multipliers) {
    const candidate = magnitude.times(multiplier);
    if (candidate.gte(rough)) {
      step = candidate;
      break;
    }
  }
  return Array.from({ length: steps + 1 }, (_, index) => toDecimalString(step.times(index), 2));
}
