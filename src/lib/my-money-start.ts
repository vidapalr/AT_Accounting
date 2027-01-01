/**
 * Author: Ravi Shanker Vidapalapati
 * Created (21 Dec 2026, tracker 1.77, owner 19 Dec 20:50 "i will update the daily transactions so that we can keep
 * adding from Jan 1 2027"): the clean start of My money. Pure rules, money in paise (bigint), no database.
 *
 * On the morning of the start date the owner types each account's real balance (a card: what is owed). What My money
 * has for that morning is every line dated before the start. The difference becomes one line dated the day before
 * the start (ADJUST_IN or ADJUST_OUT), so the statement opens the start date exactly at the real balance. Nothing
 * already recorded is changed. From then on, entries dated before the start are refused.
 */

/** The balance the owner typed, as My money keeps it: a card's "owed" is below zero. */
export function typedBalance(kind: string, typed: bigint): bigint {
  return kind === "CREDIT_CARD" ? -typed : typed;
}

/** The one correcting line needed, or null when My money already agrees. */
export function startCorrection(found: bigint, wanted: bigint): { kind: "ADJUST_IN" | "ADJUST_OUT"; amount: bigint } | null {
  if (found === wanted) return null;
  return wanted > found ? { kind: "ADJUST_IN", amount: wanted - found } : { kind: "ADJUST_OUT", amount: found - wanted };
}

/** The day before an ISO date (the correcting line's date, so it closes the old year). */
export function dayBefore(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** 2027-01-01 as "1 Jan 2027", for messages. */
export const shortDate = (iso: string) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;

/** Why an entry date cannot be used, or null. Before the start date: refused (the start line itself is made by the start step). */
export function startDateProblem(entryDate: string, startDate: string | null): string | null {
  if (!startDate || entryDate >= startDate) return null;
  return `My money starts on ${shortDate(startDate)}. An entry dated ${shortDate(entryDate)} is before that, so it is not added. Use a date from ${shortDate(startDate)}, or change the start date on the Overview tab.`;
}

/**
 * The balance on the morning of `startDate`: the opening figure plus every line dated before it. As everywhere in My
 * money (personal-money-data.ts), the opening figure always counts, whatever its date.
 */
export function balanceBefore(opening: bigint, lines: ReadonlyArray<{ date: string; amount: bigint }>, startDate: string): bigint {
  return lines.reduce((t, l) => (l.date < startDate ? t + l.amount : t), opening);
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (1 Jan 2027, owner 1 Jan 13:40): the start step is finished when the start morning has come, every account
 * has its balance for that morning (or was opened after it), and nothing dated before the start has changed since.
 * Then the Overview shows one line instead of the boxes. No rows (no accounts) is not finished.
 */
export function startFinished(start: string | null, today: string, rows: Array<{ typed: bigint | null; openedAfter: boolean; drift: boolean }>): boolean {
  if (start === null || today < start || rows.length === 0) return false;
  return rows.every((r) => (r.typed !== null || r.openedAfter) && !r.drift);
}
