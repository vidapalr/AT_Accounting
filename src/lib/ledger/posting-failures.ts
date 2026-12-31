/**
 * Author: Ravi Shanker Vidapalapati
 * Created (31 Dec 2026, owner 31 Dec 18:02 "opened the Dec month and posted both of them but they still showed"):
 * the records Accounting health lists under "Could not be posted". Before: every failure note not marked solved,
 * and only the timed posting run marked them solved, so a record posted from another screen stayed listed. Now: a
 * record with a live (posted, not reversed) journal is never listed, whichever screen posted it; postDrafts also
 * marks the note solved when it posts. A read failure is passed on (the page says it could not read the list);
 * only a missing table (before 051) counts as none. The kinds are compared as plain text (BINARY): the two tables
 * were made with different text settings (collations), which MariaDB refuses to compare directly.
 */
import "server-only";
import type { Pool, RowDataPacket } from "mysql2/promise";

import { isMissingTable } from "@/lib/db-errors";

export async function openPostingFailures(db: Pick<Pool, "execute">, businessId: number): Promise<RowDataPacket[]> {
  try {
    const [rows] = await db.execute<RowDataPacket[]>(
      `SELECT f.source_type, f.source_id, f.reason, f.attempts,
              DATE_FORMAT(CONVERT_TZ(f.last_failed_at, '+00:00', '+05:30'), '%d %b %Y, %H:%i') AS at
         FROM acct_posting_failures f
        WHERE f.legal_business_id = ? AND f.resolved_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM acct_journal_entries j WHERE j.legal_business_id = f.legal_business_id
                           AND BINARY j.source_type = BINARY f.source_type AND j.source_id = f.source_id AND j.status = 'POSTED'
                           AND NOT EXISTS (SELECT 1 FROM acct_journal_reversals r WHERE r.legal_business_id = j.legal_business_id AND r.original_journal_id = j.id))
        ORDER BY f.last_failed_at DESC LIMIT 50`, [businessId]);
    return rows;
  } catch (e) {
    if (isMissingTable(e)) return [];
    throw e;
  }
}
