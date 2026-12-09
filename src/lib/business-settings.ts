import "server-only";

import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { audit } from "@/lib/audit";

/**
 * Small per-company settings (acct_business_settings): one place to read and write them,
 * instead of each screen writing its own query.
 */

/** One setting, or "" when it is not set. */
export async function businessSetting(businessId: number, key: string): Promise<string> {
  const [rows] = await db.execute<RowDataPacket[]>(
    `SELECT setting_value FROM acct_business_settings WHERE legal_business_id = ? AND setting_key = ?`,
    [businessId, key]
  );
  return String(rows[0]?.setting_value ?? "");
}

/** Several settings at once (missing keys are absent from the result). */
export async function businessSettings(businessId: number, keys: string[]): Promise<Record<string, string>> {
  if (keys.length === 0) return {};
  const [rows] = await db.execute<RowDataPacket[]>(
    `SELECT setting_key, setting_value FROM acct_business_settings
      WHERE legal_business_id = ? AND setting_key IN (${keys.map(() => "?").join(",")})`,
    [businessId, ...keys]
  );
  const out: Record<string, string> = {};
  for (const r of rows) out[String(r.setting_key)] = String(r.setting_value);
  return out;
}

/** Setting names whose values are secrets: the change log says they changed, never what to. */
const SECRET = /(token|secret|password|api_key|apikey|smtp_pass|private)/i;

/**
 * Save settings for a company (an empty value is stored as empty, not removed). Every value that really changes
 * is written to the change log with its old and new value (ISO 9001 7.5.3; secrets are masked), so a setting
 * that changes figures or papers can always be traced.
 */
export async function saveBusinessSettings(businessId: number, values: Record<string, string>, userId: number | null): Promise<void> {
  const keys = Object.keys(values);
  if (keys.length === 0) return;
  const before = await businessSettings(businessId, keys);
  const changed = keys
    .filter((k) => (before[k] ?? "") !== values[k].slice(0, 255))
    .map((k) => (SECRET.test(k) ? { setting: k, changed: true } : { setting: k, before: before[k] ?? null, after: values[k].slice(0, 255) }));
  for (const [key, value] of Object.entries(values)) {
    await db.execute(
      `INSERT INTO acct_business_settings (legal_business_id, setting_key, setting_value, updated_by)
       VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value), updated_by = VALUES(updated_by)`,
      [businessId, key, value.slice(0, 255), userId]
    );
  }
  if (changed.length) {
    await audit(db, { businessId, userId, action: "SETTINGS_CHANGED", subject: "BUSINESS", subjectId: businessId, details: { changed } });
  }
}
