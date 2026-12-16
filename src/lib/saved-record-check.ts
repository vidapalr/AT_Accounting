/**
 * Author: Ravi Shanker Vidapalapati
 * Created (16 Dec 2026, tracker 1.70 "one-time reference on every money form"): the common rule from review D16d,
 * for any money record found again by its one-time reference: read the saved row and compare it with what the form
 * asked for, before the screen says "already saved". The same principle as payment-verify.ts (supplier and investor
 * payments) and the approval checks; this one works for any table, column by column.
 *
 * A difference (or the record cancelled, or gone) is returned as a reason; the caller shows "needs checking" and
 * never saves the form again automatically. Amounts are compared to the paisa, dates as YYYY-MM-DD, ids as numbers.
 * Table and column names come from the code, never from a form.
 */
import type { PoolConnection, RowDataPacket } from "mysql2/promise";

type Row = RowDataPacket & Record<string, unknown>;
export type SavedCheck = { ok: true; row: Row } | { ok: false; reason: string };
const IDENT = /^[a-z_][a-z0-9_]*$/;

/** One value as text the same way the database shows it: dates YYYY-MM-DD, decimals in paise, others as text. */
export function sameValue(saved: unknown, wanted: string | number | bigint | null): boolean {
  if (wanted === null) return saved === null || saved === undefined || saved === "";
  if (saved === null || saved === undefined) return false;
  const s = saved instanceof Date ? saved.toISOString().slice(0, 10) : String(saved);
  const w = String(wanted);
  const money = /^-?\d+(\.\d{1,4})?$/;
  if (money.test(s) && money.test(w)) {
    const paise = (x: string) => { const neg = x.startsWith("-"); const [a, b = ""] = x.replace("-", "").split("."); const v = BigInt(a) * 100n + BigInt((b + "00").slice(0, 2)); return neg ? -v : v; };
    return paise(s) === paise(w);
  }
  return s === w;
}

/**
 * Reads row `id` of `table` in this company and compares each column of `want`. `cancelled`: a column and the values
 * that mean the record no longer counts (for example status VOID or CANCELLED). `label` names the record in the reason.
 */
export async function checkSavedRecord(
  q: Pick<PoolConnection, "execute">, table: string, businessId: number, id: number | null,
  want: Record<string, string | number | bigint | null>, o: { label: string; cancelled?: { column: string; values: string[] }; words?: Record<string, string> },
): Promise<SavedCheck> {
  const cols = Object.keys(want);
  if (!IDENT.test(table) || cols.some((c) => !IDENT.test(c)) || (o.cancelled && !IDENT.test(o.cancelled.column))) throw new Error("checkSavedRecord: bad name");
  if (!id) return { ok: false, reason: `${o.label}: the earlier try left no record number` };
  const select = [...new Set([...cols, ...(o.cancelled ? [o.cancelled.column] : [])])]
    .map((c) => `CASE WHEN ${c} IS NULL THEN NULL ELSE CAST(${c} AS CHAR) END AS ${c}`).join(", ");
  const [rows] = await q.execute<Row[]>(`SELECT ${select} FROM ${table} WHERE legal_business_id = ? AND id = ?`, [businessId, id]);
  const row = rows[0];
  if (!row) return { ok: false, reason: `${o.label}: not found in this company` };
  const why: string[] = [];
  if (o.cancelled && o.cancelled.values.includes(String(row[o.cancelled.column]))) why.push("cancelled");
  for (const c of cols) {
    if (!sameValue(row[c], want[c])) why.push(`${o.words?.[c] ?? c.replace(/_/g, " ")} is ${row[c] ?? "empty"}, the form had ${want[c] ?? "empty"}`);
  }
  return why.length ? { ok: false, reason: `${o.label}: ${why.join("; ")}` } : { ok: true, row };
}
