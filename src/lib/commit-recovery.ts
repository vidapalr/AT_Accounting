/**
 * Author: Ravi Shanker Vidapalapati
 * Created (16 Dec 2026, tracker 1.70, review D16e "lost save confirmation", P0): what to tell a person when a money
 * save stopped with an error that does not say whether it was saved: the database committed but the reply was lost,
 * the connection dropped midway, or the commit itself failed.
 *
 * Before: Owner money said "It could not be saved. Nothing was changed.", an expense instalment said "failed" and a
 * cash deposit showed an error page, even when the money had been saved. The person then opened a NEW form (a new
 * reference) and entered the same money again.
 * Now: the form's own one-time reference is looked up on a FRESH connection, with a locking read. The reference is
 * claimed in the same transaction as the record, so:
 * - found: the record was saved (the caller reads it back and compares it before saying "saved");
 * - not found: the transaction did not commit. A transaction still running holds the reference row, so the locking
 *   read waits for it to finish (commit or roll back) before answering; this is only said after that wait;
 * - the lookup itself fails or the wait runs out: "unknown". The screen says the save is waiting to be confirmed and
 *   not to enter it again; resending the SAME form later is always safe (it is answered by the reference).
 * The same principle as Approvals (approval-requests.ts: the request's reference is looked up before "could not post").
 */
import "server-only";
import type { Pool, RowDataPacket } from "mysql2/promise";

import type { UsedOperation } from "@/lib/operation-keys";

export type AfterError = { state: "saved"; used: UsedOperation } | { state: "not-saved" } | { state: "unknown" };

/** Seconds the lookup waits for a save still holding the reference. */
const WAIT_SECONDS = 10;

export async function findAfterError(pool: Pick<Pool, "getConnection">, businessId: number, opKey: string | null): Promise<AfterError> {
  if (!opKey) return { state: "not-saved" }; // no reference was given, so nothing could be claimed (refused before)
  let conn;
  try {
    conn = await pool.getConnection();
  } catch {
    return { state: "unknown" };
  }
  try {
    await conn.query(`SET SESSION innodb_lock_wait_timeout = ${WAIT_SECONDS}`);
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT record_type, record_id, record_no, link FROM acct_operation_keys WHERE legal_business_id = ? AND op_key = ? LOCK IN SHARE MODE`,
      [businessId, opKey]);
    const r = rows[0];
    if (!r) return { state: "not-saved" };
    return { state: "saved", used: { recordType: r.record_type == null ? null : String(r.record_type), recordId: r.record_id == null ? null : Number(r.record_id), recordNo: r.record_no == null ? null : String(r.record_no), link: r.link == null ? null : String(r.link) } };
  } catch {
    return { state: "unknown" };
  } finally {
    await conn.query("SET SESSION innodb_lock_wait_timeout = DEFAULT").catch(() => {});
    conn.release();
  }
}

/** Screen words for the three states (the "saved" one is worded by each screen after reading the record back). */
export const NOT_SAVED_AFTER_ERROR = "It was not saved (checked after the error). Nothing was changed; you can enter it again.";
export const WAITING_TO_CONFIRM = "The connection was lost while saving, and it could not yet be confirmed whether it was saved. Do NOT enter it again yet: open the list in a minute and look for it. Only if it is not there, enter it again.";
