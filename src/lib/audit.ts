import "server-only";

import type { Pool, PoolConnection } from "mysql2/promise";

/**
 * The change log (owner, 9 Dec 2026; ISO 9001 clause 7.5.3 control of records, ISO 27001 A.8.15 logging): one row
 * per change that matters, saying who, what, which record and when. Rows are only ever added: no screen or
 * code edits or removes them. Shown on Accounting > Audit > Changes.
 *
 * Call it inside the same transaction as the change when there is one, so a change and its log row stand or fall
 * together. `details` is kept small: what changed (old and new for edits), never passwords or full bank numbers.
 */
export async function audit(
  conn: Pick<Pool | PoolConnection, "execute">,
  e: { businessId: number; userId: number | null; action: string; subject: string; subjectId: number; details?: Record<string, unknown> }
): Promise<void> {
  const details = e.details === undefined ? null : JSON.stringify(e.details, (_k, v) => (typeof v === "bigint" ? v.toString() : v)).slice(0, 60000);
  await conn.execute(
    `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [e.businessId, e.userId, e.action.slice(0, 80), e.subject.slice(0, 80), Math.max(0, Math.trunc(e.subjectId)), details]
  );
}

export { changedFields } from "@/lib/audit-core";
