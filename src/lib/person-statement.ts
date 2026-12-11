/**
 * Passbook statement of one person's money (owner, 11 Dec 2026): every date money came in, was paid back or
 * profit was paid, with the balance still in after each line, like a bank passbook. Pure.
 *
 * - Balance = money put in − money paid back. Profit paid is listed on its own column and does not change it.
 * - With a "from" date, everything before it is one opening line ("Brought forward").
 * - Lines on the same day keep the order: money in, then paid back, then profit.
 */
import type { Movement } from "./capital-by-place.ts";

export type PassLine = {
  date: string;
  what: string;
  place: string;
  ref: string;
  paidTo: string | null;
  transferNo: string | null;
  putIn: bigint;
  back: bigint;
  profit: bigint;
  balance: bigint;
};

export type Passbook = { opening: bigint; lines: PassLine[]; putIn: bigint; back: bigint; profit: bigint; closing: bigint };

const ORDER = { IN: 0, BACK: 1, PROFIT: 2 } as const;

export function passbook(movements: Movement[], placeOf: (m: Movement) => string, range: { from?: string; to?: string } = {}): Passbook {
  const list = movements
    .filter((m) => m.amount > 0n && (!range.to || m.date <= range.to))
    .sort((a, b) => a.date.localeCompare(b.date) || ORDER[a.kind] - ORDER[b.kind] || a.ref.localeCompare(b.ref));
  let balance = 0n;
  let opening = 0n;
  const lines: PassLine[] = [];
  let putIn = 0n, back = 0n, profit = 0n;
  for (const m of list) {
    const delta = m.kind === "IN" ? m.amount : m.kind === "BACK" ? -m.amount : 0n;
    balance += delta;
    if (range.from && m.date < range.from) { opening = balance; continue; }
    if (m.kind === "IN") putIn += m.amount;
    else if (m.kind === "BACK") back += m.amount;
    else profit += m.amount;
    lines.push({
      date: m.date, what: m.source, place: placeOf(m), ref: m.ref, paidTo: m.paidTo ?? null, transferNo: m.transferNo ?? null,
      putIn: m.kind === "IN" ? m.amount : 0n, back: m.kind === "BACK" ? m.amount : 0n, profit: m.kind === "PROFIT" ? m.amount : 0n, balance,
    });
  }
  return { opening, lines, putIn, back, profit, closing: balance };
}

export type TransferPart = { what: string; ref: string; amount: bigint };
export type Transfer = { transferNo: string; date: string; paidTo: string | null; total: bigint; parts: TransferPart[] };

/** Payments that went out in one bank transfer, grouped by their transfer number (both roles of the person). */
export function transfers(parts: { transferNo: string | null; date: string; paidTo: string | null; what: string; ref: string; amount: bigint }[]): Transfer[] {
  const map = new Map<string, Transfer>();
  for (const p of parts) {
    if (!p.transferNo || p.amount <= 0n) continue;
    const t = map.get(p.transferNo) ?? { transferNo: p.transferNo, date: p.date, paidTo: p.paidTo, total: 0n, parts: [] };
    t.total += p.amount;
    t.parts.push({ what: p.what, ref: p.ref, amount: p.amount });
    if (!t.paidTo && p.paidTo) t.paidTo = p.paidTo;
    map.set(p.transferNo, t);
  }
  return [...map.values()].sort((a, b) => b.date.localeCompare(a.date) || b.transferNo.localeCompare(a.transferNo));
}

/** "Axis Bank", "1234" -> "Axis Bank ••1234". */
export function accountLabel(bank: string | null, last4: string | null): string {
  return `${bank ?? "Bank"}${last4 ? ` ••${last4}` : ""}`;
}
