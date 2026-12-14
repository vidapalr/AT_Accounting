/**
 * Author: Ravi Shanker Vidapalapati
 * Created (14 Dec 2026, tracker 1.55, review findings 10 and 11): long lists never stop quietly.
 * Before: lists such as Deals (400), Low stock (300) and unmatched bank lines (300) showed only the first rows
 * with no word that more existed, so a person could think the list was complete. Now: the page reads one row more
 * than it shows; when that row exists it says so (ListCapNotice), and the person narrows the list. Pure.
 */

/** Read `cap + 1` rows, then pass them here: the rows to show and whether there were more. */
export function capRows<T>(rows: T[], cap: number): { rows: T[]; more: boolean } {
  return rows.length > cap ? { rows: rows.slice(0, cap), more: true } : { rows, more: false };
}
