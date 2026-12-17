import "server-only";

import type { Pool, PoolConnection } from "mysql2/promise";

import { loadCashMovements, previousClosing } from "@/lib/cash-closing";
import { cashLeavingDrawerPaise } from "@/lib/cash-handover";
import { todayInIndia } from "@/lib/format";

/** The next calendar day of an ISO date. */
function dayAfter(iso: string): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
}

/*
 * Author: Ravi Shanker Vidapalapati
 * Change (16 Dec 2026, tracker 1.70): also takes a connection, so a save reads it under the company lock.
 */
/**
 * The cash a drawer should hold on a day, as the closing screen works it out: the last count on or before that
 * day plus cash in, minus cash out since. Null when the drawer was never counted (nothing to check against).
 * Used to SHOW the figure; a save that takes cash out uses drawerCashCheck below.
 */
export async function cashInDrawer(db: Pool | PoolConnection, businessId: number, accountId: number, date: string): Promise<bigint | null> {
  const prev = await previousClosing(db, businessId, accountId, dayAfter(date));
  if (!prev) return null;
  const lines = await loadCashMovements(db, businessId, accountId, prev.date, date, prev.since);
  return lines.reduce((s, l) => s + (l.direction === "IN" ? l.amount : -l.amount), prev.counted);
}

export type DrawerCheck = { kind: "never-counted" } | { kind: "ok"; lowest: bigint; on: string };

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (16 Dec 2026, tracker 1.70, review D16e "cash availability"): how much cash may leave a drawer on `date`
 * without any day from `date` to `today` going below zero.
 * Before: the deposit checked only the cash on its own day (a backdated deposit could take cash that later entries
 * had already used), and a drawer never counted skipped the check.
 * Now: from the drawer's latest count (any day up to today), every movement up to today is added day by day, and
 * the LOWEST end-of-day balance from `date` (or the day after that count, when the count is later) to today is the
 * most that may leave. Entries dated before the count but made after it count from the start (as the closing screen
 * shows them). A drawer never counted returns "never-counted": the caller refuses, because there is nothing to check
 * the cash against. A failed read is not caught here: it stops the caller's save.
 * Call it under the company lock, so a closing, a deposit or a payment cannot change the figures meanwhile.
 */
export async function drawerCashCheck(q: Pool | PoolConnection, businessId: number, accountId: number, date: string, today: string): Promise<DrawerCheck> {
  const last = await previousClosing(q, businessId, accountId, dayAfter(today));
  if (!last) return { kind: "never-counted" };
  const lines = await loadCashMovements(q, businessId, accountId, last.date, today, last.since);
  const from = date > last.date ? date : dayAfter(last.date);
  const days = [...new Set([from, ...lines.map((l) => l.date).filter((d) => d > from)])].sort();
  let lowest: bigint | null = null;
  let on = from;
  for (const d of days) {
    const bal = lines.filter((l) => l.date <= d).reduce((s, l) => s + (l.direction === "IN" ? l.amount : -l.amount), last.counted);
    if (lowest === null || bal < lowest) { lowest = bal; on = d; }
  }
  return { kind: "ok", lowest: lowest ?? last.counted, on };
}

/** The message for a refused cash payment; null when the amount may leave the drawer. */
export function drawerCashRefusal(check: DrawerCheck, amount: bigint, drawerName: string, rupees: (p: bigint) => string): string | null {
  if (check.kind === "never-counted") {
    return `${drawerName} has never been counted, so the cash in it is not known. Count it first on Cash closing (a first count), then enter this again.`;
  }
  if (amount > check.lowest) {
    return `${drawerName} would go below zero: it should hold only ₹${rupees(check.lowest > 0n ? check.lowest : 0n)} on ${check.on}, counting every entry up to today. Enter the sales or cash received first, or check the amount and date.`;
  }
  return null;
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (17 Dec 2026, tracker 1.70, review D17): the one drawer check for a payment in cash, used by every screen
 * that pays out of a drawer with counted notes (expense, later instalment, shop spending, supplier payment, staff
 * advance, refund to a customer). Takes the company lock (harmless when the caller already holds it), works out the
 * cash that physically leaves the drawer (cashLeavingDrawerPaise: amount plus any change sent back by UPI) and checks
 * it against every day from the payment date to today. Returns the refusal in plain words, or null.
 * A future date is refused (paidDateProblem) before this is called; here it would be checked against nothing.
 */
export async function drawerCashOutProblem(conn: PoolConnection, p: { businessId: number; cashAccountId: number; date: string; amountPaise: bigint; cashNotes?: string | null }): Promise<string | null> {
  await conn.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [p.businessId]);
  const today = todayInIndia();
  if (p.date > today) return `The payment cannot be dated after today (${today}).`;
  const out = cashLeavingDrawerPaise(p.cashNotes, p.amountPaise);
  const [d] = await conn.execute<import("mysql2/promise").RowDataPacket[]>(`SELECT cash_name FROM acct_cash_accounts WHERE legal_business_id = ? AND id = ?`, [p.businessId, p.cashAccountId]);
  const name = String(d[0]?.cash_name ?? "The drawer");
  const refusal = drawerCashRefusal(await drawerCashCheck(conn, p.businessId, p.cashAccountId, p.date, today), out.totalPaise, name, rupees);
  if (refusal && out.onlineChangePaise > 0n) {
    return `${refusal} The notes handed over are ₹${rupees(out.totalPaise)}: the payment plus ₹${rupees(out.onlineChangePaise)} change sent back by UPI, which goes to the bank, not back into the drawer.`;
  }
  return refusal;
}

const rupees = (p: bigint) => { const v = p < 0n ? -p : p; return `${p < 0n ? "-" : ""}${v / 100n}.${String(v % 100n).padStart(2, "0")}`; };
