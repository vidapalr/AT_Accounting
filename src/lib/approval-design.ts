/**
 * Author: Ravi Shanker Vidapalapati
 * Created (23 Dec 2026, tracker 4.1 approval designer): reading and saving the owner's approval design (the rules
 * themselves are in approval-rules.ts).
 */
import "server-only";
import type { Pool, PoolConnection, RowDataPacket } from "mysql2/promise";

import { audit } from "@/lib/audit";
import { DESIGN_KINDS, designKey, parseDesign, type ApprovalDesign, type RequestKind } from "@/lib/approval-rules";

type Row = RowDataPacket & Record<string, unknown>;

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (23 Dec 2026, tracker 4.1): the owner's approval design for each kind (steps and final approver). A missing
 * setting is today's standard; a failed read stops (the caller shows a message), never "anyone may approve".
 */
export async function loadApprovalDesign(conn: Pick<Pool | PoolConnection, "execute">, businessId: number): Promise<Record<RequestKind, ApprovalDesign>> {
  const [rows] = await conn.execute<Row[]>(
    `SELECT setting_key, setting_value FROM acct_business_settings
      WHERE legal_business_id = ? AND (setting_key LIKE 'approval\\_steps\\_%' OR setting_key LIKE 'approval\\_final\\_%')`, [businessId]);
  const byKey = new Map(rows.map((r) => [String(r.setting_key), String(r.setting_value)]));
  const out = {} as Record<RequestKind, ApprovalDesign>;
  for (const k of DESIGN_KINDS) out[k] = parseDesign(byKey.get(designKey(k, "steps")), byKey.get(designKey(k, "final")));
  return out;
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (23 Dec 2026, tracker 4.1): saves the design for every kind in one step, with one history row showing the
 * old and new choices. Values other than the listed ones are refused (nothing saved).
 */
export async function saveApprovalDesign(pool: Pool, businessId: number, userId: number, chosen: Record<string, { steps: string; finalBy: string }>): Promise<boolean> {
  const next = {} as Record<RequestKind, ApprovalDesign>;
  for (const k of DESIGN_KINDS) {
    const c = chosen[k];
    if (!c || !["1", "2"].includes(c.steps) || !["MANAGER_OR_OWNER", "OWNER_ONLY"].includes(c.finalBy)) return false;
    next[k] = parseDesign(c.steps, c.finalBy);
  }
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [businessId]);
    const before = await loadApprovalDesign(conn, businessId);
    for (const k of DESIGN_KINDS) {
      for (const [part, value] of [["steps", String(next[k].steps)], ["final", next[k].finalBy]] as const) {
        await conn.execute(
          `INSERT INTO acct_business_settings (legal_business_id, setting_key, setting_value, updated_by) VALUES (?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value), updated_by = VALUES(updated_by)`,
          [businessId, designKey(k, part), value, userId]);
      }
    }
    await audit(conn, { businessId, userId, action: "APPROVAL_DESIGN_CHANGED", subject: "SETTING", subjectId: 0, details: { before, after: next } });
    await conn.commit();
    return true;
  } catch (e) {
    await conn.rollback().catch(() => undefined);
    throw e;
  } finally {
    conn.release();
  }
}
