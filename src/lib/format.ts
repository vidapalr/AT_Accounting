/**
 * Number and date formats used across screens and messages. One place, so every screen shows money
 * the same way. Money in the books stays exact (paise); these are for display only.
 */

/** ₹12,345.50 */
export const inr2 = (n: number): string => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** ₹12,346 */
export const inr0 = (n: number): string => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;

export { todayInIndia } from "./reports/money.ts";

/** The date n days before today in India, YYYY-MM-DD (for default "from" dates on report screens). */
export const daysAgoInIndia = (n: number): string => new Date(Date.now() + 5.5 * 3600 * 1000 - n * 86400000).toISOString().slice(0, 10);

/** Milliseconds now. Screens use this instead of Date.now() so rendering stays a plain read of the request time. */
export const requestTimeMs = (): number => Date.now();

/** 2026-12-02 → 02-12-2026 (the way dates are shown on screens and slips). */
export const dmy = (iso: string): string => (/^\d{4}-\d{2}-\d{2}/.test(iso) ? `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}` : iso);

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (21 Dec 2026, all purchases list): exact paise as rupees with Indian grouping, "₹1,23,456.50"; minus
 * sign kept. Before: pages wrote their own copy of this line. Now: shared, so every list shows money the same way.
 */
export const inrPaise = (p: bigint): string => {
  const neg = p < 0n; const a = neg ? -p : p;
  return `${neg ? "-" : ""}₹${(a / 100n).toLocaleString("en-IN")}.${String(a % 100n).padStart(2, "0")}`;
};
