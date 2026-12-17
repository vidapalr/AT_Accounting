/**
 * Author: Ravi Shanker Vidapalapati
 * Created (16 Dec 2026, tracker 1.70 "one-time reference on every money form"): the common rule from review D16d,
 * for any money record found again by its one-time reference: read the saved row and compare it with what the form
 * asked for, before the screen says "already saved". The same principle as payment-verify.ts (supplier and investor
 * payments) and the approval checks; this one works for any table, column by column.
 *
 * Change (16 Dec 2026, review D16e "changed payment details can still show Already saved"):
 * Before: every value was compared by one rule that read anything number-like as money, so an id "001" equalled
 * "1"; a missing value on the form side matched an empty saved value even for required fields; the record type
 * behind the reference was not checked; and each screen passed only some of its financial fields.
 * Now: each field says what it is: money (to the paisa), id (exact whole number), ref (a reference typed by a
 * person: trimmed, exact, empty = none), date (YYYY-MM-DD), text (exact). A required field that is missing on either
 * side is a difference. The record type the reference points to must be the one the screen saves. Each screen lists
 * every field that decides who paid, who received, how much, when, from which account, for which division and branch.
 *
 * A difference (or the record cancelled, gone, or of another type) is returned as a reason; the caller shows "needs
 * checking" and never saves the form again automatically. Table and column names come from the code, never a form.
 */
import type { PoolConnection, RowDataPacket } from "mysql2/promise";

type Row = RowDataPacket & Record<string, unknown>;
export type SavedCheck = { ok: true; row: Row } | { ok: false; reason: string };
type Kind = "money" | "id" | "ref" | "date" | "text";
export type Field = { kind: Kind; value: string | number | bigint | null; required: boolean };
const IDENT = /^[a-z_][a-z0-9_]*$/;

/** Field builders: required by default; `optional` for a value that may be empty on both sides. */
export const field = {
  money: (value: string | bigint | null, required = true): Field => ({ kind: "money", value, required }),
  id: (value: number | null, required = true): Field => ({ kind: "id", value, required }),
  ref: (value: string | null, required = false): Field => ({ kind: "ref", value, required }),
  date: (value: string | null, required = true): Field => ({ kind: "date", value, required }),
  text: (value: string | null, required = true): Field => ({ kind: "text", value, required }),
};

const MONEY = /^(-?)(\d+)(?:\.(\d{1,4}))?$/;
function paise(x: string): bigint | null {
  const m = MONEY.exec(x.trim());
  if (!m) return null;
  const v = BigInt(m[2]) * 100n + BigInt(((m[3] ?? "") + "00").slice(0, 2));
  return m[1] ? -v : v;
}
const blank = (v: unknown) => v === null || v === undefined || String(v).trim() === "";

/** null when the saved value matches the wanted field, else a short reason. */
export function fieldDifference(saved: unknown, f: Field): string | null {
  const s = saved instanceof Date ? saved.toISOString().slice(0, 10) : saved;
  if (blank(f.value) || blank(s)) {
    if (f.required) return blank(f.value) && blank(s) ? "missing on both" : blank(s) ? "missing in the saved record" : "missing on the form";
    return blank(f.value) && blank(s) ? null : "one side is empty";
  }
  const a = String(s).trim(), b = String(f.value).trim();
  switch (f.kind) {
    case "money": { const x = paise(a), y = typeof f.value === "bigint" ? f.value : paise(b); return x !== null && y !== null && x === y ? null : "different"; }
    case "id": return /^[1-9]\d*$/.test(a) && a === b ? null : "different";
    case "date": return /^\d{4}-\d{2}-\d{2}$/.test(a) && a.slice(0, 10) === b ? null : "different";
    default: return a === b ? null : "different";
  }
}

/** A form value as a person reads it (money in rupees). */
function shown(f: Field): string {
  if (f.value === null || f.value === "") return "empty";
  if (f.kind === "money" && typeof f.value === "bigint") { const v = f.value < 0n ? -f.value : f.value; return `${f.value < 0n ? "-" : ""}${v / 100n}.${String(v % 100n).padStart(2, "0")}`; }
  return String(f.value);
}

/**
 * Reads row `id` of `table` in this company and compares each field of `want`. `cancelled`: a column and the values
 * that mean the record no longer counts. `type`: the record type the screen saves, compared with `usedType` (the type
 * stored with the reference). `label` names the record in the reason; `words` gives plain names for columns.
 */
export async function checkSavedRecord(
  q: Pick<PoolConnection, "execute">, table: string, businessId: number, id: number | null, want: Record<string, Field>,
  o: { label: string; cancelled?: { column: string; values: string[] }; words?: Record<string, string>; type?: string; usedType?: string | null },
): Promise<SavedCheck> {
  const cols = Object.keys(want);
  if (!IDENT.test(table) || cols.some((c) => !IDENT.test(c)) || (o.cancelled && !IDENT.test(o.cancelled.column))) throw new Error("checkSavedRecord: bad name");
  if (o.type !== undefined && o.usedType !== o.type) return { ok: false, reason: `${o.label}: the reference points to a ${o.usedType ?? "missing"} record, not ${o.type}` };
  if (!id) return { ok: false, reason: `${o.label}: the earlier try left no record number` };
  const select = [...new Set([...cols, ...(o.cancelled ? [o.cancelled.column] : [])])]
    .map((c) => `CASE WHEN ${c} IS NULL THEN NULL ELSE CAST(${c} AS CHAR) END AS ${c}`).join(", ");
  const [rows] = await q.execute<Row[]>(`SELECT ${select} FROM ${table} WHERE legal_business_id = ? AND id = ?`, [businessId, id]);
  const row = rows[0];
  if (!row) return { ok: false, reason: `${o.label}: not found in this company` };
  const why: string[] = [];
  if (o.cancelled && o.cancelled.values.includes(String(row[o.cancelled.column]))) why.push("cancelled");
  for (const c of cols) {
    const d = fieldDifference(row[c], want[c]);
    if (d) why.push(`${o.words?.[c] ?? c.replace(/_/g, " ")} ${d} (saved ${row[c] ?? "empty"}, form ${shown(want[c])})`);
  }
  return why.length ? { ok: false, reason: `${o.label}: ${why.join("; ")}` } : { ok: true, row };
}
