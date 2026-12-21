/**
 * Author: Ravi Shanker Vidapalapati
 * Created (21 Dec 2026, review D26-06): saves the GST settings as one step. Before: the six settings and the audit line
 * were written by separate statements with no lock, so a GST payment could read them half changed, and a failure part
 * way left some changed and some not. Now: one transaction, under the same company lock the GST payment takes first
 * (acct_legal_businesses FOR UPDATE), the old values read under that lock, every setting and the audit line saved
 * together, or nothing.
 */
import "server-only";
import type { Pool, RowDataPacket } from "mysql2/promise";

import { audit } from "@/lib/audit";

export async function saveGstSettingsCore(db: Pool, businessId: number, userId: number, values: Array<[string, string]>): Promise<{ changed: number }> {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    await conn.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [businessId]);
    const [oldRows] = await conn.query<RowDataPacket[]>(
      `SELECT setting_key, setting_value FROM acct_business_settings WHERE legal_business_id = ? AND setting_key IN (?) FOR UPDATE`,
      [businessId, values.map(([k]) => k)]);
    const before = Object.fromEntries(oldRows.map((r) => [String(r.setting_key), String(r.setting_value)]));
    const changed = values.filter(([k, v]) => (before[k] ?? "") !== v).map(([k, v]) => ({ setting: k, before: before[k] ?? null, after: v }));
    for (const [key, value] of values) {
      await conn.execute(
        `INSERT INTO acct_business_settings (legal_business_id, setting_key, setting_value, updated_by)
         VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value), updated_by = VALUES(updated_by)`,
        [businessId, key, value, userId]);
    }
    if (changed.length) await audit(conn, { businessId, userId, action: "GST_SETTINGS_CHANGED", subject: "BUSINESS", subjectId: businessId, details: { changed } });
    await conn.commit();
    return { changed: changed.length };
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  } finally {
    conn.release();
  }
}
