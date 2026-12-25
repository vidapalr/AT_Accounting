/**
 * Set-off maths (pure, no database). Money is integer paise.
 * A set-off cancels an amount owed to us against an amount we owe, bill by bill.
 */

export type DueBill = { id: number; date: string; due: bigint };
export type Share = { id: number; amount: bigint };

/** Spread `amount` over the bills, oldest first. Returns null if the bills cannot take that much. */
export function spreadOldestFirst(bills: DueBill[], amount: bigint): Share[] | null {
  if (amount <= 0n) return null;
  let left = amount;
  const shares: Share[] = [];
  for (const b of [...bills].sort((a, c) => a.date.localeCompare(c.date) || a.id - c.id)) {
    if (left === 0n) break;
    if (b.due <= 0n) continue;
    const take = left < b.due ? left : b.due;
    shares.push({ id: b.id, amount: take });
    left -= take;
  }
  return left === 0n ? shares : null;
}

export const totalDue = (bills: DueBill[]): bigint =>
  bills.reduce((s, b) => (b.due > 0n ? s + b.due : s), 0n);

/** The most that can be cancelled: the smaller of the two sides. */
export function maxSetoff(theyOweUs: bigint, weOweThem: bigint): bigint {
  const a = theyOweUs > 0n ? theyOweUs : 0n;
  const b = weOweThem > 0n ? weOweThem : 0n;
  return a < b ? a : b;
}

/** One-line wording for both pages. `net` > 0 means they owe us more. */
export function netSentence(theyOweUs: bigint, weOweThem: bigint, fmt: (p: bigint) => string): string {
  const net = theyOweUs - weOweThem;
  const tail =
    net > 0n ? `Net: they owe us ${fmt(net)}.`
    : net < 0n ? `Net: we owe them ${fmt(-net)}.`
    : "Net: nothing either way.";
  // 25 Dec 2026 (review D37): either side can be below zero once credit and returns are taken off.
  const them = theyOweUs < 0n ? `we hold ${fmt(-theyOweUs)} of their credit` : `they owe us ${fmt(theyOweUs)}`;
  const us = weOweThem < 0n ? `they owe us ${fmt(-weOweThem)} as a supplier` : `we owe them ${fmt(weOweThem)}`;
  return `${them.charAt(0).toUpperCase()}${them.slice(1)}, ${us}. ${tail}`;
}

/**
 * For a person who is both customer and supplier: how much of each unpaid bill is covered by what we owe them,
 * oldest bill first. A covered bill is still unpaid until a set-off is recorded, but they do not owe us that money.
 */
export function coveredByWhatWeOwe(bills: DueBill[], weOweThem: bigint): Map<number, bigint> {
  const out = new Map<number, bigint>();
  const amount = maxSetoff(totalDue(bills), weOweThem);
  for (const s of spreadOldestFirst(bills, amount) ?? []) out.set(s.id, s.amount);
  return out;
}
