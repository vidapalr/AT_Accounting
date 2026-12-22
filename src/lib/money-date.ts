/**
 * Author: Ravi Shanker Vidapalapati
 * Created (17 Dec 2026, tracker 1.70, review D17 "future-dated expense payments can bypass cash availability"): the
 * one date rule for money recorded as already paid or received. Pure, so every screen, approval, draft and the phone
 * app use the same words.
 * Before: Owner money, cash deposits, closings, returns, refunds and tax refused a future date, but expense payments,
 * supplier payments, bills, credit, investor money, GST, salaries, advances and set-offs did not; and the cash check
 * reads the drawer only up to today, so a payment dated tomorrow was checked against nothing after today.
 * Now: a valid calendar date, not after today (India time). A payment planned for later is not "paid".
 * Change (22 Dec 2026, tracker 1.71): a payment planned for later is saved on Due to pay (scheduled-payments.ts) and
 * paid on the day through the normal screen, dated that day; this rule is unchanged.
 */
export function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

/** null when `date` may be used for money already paid or received; otherwise the reason in plain words. */
export function paidDateProblem(date: string, today: string, what = "The payment"): string | null {
  if (!isCalendarDate(date)) return `${what} needs a valid date.`;
  if (date > today) return `${what} cannot be dated after today (${today}). Money is entered on the day it is paid or received.`;
  return null;
}
