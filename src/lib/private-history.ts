/**
 * Author: Ravi Shanker Vidapalapati
 * Created (24 Dec 2026, review D35-01, P0): one owner's private history (My money). Before: Form 16 saves, changes and
 * removals were written to the company's shared history with the salary and tax figures in them, so they reached the
 * company SQL backup and Audit > Changes. Now: they go to acct_personal_history (owner_user_id, file 156), which the
 * backup treats like every other private My money table (only the owner's own rows, in their own backup), and the
 * shared history never shows or copies a line whose subject starts with PERSONAL_ (a guard in case one is written
 * there again). Before file 156 is run, the shared history gets the line without any figures.
 */
import "server-only";
import type { PoolConnection } from "mysql2/promise";

import { isMissingTable } from "@/lib/db-errors";

export { notPrivate } from "@/lib/private-history-rule";

export async function privateHistory(
  conn: PoolConnection,
  o: { businessId: number; ownerId: number; action: string; subjectType: `PERSONAL_${string}`; subjectId: number | null; details: Record<string, unknown> }
): Promise<void> {
  try {
    await conn.execute(
      `INSERT INTO acct_personal_history (legal_business_id, owner_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, ?, ?, ?, ?)`,
      [o.businessId, o.ownerId, o.action, o.subjectType, o.subjectId, JSON.stringify(o.details)]);
  } catch (e) {
    if (!isMissingTable(e)) throw e;
    // File 156 not yet run: record that it happened, with no figures, in the shared history.
    await conn.execute(
      `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, ?, ?, ?, ?)`,
      [o.businessId, o.ownerId, o.action, o.subjectType, o.subjectId, JSON.stringify({ note: "Details are private to the owner (database file 156 needed to keep them)." })]);
  }
}
