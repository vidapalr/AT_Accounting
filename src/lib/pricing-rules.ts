/**
 * Selling price bands, worked out from the cost: pure, money in paise.
 * The same factors as stock transfers use (cost + 1% handling, then +30% minimum, +100% maximum).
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

/** Minimum (+30%) and maximum (+100%) worked out from the cost (with 1% handling), rounded up to the step. */
export function autoBand(costPaise: bigint, stepRupees: number = DEFAULT_ROUND_STEP): { min: bigint; max: bigint } {
  return {
    min: roundUpPrice(roundDiv(costPaise * BAND.handling * BAND.min, 10000n), stepRupees),
    max: roundUpPrice(roundDiv(costPaise * BAND.handling * BAND.max, 10000n), stepRupees),
  };
}

export function priceBand(costPaise: bigint, pricePaise: bigint, stepRupees: number = DEFAULT_ROUND_STEP): { min: bigint; max: bigint; usual: bigint } {
  let { min, max } = autoBand(costPaise, stepRupees);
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
