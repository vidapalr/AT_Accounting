/**
 * Counting a stock move as it arrives (pure; quantities in thousandths so metres and pieces both work).
 * Fine + damaged can never be more than was sent; the rest is missing.
 */
export type LineCount = { sent: bigint; fine: bigint; damaged: bigint };

export const toMilli = (v: string | number): bigint | null => {
  const s = String(v).trim();
  if (!/^\d{1,9}(\.\d{1,3})?$/.test(s)) return null;
  const [w, f = ""] = s.split(".");
  return BigInt(w) * 1000n + BigInt((f + "000").slice(0, 3));
};
export const fromMilli = (m: bigint): string => {
  const w = m / 1000n, f = m % 1000n;
  return f === 0n ? String(w) : `${w}.${String(f).padStart(3, "0").replace(/0+$/, "")}`;
};

export function checkCount(c: LineCount): { ok: true; arrived: bigint; missing: bigint } | { ok: false; error: string } {
  if (c.fine < 0n || c.damaged < 0n) return { ok: false, error: "Counts cannot be below zero." };
  const arrived = c.fine + c.damaged;
  if (arrived > c.sent) return { ok: false, error: "More counted than was sent." };
  return { ok: true, arrived, missing: c.sent - arrived };
}

/** Cost of part of a line, at the cost it left at (the whole line keeps its exact total). */
export function partCost(unitCost: number, lineTotal: number, sent: bigint, part: bigint): string {
  if (part === sent) return lineTotal.toFixed(2);
  return ((unitCost * Number(part)) / 1000).toFixed(2);
}
