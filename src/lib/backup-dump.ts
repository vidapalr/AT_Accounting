import "server-only";
import { escape, escapeId } from "mysql2";
import { notPrivate } from "./private-history-rule.ts";
import type { Pool, FieldPacket } from "mysql2/promise";
import type { RowDataPacket } from "mysql2";

type Row = RowDataPacket & Record<string, unknown>;

/**
 * Tables left out of a backup entirely. Change (21 Dec 2026, review D26-01): none any more. Before: the sign-in
 * sessions table was left out whole, so after a restore into an empty database nobody could sign in. Now: its
 * structure is written and its rows never are (NOT_IN_COMPANY_COPY).
 */
const SKIP = new Set<string>();
const BATCH = 500;

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (20 Dec 2026, review D25: SAAS-01 / D25-06, P0): a company's own copy. Before: the backup copied every row of
 * every table, so on a server with more than one company, one company's owner downloaded the others' records too.
 * Now: with more than one company, the owner's backup holds only rows of their own company: a table with a company
 * column is filtered by it; the tables below that have no company column are filtered through their parent; any
 * other table without a company column is left out (deny by default) and named in the file's header. Temporary
 * sign-in tables are never copied. The whole-server backup (every company) is not offered in the app then: it is the
 * hosting provider's job (Hostinger backups or phpMyAdmin export by the server operator).
 */
const THROUGH_PARENT: Record<string, string> = {
  acct_legal_businesses: "id = ?",
  acct_app_users: "id IN (SELECT user_id FROM acct_user_access WHERE legal_business_id = ?)",
  acct_asset_depreciation: "asset_id IN (SELECT id FROM acct_fixed_assets WHERE legal_business_id = ?)",
  acct_staff_advance_recoveries: "advance_id IN (SELECT id FROM acct_staff_advances WHERE legal_business_id = ?)",
  acct_purchase_order_lines: "order_id IN (SELECT id FROM acct_purchase_orders WHERE legal_business_id = ?)",
  acct_party_setoff_lines: "setoff_id IN (SELECT id FROM acct_party_setoffs WHERE legal_business_id = ?)",
  acct_offer_products: "offer_id IN (SELECT id FROM acct_offers WHERE legal_business_id = ?)",
  acct_online_order_lines: "order_id IN (SELECT id FROM acct_online_orders WHERE legal_business_id = ?)",
  acct_scenario_assumptions: "scenario_id IN (SELECT id FROM acct_financial_scenarios WHERE legal_business_id = ?)",
  // Review D26-01 (21 Dec 2026): the company's own WhatsApp message history, through its messages.
  acct_whatsapp_inbox_history: "inbox_id IN (SELECT id FROM acct_whatsapp_inbox WHERE legal_business_id = ?)",
};
/**
 * Never in a company copy: temporary sign-in, verification and delivery-log rows, and (review D25-F01, 21 Dec 2026)
 * every person's authenticator secret and recovery codes. A person may belong to more than one company, so these
 * belong to the person, not to the company.
 */
const NOT_IN_COMPANY_COPY = new Set(["acct_sessions", "acct_login_attempts", "acct_login_challenges", "acct_shop_sessions", "acct_shop_password_resets", "acct_shop_email_verifications", "acct_wa_delivery", "acct_wa_status_log",
  "acct_user_totp", "acct_user_backup_codes"]);

/**
 * Author: Ravi Shanker Vidapalapati
 * Change (21 Dec 2026, review D25-F01, P0): sign-in secrets are never written into a backup.
 * Before: the company copy held each of its people's password hash, authenticator secret and recovery-code hashes,
 * and the shop customers' password hashes, so a downloaded file carried sign-in secrets of people who may also work
 * for other companies. Now: the authenticator and recovery-code tables are left out (above), and the columns below
 * are written as a fixed value that no password can match (or empty): after a restore each person is given a new
 * password (scripts/reset-password.mjs for the owner; Users > Reset password for the others) and sets up the
 * authenticator again; shop customers use "Forgot password". The encrypted tax-portal passwords are left empty too:
 * they are entered again after a restore.
 */
export const NO_PASSWORD = "!restored: set a new password";
const SECRET_COLUMNS: Record<string, Record<string, string | null>> = {
  acct_app_users: { password_hash: NO_PASSWORD },
  acct_shop_customers: { password_hash: NO_PASSWORD },
  acct_statutory_logins: { password_cipher: null },
};
/** The value written into the backup for this column: the secret replaced, or the stored value. */
export function backupValue(table: string, column: string, stored: unknown): unknown {
  const blank = SECRET_COLUMNS[table];
  return blank && column in blank ? blank[column] : stored;
}

/** Which rows of a table belong in a company copy: a WHERE clause with one "?", or null when the table is left out. */
export function companyFilter(table: string, hasCompanyColumn: boolean): string | null {
  if (NOT_IN_COMPANY_COPY.has(table)) return null;
  if (hasCompanyColumn) return "legal_business_id = ?";
  return THROUGH_PARENT[table] ?? null;
}

/** How many companies this database holds (a company copy is used when it is more than one). */
export async function companyCount(db: Pick<Pool, "query">): Promise<number> {
  const [r] = await db.query<Row[]>(`SELECT COUNT(*) AS n FROM acct_legal_businesses`);
  return Number(r[0]?.n ?? 0);
}

/** Which tables a backup holds: every accounting table (acct_*), except the temporary ones. */
export async function backupTables(db: Pool): Promise<string[]> {
  const [rows] = await db.query<Row[]>(
    `SELECT table_name AS t FROM information_schema.tables
      WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE' AND table_name LIKE 'acct\\_%'
      ORDER BY table_name`
  );
  return rows.map((r) => String(r.t)).filter((t) => !SKIP.has(t));
}

type CastField = { type: string; string(): string | null; buffer(): Buffer | null };
const BLOBS = new Set(["BLOB", "TINY_BLOB", "MEDIUM_BLOB", "LONG_BLOB"]);
/** Everything is read as text so dates and decimals are copied exactly as stored. */
const typeCast = (field: CastField) => (BLOBS.has(field.type) ? field.buffer() : field.string());

/**
 * Yields a restorable SQL script, a piece at a time. One consistent snapshot of the data is read,
 * so sales saved while it runs cannot leave the copy half old, half new.
 */
export async function* dumpSql(
  db: Pool,
  done: (summary: { tables: number; rows: number; triggers: number; complete: boolean; companyId?: number; leftOut?: string[] }) => Promise<void>,
  /** Review D25 (SAAS-01): the company whose rows are copied. Required: a copy of every company is never made here. */
  companyId?: number,
  /**
   * Review D28-01 (21 Dec 2026): the person taking the backup. Rows private to one person (a table with
   * owner_user_id: My money accounts, entries, loans, investments, start balances, settings, Plans and ideas) are copied
   * only for this person (and shared rows with no owner). Before: every owner of the company was copied, so one owner's
   * backup held another owner's private notes and money. Not given: no person's private rows are copied.
   */
  personId?: number
): AsyncGenerator<string> {
  if (!Number.isSafeInteger(companyId) || (companyId as number) <= 0) throw new Error("A backup is made for one company: the company is missing.");
  const company = companyId as number;
  const conn = await db.getConnection();
  let rowTotal = 0;
  let triggerTotal = 0;
  let complete = true;
  try {
    const tables = await backupTables(db);
    const [cols] = await db.query<Row[]>(
      `SELECT table_name AS t FROM information_schema.columns WHERE table_schema = DATABASE() AND column_name = 'legal_business_id' AND table_name LIKE 'acct\\_%'`);
    const withCompany = new Set(cols.map((c) => String(c.t)));
    const [ownerCols] = await conn.query<Row[]>(
      `SELECT TABLE_NAME AS t FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND COLUMN_NAME = 'owner_user_id'`);
    const personal = new Set(ownerCols.map((r) => String(r.t)));
    const person = Number.isSafeInteger(personId) && (personId as number) > 0 ? (personId as number) : null;
    const plan = tables.map((t) => {
      const where = companyFilter(t, withCompany.has(t));
      // Review D35-01 (24 Dec 2026): the shared history never carries one owner's private lines into a company copy.
      // Before: Form 16 lines (salary and tax figures) of every owner were copied. Now: left out (they live in the
      // owner's private history, file 156, which is filtered by owner below like every private table).
      if (where !== null && t === "acct_audit_events") return { table: t, where: `(${where}) AND ${notPrivate()}`, values: [company] as number[] };
      if (where === null || !personal.has(t)) return { table: t, where, values: [company] as number[] };
      // Private rows: only the person taking the backup (and rows with no owner); with no person, no private rows.
      return person === null
        ? { table: t, where: `(${where}) AND owner_user_id IS NULL`, values: [company] }
        : { table: t, where: `(${where}) AND (owner_user_id IS NULL OR owner_user_id = ?)`, values: [company, person] };
    });
    const privateTables = [...personal].filter((t) => tables.includes(t)).sort();
    const leftOut = plan.filter((x) => x.where === null).map((x) => x.table);
    await conn.query("SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ");
    await conn.query("START TRANSACTION WITH CONSISTENT SNAPSHOT");

    yield `-- Accounting backup of company ${company} only\n-- Taken ${new Date().toISOString()}\n-- Tables: ${tables.length} (rows of ${tables.length - leftOut.length})\n`;
    yield `-- Structure only, no rows (not this company's own data, or sign-in secrets): ${leftOut.join(", ") || "none"}\n`;
    yield `-- Private to one person (${privateTables.join(", ") || "none"}): ${person === null ? "no person's private rows are in this file" : `only the private rows of person ${person}, who took this backup`}. Each owner takes their own backup for their own private data.\n`;
    yield `-- Sign-in secrets are not in this file: after a restore, set the owner's password with scripts/reset-password.mjs, then give everyone else a new password (Users > Reset password); each person sets up the authenticator again. Tax-portal passwords are entered again.\n`;
    yield `-- To restore: into an EMPTY database (phpMyAdmin > new database > Import). It holds only this company's rows, so do not import it over a database that holds other companies.\n\n`;
    yield `SET NAMES utf8mb4;\nSET FOREIGN_KEY_CHECKS = 0;\nSET UNIQUE_CHECKS = 0;\nSET SQL_MODE = 'NO_AUTO_VALUE_ON_ZERO';\n\n`;

    /*
     * Author: Ravi Shanker Vidapalapati
     * Change (21 Dec 2026, review D26-01): every table's structure is in the file; only its rows are filtered. Before: a
     * table whose rows were left out (sign-in sessions, authenticator, recovery codes, and tables of no one company)
     * was left out whole, so a restore into an empty database had no session table and nobody could sign in. Now: such
     * a table is created empty ("structure only"), and the company's WhatsApp history comes through its messages.
     */
    for (const { table, where, values: params } of plan) {
      const [create] = await conn.query<Row[]>(`SHOW CREATE TABLE ${escapeId(table)}`);
      const ddl = String(create[0]["Create Table"]);
      yield `-- ${table}${where === null ? " (structure only: no rows in a company copy)" : ""}\nDROP TABLE IF EXISTS ${escapeId(table)};\n${ddl};\n\n`;
      if (where === null) continue;

      for (let offset = 0; ; offset += BATCH) {
        // Only this company's rows (review D25, SAAS-01), in a fixed order so batches never skip or repeat a row.
        const [rows, fields] = (await conn.query({
          sql: `SELECT * FROM ${escapeId(table)} WHERE ${where} ORDER BY 1 LIMIT ${BATCH} OFFSET ${offset}`,
          values: params,
          typeCast: typeCast as never,
        })) as unknown as [Row[], FieldPacket[]];
        if (rows.length === 0) break;
        const cols = fields.map((f) => escapeId(f.name)).join(", ");
        const values = rows
          .map((r) => `(${fields.map((f) => escape(backupValue(table, f.name, r[f.name]) as never)).join(", ")})`)
          .join(",\n");
        yield `INSERT INTO ${escapeId(table)} (${cols}) VALUES\n${values};\n`;
        rowTotal += rows.length;
        if (rows.length < BATCH) break;
      }
      yield "\n";
    }

    // Safety triggers (posted entries cannot be edited). Needs the database user's permission; skipped if refused.
    try {
      const [triggers] = await conn.query<Row[]>(
        `SELECT trigger_name AS n FROM information_schema.triggers WHERE trigger_schema = DATABASE() AND event_object_table LIKE 'acct\\_%' ORDER BY trigger_name`
      );
      if (triggers.length > 0) yield `DELIMITER $$\n`;
      for (const t of triggers) {
        const [c] = await conn.query<Row[]>(`SHOW CREATE TRIGGER ${escapeId(String(t.n))}`);
        yield `DROP TRIGGER IF EXISTS ${escapeId(String(t.n))}$$\n${String(c[0]["SQL Original Statement"]).replace(/DEFINER=`[^`]*`@`[^`]*`\s*/, "")}$$\n`;
        triggerTotal++;
      }
      if (triggers.length > 0) yield `DELIMITER ;\n`;
    } catch {
      complete = false;
      yield `-- *** BACKUP INCOMPLETE *** The safety triggers could not be read with this database login. Restoring this file will NOT bring back the guards that stop posted entries being edited.\n`;
    }

    yield `\nSET FOREIGN_KEY_CHECKS = 1;\nSET UNIQUE_CHECKS = 1;\n-- End of backup\n`;
    await conn.query("COMMIT");
    await done({ tables: tables.length - leftOut.length, rows: rowTotal, triggers: triggerTotal, complete, companyId: company, leftOut });
  } finally {
    await conn.query("ROLLBACK").catch(() => {});
    conn.release();
  }
}
