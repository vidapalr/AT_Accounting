/**
 * Author: Ravi Shanker Vidapalapati
 * Created (25 Dec 2026, review FR-01, FR-AUTH-03): one way to set a person's password, used by "Change my password",
 * the owner's "Reset password" and a staff login's "New password". In the caller's transaction, together:
 * the new password, signing out their sessions (all, or all but the one this device keeps), cancelling every
 * half-finished two-step sign-in of theirs (a challenge started with the old password), and the history line.
 * If any of these fails, none of them is saved.
 */
import "server-only";
import type { PoolConnection, ResultSetHeader } from "mysql2/promise";

import { isMissingTable } from "@/lib/db-errors";

type Conn = Pick<PoolConnection, "execute">;

export async function setPasswordInTx(conn: Conn, p: {
  userId: number;
  hash: string;
  /** The session this device keeps (changing one's own password); every other session ends. */
  keepTokenHash?: string;
  audit: { businessId: number; actorId: number; action: string; details?: object };
}): Promise<void> {
  const [u] = await conn.execute<ResultSetHeader>(`UPDATE acct_app_users SET password_hash = ? WHERE id = ?`, [p.hash, p.userId]);
  if (u.affectedRows !== 1) throw new Error("The person was not found; nothing was changed.");
  if (p.keepTokenHash) await conn.execute(`DELETE FROM acct_sessions WHERE user_id = ? AND token_hash <> ?`, [p.userId, p.keepTokenHash]);
  else await conn.execute(`DELETE FROM acct_sessions WHERE user_id = ?`, [p.userId]);
  try {
    await conn.execute(`DELETE FROM acct_login_challenges WHERE user_id = ?`, [p.userId]);
  } catch (e) {
    if (!isMissingTable(e)) throw e; // before 065 there are no two-step sign-ins to cancel
  }
  await conn.execute(
    `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, ?, 'USER', ?, ?)`,
    [p.audit.businessId, p.audit.actorId, p.audit.action, p.userId, JSON.stringify(p.audit.details ?? {})]);
}

/**
 * "Change my password" (25 Dec 2026, review FR-AUTH-03): the present password first, the new one twice. All in one
 * transaction with setPasswordInTx; the stored password is read again under a lock, so a change made elsewhere at the
 * same moment is never overwritten unseen. Returns the page message; ok is true only when it was saved.
 */
export async function changeOwnPasswordCore(p: {
  userId: number; businessId: number; current: string; next: string; again: string; keepTokenHash: string;
}): Promise<{ ok: boolean; message: string }> {
  const { db } = await import("@/lib/db");
  const bcrypt = (await import("bcryptjs")).default;
  const { passwordProblem } = await import("@/lib/staff-login-rules");
  type Row = import("mysql2/promise").RowDataPacket;
  const [rows] = await db.execute<Row[]>(`SELECT password_hash FROM acct_app_users WHERE id = ? AND status = 'ACTIVE'`, [p.userId]);
  const stored = rows[0] ? String(rows[0].password_hash) : null;
  if (!stored || !(await bcrypt.compare(p.current, stored))) return { ok: false, message: "The present password is not right." };
  const problem = passwordProblem(p.next, p.current);
  if (problem) return { ok: false, message: problem };
  if (p.next !== p.again) return { ok: false, message: "The two new passwords are not the same." };
  const hash = await bcrypt.hash(p.next, 12);
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [now] = await conn.execute<Row[]>(`SELECT password_hash FROM acct_app_users WHERE id = ? AND status = 'ACTIVE' FOR UPDATE`, [p.userId]);
    if (!now[0] || String(now[0].password_hash) !== stored) {
      await conn.rollback();
      return { ok: false, message: "Your password was changed somewhere else just now, so nothing was changed. Please try again." };
    }
    await setPasswordInTx(conn, { userId: p.userId, hash, keepTokenHash: p.keepTokenHash,
      audit: { businessId: p.businessId, actorId: p.userId, action: "PASSWORD_CHANGED" } });
    await conn.commit();
    return { ok: true, message: "Password changed. Other phones and computers signed in as you have been signed out." };
  } catch (e) {
    await conn.rollback().catch(() => undefined);
    console.error("Password change failed; nothing was saved:", e);
    return { ok: false, message: "The password could not be changed just now, so your old password still works. Please try again." };
  } finally {
    conn.release();
  }
}
