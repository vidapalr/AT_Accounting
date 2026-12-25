/**
 * Author: Ravi Shanker Vidapalapati
 * Created (25 Dec 2026, review FR-01, FR-AUTH-04 / FR-AUTH-05): two small sign-in steps kept apart from the
 * browser cookies so they are tested on a real database:
 * - logSignIn writes "signed in" to the history of the company signed in to, only if the person has access there;
 * - endSessionSafely ends a session and always runs the "remove this device's cookie" step, even when the database
 *   fails (tried twice); it says whether the server session was ended.
 */
import "server-only";
import type { Pool, PoolConnection, RowDataPacket } from "mysql2/promise";

type Exec = Pick<Pool | PoolConnection, "execute">;

export async function logSignIn(db: Exec, p: { userId: number; businessId: number; ip: string; device: string }): Promise<boolean> {
  const [u] = await db.execute<RowDataPacket[]>(
    `SELECT legal_business_id FROM acct_user_access WHERE user_id = ? AND legal_business_id = ? LIMIT 1`, [p.userId, p.businessId]);
  if (!u[0]) return false;
  await db.execute(
    `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, 'SIGNED_IN', 'USER', ?, ?)`,
    [p.businessId, p.userId, p.userId, JSON.stringify({ ip: p.ip.slice(0, 45), device: p.device.slice(0, 120) })]);
  return true;
}

export async function endSessionSafely(end: (() => Promise<unknown>) | null, removeCookie: () => void | Promise<void>): Promise<"ended" | "server-kept"> {
  let result: "ended" | "server-kept" = "ended";
  try {
    if (end) {
      try {
        await end();
      } catch (first) {
        console.error("Sign-out: ending the session failed, trying once more:", first);
        try { await end(); } catch (again) {
          console.error("Sign-out: the session could not be ended on the server:", again);
          result = "server-kept";
        }
      }
    }
  } finally {
    await removeCookie();
  }
  return result;
}
