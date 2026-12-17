/**
 * Cash handed over on any payment (owner, 4 Dec 2026): bills, refunds, expenses, supplier payments, advances.
 * Pure rules, so the phone app can use them too. Money in paise.
 *
 * IN  (we receive A): the person gives notes/coins; we give back change in notes/coins, and/or by UPI from a bank.
 *     given - back - online = A. Online change means the drawer keeps the extra and the bank pays it (BANK_TO_CASH).
 * OUT (we pay A): we give notes/coins; the person gives change back in notes/coins, and/or by UPI to our bank.
 *     given - back - online = A. Online change means the drawer gave the extra and the bank got it (CASH_TO_BANK).
 * Counting notes is optional; change by UPI needs the notes so the drawer stays right.
 */
import { cleanNotes, notesValue, type NoteCounts } from "./cash-notes.ts";

export type Direction = "IN" | "OUT";
export type Handover = {
  given: NoteCounts; givenCoins: number; back: NoteCounts; backCoins: number;
  onlinePaise: bigint; onlineBankId: number | null;
};
export type HandoverResult =
  | { kind: "NONE" }
  | { kind: "OK"; intoDrawer: NoteCounts; outOfDrawer: NoteCounts; coinsIn: number; coinsOut: number; online: { paise: bigint; bankId: number; direction: "CASH_TO_BANK" | "BANK_TO_CASH" } | null }
  | { kind: "ERROR"; reason: string };

const rupees = (p: bigint) => `Rs ${(Number(p) / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

/** Reads the hidden "cash_notes" field the counter fills in. Anything unreadable counts as nothing entered. */
export function parseHandover(json: string): Handover | null {
  if (!json || !json.trim()) return null;
  let raw: Record<string, unknown>;
  try { raw = JSON.parse(json) as Record<string, unknown>; } catch { return null; }
  const coins = (v: unknown) => { const n = Math.floor(Number(v ?? 0)); return Number.isFinite(n) && n > 0 && n <= 100000 ? n : 0; };
  const onlineRs = Number(raw.onlineRs ?? 0);
  const bank = Number(raw.onlineBankId ?? 0);
  return {
    given: cleanNotes(raw.given), givenCoins: coins(raw.givenCoins), back: cleanNotes(raw.back), backCoins: coins(raw.backCoins),
    onlinePaise: Number.isFinite(onlineRs) && onlineRs > 0 && onlineRs <= 10000000 ? BigInt(Math.round(onlineRs * 100)) : 0n,
    onlineBankId: Number.isInteger(bank) && bank > 0 ? bank : null,
  };
}

/** Checks a handover against the amount of the payment; tells the drawer what moved. */
export function checkHandover(h: Handover | null, direction: Direction, amountPaise: bigint): HandoverResult {
  if (!h) return { kind: "NONE" };
  const given = BigInt(notesValue(h.given) + h.givenCoins) * 100n;
  const back = BigInt(notesValue(h.back) + h.backCoins) * 100n;
  if (given === 0n && back === 0n && h.onlinePaise === 0n) return { kind: "NONE" };
  if (given === 0n) return { kind: "ERROR", reason: direction === "IN" ? "Count the notes the person gave first." : "Count the notes you gave first." };
  if (h.onlinePaise > 0n && !h.onlineBankId) return { kind: "ERROR", reason: "Choose the bank or UPI account the change went through." };
  const net = given - back - h.onlinePaise;
  if (net !== amountPaise) {
    const diff = net - amountPaise;
    return { kind: "ERROR", reason: diff > 0n
      ? `The notes come to ${rupees(diff)} more than the amount. Note the change given back (in notes or by UPI).`
      : `The notes come to ${rupees(-diff)} less than the amount. Check the notes and coins.` };
  }
  const online = h.onlinePaise > 0n ? { paise: h.onlinePaise, bankId: h.onlineBankId!, direction: direction === "IN" ? "BANK_TO_CASH" as const : "CASH_TO_BANK" as const } : null;
  return direction === "IN"
    ? { kind: "OK", intoDrawer: h.given, outOfDrawer: h.back, coinsIn: h.givenCoins, coinsOut: h.backCoins, online }
    : { kind: "OK", intoDrawer: h.back, outOfDrawer: h.given, coinsIn: h.backCoins, coinsOut: h.givenCoins, online };
}

/** What the drawer really moved (notes and coins), signed: + in, - out. For closing the day. */
export function drawerChangePaise(r: HandoverResult): bigint {
  if (r.kind !== "OK") return 0n;
  return BigInt(notesValue(r.intoDrawer) + r.coinsIn - notesValue(r.outOfDrawer) - r.coinsOut) * 100n;
}

/**
 * SQL condition: a change-by-UPI move counts only while the payment it belongs to stands. A cancelled bill, a voided
 * refund, expense or supplier payment takes its change move with it (in the drawer count and in the books, where the
 * posted entry then shows up as "record cancelled after posting" and is reversed like any other).
 * Staff advances have no cancel, so they always stand.
 */
export function liveChangeSql(alias: string): string {
  const a = alias;
  return `(${a}.status = 'RECORDED' AND CASE ${a}.source_type
    WHEN 'SALE' THEN EXISTS (SELECT 1 FROM acct_sales_headers x WHERE x.id = ${a}.source_id AND x.status <> 'VOID')
    WHEN 'SALE_PAYMENT' THEN EXISTS (SELECT 1 FROM acct_sales_headers x WHERE x.id = ${a}.source_id AND x.status <> 'VOID')
    WHEN 'SALE_REFUND' THEN EXISTS (SELECT 1 FROM acct_sales_refunds x WHERE x.id = ${a}.source_id AND x.status <> 'VOID')
    WHEN 'EXPENSE' THEN EXISTS (SELECT 1 FROM acct_expenses x WHERE x.id = ${a}.source_id AND x.status <> 'VOID')
    WHEN 'EXPENSE_PAYMENT' THEN EXISTS (SELECT 1 FROM acct_expense_payments x WHERE x.id = ${a}.source_id AND x.status <> 'VOID')
    WHEN 'SUPPLIER_PAYMENT' THEN EXISTS (SELECT 1 FROM acct_purchase_payments x WHERE x.id = ${a}.source_id AND x.status <> 'VOID')
    ELSE TRUE END)`;
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (17 Dec 2026, tracker 1.70, review D17 "expense payments with UPI change can leave the drawer negative"):
 * the cash that physically leaves the drawer on a payment OUT, for the drawer check.
 * Actual cash leaving the drawer = notes and coins handed over − notes and coins given back. When the person sends
 * part of the change back by UPI, that part goes to the bank, not back into the drawer, so the drawer loses the
 * amount PLUS the online change (₹500 handed over for a ₹400 bill with ₹100 back by UPI: ₹500 leaves the drawer).
 * No notes counted: the amount itself. Notes that do not add up: the amount (the save refuses them separately).
 */
export function cashLeavingDrawerPaise(json: string | null | undefined, amountPaise: bigint): { totalPaise: bigint; onlineChangePaise: bigint } {
  const r = checkHandover(parseHandover(json ?? ""), "OUT", amountPaise);
  if (r.kind !== "OK") return { totalPaise: amountPaise, onlineChangePaise: 0n };
  const out = -drawerChangePaise(r);
  return { totalPaise: out, onlineChangePaise: r.online?.paise ?? 0n };
}
