/**
 * Selling price bands, worked out from the cost: pure, money in paise.
 * The same factors as stock transfers use (cost + 1% handling, then the company's minimum and maximum markups,
 * +30% and +100% unless changed on Products > Selling prices).
 * The price typed at buying always fits inside the band: if it is below the minimum, the minimum
 * comes down to it; if it is above the maximum, the maximum goes up to it.
 */
export const BAND = { handling: 101n, min: 130n, max: 200n } as const;

const roundDiv = (n: bigint, d: bigint) => (n + d / 2n) / d;

/** Rounding steps a company can choose for worked-out prices (Products > Selling prices). 0 = no rounding. */
export const ROUND_STEPS = [0, 1, 5, 10] as const;
export const DEFAULT_ROUND_STEP = 5;

/** The company's step from its setting text ("" = the default Rs 5). */
export function roundStepFrom(setting: string): number {
  const n = Number(setting);
  return setting !== "" && (ROUND_STEPS as readonly number[]).includes(n) ? n : DEFAULT_ROUND_STEP;
}

/** Up to the next whole step of rupees (161.70 -> 165 with step 5), so a worked-out price never drops below its rule. */
export function roundUpPrice(paise: bigint, stepRupees: number): bigint {
  if (!stepRupees || paise <= 0n) return paise;
  const step = BigInt(stepRupees) * 100n;
  return ((paise + step - 1n) / step) * step;
}

/** The company's markups in whole percent (Products > Selling prices); default +30% minimum, +100% maximum. */
export type Markups = { minPct: number; maxPct: number };
export const DEFAULT_MARKUPS: Markups = { minPct: 30, maxPct: 100 };
export const MAX_MARKUP_PCT = 1000;

/** Markups from setting texts; anything unusable falls back to the default, and the minimum never passes the maximum. */
export function markupsFrom(minText: string, maxText: string): Markups {
  const ok = (t: string) => /^\d{1,4}$/.test(t.trim()) && Number(t) <= MAX_MARKUP_PCT;
  const minPct = ok(minText) ? Number(minText) : DEFAULT_MARKUPS.minPct;
  const maxPct = ok(maxText) ? Number(maxText) : DEFAULT_MARKUPS.maxPct;
  return minPct <= maxPct ? { minPct, maxPct } : DEFAULT_MARKUPS;
}

/** Checks markups typed on the form; a plain-words problem, or null when fine. */
export function markupProblem(minText: string, maxText: string): string | null {
  const ok = (t: string) => /^\d{1,4}$/.test(t.trim()) && Number(t) <= MAX_MARKUP_PCT;
  if (!ok(minText) || !ok(maxText)) return `Type whole percentages from 0 to ${MAX_MARKUP_PCT}, like 30 and 100.`;
  if (Number(minText) > Number(maxText)) return "The minimum percentage cannot be more than the maximum.";
  return null;
}

/** Minimum and maximum worked out from the cost (with 1% handling) and the company's markups, rounded up to the step. */
export function autoBand(costPaise: bigint, stepRupees: number = DEFAULT_ROUND_STEP, markups: Markups = DEFAULT_MARKUPS): { min: bigint; max: bigint } {
  const withHandling = costPaise * BAND.handling;
  return {
    min: roundUpPrice(roundDiv(withHandling * BigInt(100 + markups.minPct), 10000n), stepRupees),
    max: roundUpPrice(roundDiv(withHandling * BigInt(100 + markups.maxPct), 10000n), stepRupees),
  };
}

export function priceBand(costPaise: bigint, pricePaise: bigint, stepRupees: number = DEFAULT_ROUND_STEP, markups: Markups = DEFAULT_MARKUPS): { min: bigint; max: bigint; usual: bigint } {
  let { min, max } = autoBand(costPaise, stepRupees, markups);
  if (pricePaise < min) min = pricePaise;
  if (pricePaise > max) max = pricePaise;
  return { min, max, usual: pricePaise };
}

/** Unit cost with 4 decimals ("650.5000") to paise, rounded. */
export function cost4ToPaise(unitCost: string): bigint {
  const [w, f = ""] = unitCost.split(".");
  const scaled = BigInt(w) * 10000n + BigInt(f.padEnd(4, "0").slice(0, 4));
  return roundDiv(scaled, 100n);
}

/** Average unit cost (value / quantity, as database decimals) in paise, rounded; null when there is no cost. */
export function averageCostPaise(value: string, quantity: string): bigint | null {
  const v = Number(value), q = Number(quantity);
  if (!(v > 0) || !(q > 0)) return null;
  return BigInt(Math.round((v / q) * 100));
}

export const rupeesText = (p: bigint) => `${p / 100n}.${String(p % 100n).padStart(2, "0")}`;
