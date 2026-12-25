import "server-only";
import { db } from "@/lib/db";
import { isMissingTable } from "@/lib/db-errors";
import type { RowDataPacket, ResultSetHeader } from "mysql2/promise";

export const MAX_WRONG_PER_EMAIL = 5;
export const MAX_WRONG_PER_IP = 20;
export const WINDOW_MINUTES = 15;

/** Pure rule, kept separate so it can be tested. Counts are of earlier tries (this one not included). */
export function isLockedOut(wrongForEmail: number, wrongForIp: number): boolean {
  return wrongForEmail >= MAX_WRONG_PER_EMAIL || wrongForIp >= MAX_WRONG_PER_IP;
}

/*
 * Author: Ravi Shanker Vidapalapati
 * Change (25 Dec 2026, review FR-01, FR-AUTH-01): the limit on wrong passwords is enforced reliably.
 * Before: tooManyAttempts read the count and recordWrongPassword wrote a try only after the password was checked,
 * and both swallowed every database error. So a failing table read switched the limit off silently, and ten wrong
 * passwords sent at the same moment all saw the same count (none of them counted yet) and were all checked.
 * Now: each try is written FIRST (reserveAttempt), then the tries in the window are counted with it, so the sixth of
 * any burst sees at least five others and is refused without checking the password: of tries made at the same moment,
 * only those counted before the sixth was written can go on, so at most five. A right password removes its own try
 * (releaseAttempt); a wrong one, and a refused one, keep it (a burst keeps the address locked while it goes on). Only a missing table (migration 054 not run) lets sign-in go on
 * without the limit; any other database error stops the sign-in ("Unable to sign in") and is logged.
 */
export type Reserved = { id: number | null; locked: boolean };

export async function reserveAttempt(email: string, ip: string): Promise<Reserved> {
  let id: number;
  try {
    const [ins] = await db.execute<ResultSetHeader>("INSERT INTO acct_login_attempts (email, ip) VALUES (?, ?)", [email, ip]);
    id = Number(ins.insertId);
  } catch (e) {
    if (isMissingTable(e)) return { id: null, locked: false };
    console.error("Sign-in limit could not be recorded; sign-in stopped:", e);
    throw e;
  }
  try {
    const [rows] = await db.execute<RowDataPacket[]>(
      `SELECT SUM(email = ?) AS e, SUM(ip = ?) AS i FROM acct_login_attempts
        WHERE attempted_at > (NOW() - INTERVAL ${WINDOW_MINUTES} MINUTE) AND id <> ?`,
      [email, ip, id]);
    return { id, locked: isLockedOut(Number(rows[0]?.e ?? 0), Number(rows[0]?.i ?? 0)) };
  } catch (e) {
    console.error("Sign-in limit could not be read; sign-in stopped:", e);
    await releaseAttempt(id).catch(() => undefined);
    throw e;
  }
}

/** A right password: its reserved try is removed. */
export async function releaseAttempt(id: number | null): Promise<void> {
  if (id === null) return;
  await db.execute("DELETE FROM acct_login_attempts WHERE id = ?", [id]);
}

/** After a good login: forget this email's wrong tries and tidy old rows and expired sessions (best effort). */
export async function tidyAfterLogin(email: string): Promise<void> {
  try {
    await db.execute("DELETE FROM acct_login_attempts WHERE email = ? OR attempted_at < (NOW() - INTERVAL 1 DAY)", [email]);
  } catch (e) {
    if (!isMissingTable(e)) console.error("Tidying sign-in tries failed:", e);
  }
  try {
    await db.execute("DELETE FROM acct_sessions WHERE expires_at < (UTC_TIMESTAMP() - INTERVAL 1 DAY)");
  } catch (e) {
    console.error("Tidying old sessions failed:", e);
  }
}
