/**
 * Author: Ravi Shanker Vidapalapati
 * Created (14 Dec 2026, tracker 1.54, review findings 04 and 05): one fixed reference per approval and per
 * assistant draft, so the same entry is never saved twice.
 * Before: each try made a new random reference (assistant) or none at all (approvals), so approving again after a
 * timeout or an interrupted save could book the same money twice.
 * Now: the save that makes the entry first claims its reference (`approval-12`, `ai-draft-40`) in the SAME
 * transaction. A second try finds the reference already used and is shown the record made the first time.
 * Before migration 135 is run there is no table: the claim answers "fresh" (null) and calls `noTable` when given, so
 * a caller with an older guard (shop spending's one-minute rule) keeps using it; any other failure is passed on.
 * Change (14 Dec 2026, tracker 1.55): references `form-<uuid>` (a drawn form's one-time token) and `noTable` added.
 */
import { createHash } from "node:crypto";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";

import { isMissingTable } from "./db-errors.ts";

/**
 * Only references the app itself makes are accepted (a form cannot pick another company's or a made-up one).
 * Change (14 Dec 2026, tracker 1.55, review 07), Author: Ravi Shanker Vidapalapati: also `form-<uuid>`, the
 * one-time token a form is drawn with, so a double tap is told apart from two real entries by the form, not by time.
 */
// Change (14 Dec 2026, tracker 1.59, review D4 on D2-02): `ai-draft-<id>-request`, the approval request an
// assistant draft sends (kept apart from `ai-draft-<id>`, the record the same draft saves when within the limit).
// Change (15 Dec 2026, tracker 1.60, review "original expense payment identity"), Author: Ravi Shanker Vidapalapati:
// `<key>-payment` (PART_KEY) links a reference to the payment row saved together with its record (an expense paid at
// the time). It is written only by linkOperationPart, never claimed from a form.
const OP_KEY = /^((approval|ai-draft)-[1-9]\d{0,11}|ai-draft-[1-9]\d{0,11}-request|form-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
export const PAYMENT_PART = "payment";

export const approvalKey = (requestId: number) => `approval-${requestId}`;
export const aiDraftKey = (draftId: number) => `ai-draft-${draftId}`;
/** The one approval request an assistant draft may send (tracker 1.59). */
export const aiDraftRequestKey = (draftId: number) => `ai-draft-${draftId}-request`;
/** The reference of one drawn form (its hidden submit_token), or null when the token is missing or not a UUID. */
export const formKey = (token: unknown) => opKeyOf(`form-${String(token ?? "").trim().toLowerCase()}`);

/** A reference from a form field, or null when there is none or it is not one the app makes. */
export function opKeyOf(raw: unknown): string | null {
  const s = String(raw ?? "").trim();
  return OP_KEY.test(s) ? s : null;
}

/**
 * The same reference as a fixed UUID, for screens that already take a one-time UUID (the sale's submit token):
 * every try of one assistant draft gives the same token, so the sale screen's own "already made" check applies.
 */
export function uuidFromKey(businessId: number, key: string): string {
  const h = createHash("sha256").update(`${businessId}:${key}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export type UsedOperation = { recordType: string | null; recordId: number | null; recordNo: string | null; link: string | null };

type Q = Pick<PoolConnection, "execute">;

/**
 * Claims `key` inside the caller's open transaction. Returns null when it is fresh (go on and save), or the
 * record made by the earlier save. A second try running at the same moment waits on the first one's row and then
 * sees it. Missing table (135 not run): null, i.e. no protection, as before.
 */
export async function claimOperation(conn: Q, businessId: number, key: string | null, userId: number, noTable?: () => void): Promise<UsedOperation | null> {
  if (!key) return null;
  try {
    await conn.execute(`INSERT INTO acct_operation_keys (legal_business_id, op_key, created_by) VALUES (?, ?, ?)`, [businessId, key, userId]);
    return null;
  } catch (error) {
    if (isMissingTable(error)) { noTable?.(); return null; } // 135 not run: the caller may use its older guard
    if ((error as { code?: string })?.code !== "ER_DUP_ENTRY") throw error;
  }
  const [rows] = await conn.execute<RowDataPacket[]>(
    `SELECT record_type, record_id, record_no, link FROM acct_operation_keys WHERE legal_business_id = ? AND op_key = ?`, [businessId, key]);
  const r = rows[0];
  return {
    recordType: r?.record_type == null ? null : String(r.record_type),
    recordId: r?.record_id == null ? null : Number(r.record_id),
    recordNo: r?.record_no == null ? null : String(r.record_no),
    link: r?.link == null ? null : String(r.link),
  };
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (14 Dec 2026, tracker 1.59 part 2, review 3.1): what was already done under any of `keys`, without
 * claiming anything. Used by the assistant before it works out a limit, so a draft that already sent a request (or
 * already saved) keeps that outcome even if the limit or the person's role changed since. Missing table (135 not
 * run): null.
 */
export async function findOperation(conn: Q, businessId: number, keys: string[]): Promise<(UsedOperation & { key: string }) | null> {
  const wanted = keys.filter((k) => opKeyOf(k) !== null);
  if (wanted.length === 0) return null;
  let rows: RowDataPacket[];
  try {
    [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT op_key, record_type, record_id, record_no, link FROM acct_operation_keys
        WHERE legal_business_id = ? AND op_key IN (${wanted.map(() => "?").join(", ")}) ORDER BY id LIMIT 1`,
      [businessId, ...wanted]);
  } catch (error) {
    if (isMissingTable(error)) return null;
    throw error;
  }
  const r = rows[0];
  if (!r) return null;
  return {
    key: String(r.op_key),
    recordType: r.record_type == null ? null : String(r.record_type),
    recordId: r.record_id == null ? null : Number(r.record_id),
    recordNo: r.record_no == null ? null : String(r.record_no),
    link: r.link == null ? null : String(r.link),
  };
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (16 Dec 2026, tracker 1.61 review D16b "missing form reference"): money saves REQUIRE their reference.
 * Before: a form with no reference (an old page left open, a damaged or hand-made request) or a database without the
 * reference table was treated as a fresh save, so the same payment sent twice was saved twice. Now: a money save
 * with no valid reference, or when the protection is not available, is refused and nothing is saved; the person is
 * asked to reopen the form. Two real payments still both save: each opened form has its own reference.
 */
export class ReferenceRequired extends Error {
  readonly why: "missing" | "no-table";
  constructor(why: "missing" | "no-table") { super(why === "missing" ? "Form reference missing or not valid" : "Duplicate protection (database file 135) is not available"); this.why = why; }
}
export const REOPEN_FORM = "This form is out of date or was not sent whole, so nothing was saved. Please reopen the page and enter it again.";
/** The reference of a money form: the app's own (approval, assistant draft) or the form's one-time token. */
export const moneyFormKey = (form: FormData): string | null => opKeyOf(form.get("op_key")) ?? formKey(form.get("submit_token"));
/** claimOperation for a money save: no key, or no reference table, throws ReferenceRequired (nothing saved). */
export async function claimRequiredOperation(conn: Q, businessId: number, key: string | null, userId: number): Promise<UsedOperation | null> {
  if (!key) throw new ReferenceRequired("missing");
  return claimOperation(conn, businessId, key, userId, () => { throw new ReferenceRequired("no-table"); });
}

/** Notes what the claimed reference made, in the same transaction as the record. */
export async function recordOperation(conn: Q, businessId: number, key: string | null, rec: { type: string; id: number | null; no?: string | null; link: string | null }): Promise<void> {
  if (!key) return;
  try {
    await conn.execute(
      `UPDATE acct_operation_keys SET record_type = ?, record_id = ?, record_no = ?, link = ? WHERE legal_business_id = ? AND op_key = ?`,
      [rec.type, rec.id, rec.no ?? null, rec.link?.slice(0, 300) ?? null, businessId, key]
    );
  } catch (error) {
    if (!isMissingTable(error)) throw error;
  }
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (15 Dec 2026, tracker 1.60, review "original expense payment identity"): a permanent link from a reference
 * to a second row it made in the same save, kept as the reference `<key>-<part>` (for example approval-12-payment →
 * the expense payment saved with the expense). Written in the caller's transaction, so the record, its payment and the
 * link are saved together or not at all. No key, no part row id, or migration 135 not run: nothing is written (as
 * before). Before: only the record itself was linked, so a payment saved with an expense could not be told apart
 * from a later instalment of the same amount.
 */
export async function linkOperationPart(conn: Q, businessId: number, key: string | null, part: string, rec: { type: string; id: number | null }, userId: number): Promise<void> {
  if (!key || !rec.id || !/^[a-z]{1,20}$/.test(part)) return;
  try {
    await conn.execute(
      `INSERT INTO acct_operation_keys (legal_business_id, op_key, created_by, record_type, record_id) VALUES (?, ?, ?, ?, ?)`,
      [businessId, `${key}-${part}`, userId, rec.type, rec.id]);
  } catch (error) {
    if (isMissingTable(error)) return;
    throw error;
  }
}
