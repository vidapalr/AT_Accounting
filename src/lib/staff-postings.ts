/**
 * Where a person works, day by day, and how their month's cost is split across branches
 * (tracker 1.25, owner decisions D1 and D2). Pure: no database.
 *
 *   posting     division + branch from a date (to a date, or still open)
 *   shift move  one day at another branch, marked by the manager on the roster
 *   a day's branch = the shift move that day, otherwise the posting that day
 *   cost split  by days worked at each branch (present = 1, half day = 0.5)
 */

export type Place = { divisionId: number | null; branchId: number | null };
export type Posting = Place & { fromDate: string; toDate: string | null };
export type ShiftMove = { date: string; divisionId: number | null; branchId: number };
export type WorkDay = { date: string; status: string | null; inTime?: string | null };

/** The posting that covers a date (the latest one that started on or before it), or null. */
export function postingOn(postings: Posting[], date: string): Posting | null {
  let best: Posting | null = null;
  for (const p of postings) {
    if (p.fromDate <= date && (p.toDate === null || p.toDate >= date) && (!best || p.fromDate > best.fromDate)) best = p;
  }
  return best;
}

/** How much of a day counts as worked: present (or sent IN) 1, half day 0.5, anything else 0. */
export function workedUnits(d: WorkDay): number {
  if (d.status === "HALF_DAY") return 0.5;
  if (d.status === "PRESENT" || (d.status === null && d.inTime)) return 1;
  return 0;
}

export const placeKey = (p: Place) => `${p.divisionId ?? "-"}:${p.branchId ?? "-"}`;

/**
 * Days worked at each branch in a month. A day with no posting and no shift move goes to `fallback`
 * (the person's branch on their record).
 */
export function daysByPlace(days: WorkDay[], postings: Posting[], moves: ShiftMove[], fallback: Place): Map<string, { place: Place; days: number }> {
  const moveOn = new Map(moves.map((m) => [m.date, m]));
  const out = new Map<string, { place: Place; days: number }>();
  for (const d of days) {
    const units = workedUnits(d);
    if (units === 0) continue;
    const move = moveOn.get(d.date);
    const posting = postingOn(postings, d.date);
    const place: Place = move ? { divisionId: move.divisionId, branchId: move.branchId } : posting ? { divisionId: posting.divisionId, branchId: posting.branchId } : fallback;
    const k = placeKey(place);
    const cur = out.get(k) ?? { place, days: 0 };
    cur.days += units;
    out.set(k, cur);
  }
  return out;
}

/**
 * Split an amount (paise) by weights so the parts add up exactly: each part is rounded down, and the paise left over
 * go one by one to the largest remainders (ties: the bigger weight, then the order given).
 */
export function splitExact(total: bigint, weights: number[]): bigint[] {
  const sum = weights.reduce((t, w) => t + Math.max(0, w), 0);
  if (weights.length === 0) return [];
  if (sum <= 0) return weights.map((_, i) => (i === 0 ? total : 0n));
  // Work in whole units: weights in hundredths of a day.
  const w = weights.map((x) => BigInt(Math.round(Math.max(0, x) * 100)));
  const W = w.reduce((t, x) => t + x, 0n);
  const parts = w.map((x) => (total * x) / W);
  let left = total - parts.reduce((t, x) => t + x, 0n);
  const order = w.map((x, i) => ({ i, rem: (total * x) % W, x })).sort((a, b) => (b.rem > a.rem ? 1 : b.rem < a.rem ? -1 : b.x > a.x ? 1 : b.x < a.x ? -1 : a.i - b.i));
  for (const o of order) { if (left <= 0n) break; parts[o.i] += 1n; left -= 1n; }
  return parts;
}

/**
 * The month's cost of a person split across the places they worked. With no days worked (all leave, or nothing
 * marked), the whole cost goes to the posting on the last day of the month (or the fallback).
 */
export function costByPlace(total: bigint, days: WorkDay[], postings: Posting[], moves: ShiftMove[], fallback: Place, monthEnd: string): Array<Place & { amount: bigint; days: number }> {
  const by = [...daysByPlace(days, postings, moves, fallback).values()];
  if (by.length === 0) {
    const p = postingOn(postings, monthEnd);
    return [{ divisionId: p?.divisionId ?? fallback.divisionId, branchId: p?.branchId ?? fallback.branchId, amount: total, days: 0 }];
  }
  by.sort((a, b) => b.days - a.days);
  const parts = splitExact(total, by.map((x) => x.days));
  return by.map((x, i) => ({ ...x.place, amount: parts[i], days: x.days }));
}

/** Dates from one day to another (inclusive), at most `max` days, as YYYY-MM-DD. */
export function datesBetween(from: string, to: string, max = 31): string[] {
  const out: string[] = [];
  const d = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  while (d <= end && out.length < max) { out.push(d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() + 1); }
  return out;
}

/** The day before a date (YYYY-MM-DD). */
export function dayBefore(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/**
 * What a transfer does to the postings: the open posting ends the day before, or (from its own first day) is simply
 * changed. A transfer cannot be dated in the future, nor before the open posting began.
 */
export function planTransfer(open: Posting | null, to: Place, fromDate: string, today: string):
  | { error: string }
  | { kind: "FIRST" | "CHANGE" | "MOVE"; closeOn: string | null } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDate) || Number.isNaN(Date.parse(`${fromDate}T00:00:00Z`))) return { error: "Choose the date the move starts." };
  if (fromDate > today) return { error: "The move cannot start in the future. Do it on the day." };
  if (!open) return { kind: "FIRST", closeOn: null };
  if (placeKey(open) === placeKey(to)) return { error: "The person already works there." };
  if (fromDate < open.fromDate) return { error: `The move cannot start before ${open.fromDate}, when the person started at the present place.` };
  if (fromDate === open.fromDate) return { kind: "CHANGE", closeOn: null };
  return { kind: "MOVE", closeOn: dayBefore(fromDate) };
}
