/**
 * Author: Ravi Shanker Vidapalapati
 * Created (31 Dec 2026, owner 31 Dec 12:19 "clear all the details in my money, we will update the records freshly";
 * owner's choice: all four groups, by a button): "Start My money again".
 *
 * Removes the signed-in owner's own My money records in this company, in one transaction (all or nothing):
 * day-to-day entries, opening balances, notes and their updates, investments, loans, Form 16 records and settings.
 * Before anything is removed, every row is copied into the owner's private history (one line per kind, action
 * MY_MONEY_STARTED_AGAIN), so the records can be brought back if ever needed; the uploaded Form 16 files are not
 * deleted (they stay stored privately and are shown nowhere).
 * Not touched: the owner accounts list itself (also used by the business books), Owner money entries and anything in
 * the business books, another owner's records, another company's records.
 *
 * Change (31 Dec 2026, owner 13:34 "clicked start again but the balances are not cleared"):
 * Before: the accounts' opening balances (typed in My money, used only by My money) were kept, so each account still
 * showed its old balance. Now: they are copied with the rest and set to zero with no date; an account then shows only
 * money that really moved through the business (Owner money, cash taken to it, bills paid from it), which stays.
 * Refused (nothing removed) when the private history table is missing (file 156): the copy must be kept privately.
 */
import "server-only";
import type { Pool, PoolConnection, RowDataPacket } from "mysql2/promise";

import { isMissingTable } from "@/lib/db-errors";

export const START_AGAIN_WORDS = "START AGAIN";

/** In removal order: rows that point at others go first. */
const KINDS: Array<{ table: string; label: string; where: string }> = [
  { table: "acct_personal_note_updates", label: "note updates",
    where: "note_id IN (SELECT id FROM acct_personal_notes WHERE legal_business_id = ? AND owner_user_id = ?)" },
  { table: "acct_personal_start_balances", label: "opening balances", where: "legal_business_id = ? AND owner_user_id = ?" },
  { table: "acct_personal_entries", label: "entries", where: "legal_business_id = ? AND owner_user_id = ?" },
  { table: "acct_personal_form16", label: "Form 16 records", where: "legal_business_id = ? AND owner_user_id = ?" },
  // Change (1 Jan 2027, tracker: My money Year statements), Ravi Shanker Vidapalapati: "earlier this year" income
  // lines (file 157) are part of My money too. Before: not there (the table is new). Now: copied and removed with the rest.
  { table: "acct_personal_year_lines", label: "earlier income lines", where: "legal_business_id = ? AND owner_user_id = ?" },
  { table: "acct_personal_investments", label: "investments", where: "legal_business_id = ? AND owner_user_id = ?" },
  { table: "acct_personal_loans", label: "loans", where: "legal_business_id = ? AND owner_user_id = ?" },
  { table: "acct_personal_notes", label: "notes", where: "legal_business_id = ? AND owner_user_id = ?" },
  { table: "acct_personal_settings", label: "settings", where: "legal_business_id = ? AND owner_user_id = ?" },
];

export type StartAgainResult =
  | { ok: true; removed: Array<{ label: string; rows: number }> }
  | { ok: false; why: "words" | "needs156" | "failed" };

export async function startMyMoneyAgain(db: Pick<Pool, "getConnection">, p: { businessId: number; ownerId: number; typed: string }): Promise<StartAgainResult> {
  if (p.typed.trim().toUpperCase() !== START_AGAIN_WORDS) return { ok: false, why: "words" };
  const conn: PoolConnection = await db.getConnection();
  try {
    await conn.beginTransaction();
    // One at a time per owner: the owner's own row is held until the end (a second press waits, then finds nothing).
    await conn.execute(`SELECT id FROM acct_app_users WHERE id = ? FOR UPDATE`, [p.ownerId]);
    try {
      await conn.execute(`SELECT 1 FROM acct_personal_history LIMIT 0`);
    } catch (e) {
      if (isMissingTable(e)) { await conn.rollback(); return { ok: false, why: "needs156" }; }
      throw e;
    }
    const removed: Array<{ label: string; rows: number }> = [];
    const copies: Array<{ table: string; rows: RowDataPacket[] }> = [];
    for (const k of KINDS) {
      let rows: RowDataPacket[];
      try {
        [rows] = await conn.execute<RowDataPacket[]>(`SELECT * FROM ${k.table} WHERE ${k.where} FOR UPDATE`, [p.businessId, p.ownerId]);
      } catch (e) {
        if (isMissingTable(e)) continue; // that part of My money was never set up (its file not run)
        throw e;
      }
      copies.push({ table: k.table, rows });
      removed.push({ label: k.label, rows: rows.length });
    }
    // The private copy first, then the removal: both in this transaction.
    // The accounts' opening balances (My money only): copied, then set to zero.
    const OPENING_WHERE = `legal_business_id = ? AND (owner_user_id = ? OR owner_user_id IS NULL) AND (opening_balance <> 0 OR opening_date IS NOT NULL)`;
    const [openings] = await conn.execute<RowDataPacket[]>(
      `SELECT id, account_name, opening_balance, opening_date FROM acct_owner_accounts WHERE ${OPENING_WHERE} FOR UPDATE`, [p.businessId, p.ownerId]);
    if (openings.length) {
      copies.push({ table: "acct_owner_accounts (opening balances)", rows: openings });
      removed.push({ label: "account opening balances", rows: openings.length });
    }
    for (const c of copies) {
      if (!c.rows.length) continue;
      await conn.execute(
        `INSERT INTO acct_personal_history (legal_business_id, owner_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, 'MY_MONEY_STARTED_AGAIN', 'PERSONAL_COPY', NULL, ?)`,
        [p.businessId, p.ownerId, JSON.stringify({ table: c.table, rows: c.rows }, (_k, v) => (typeof v === "bigint" ? v.toString() : v))]);
    }
    for (const k of KINDS) {
      if (!copies.some((c) => c.table === k.table)) continue;
      await conn.execute(`DELETE FROM ${k.table} WHERE ${k.where}`, [p.businessId, p.ownerId]);
    }
    if (openings.length) {
      await conn.execute(`UPDATE acct_owner_accounts SET opening_balance = 0, opening_date = NULL WHERE ${OPENING_WHERE}`, [p.businessId, p.ownerId]);
    }
    await conn.execute(
      `INSERT INTO acct_personal_history (legal_business_id, owner_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, 'MY_MONEY_STARTED_AGAIN', 'PERSONAL_ALL', NULL, ?)`,
      [p.businessId, p.ownerId, JSON.stringify({ removed })]);
    await conn.commit();
    return { ok: true, removed };
  } catch (e) {
    await conn.rollback().catch(() => undefined);
    console.error("Start My money again failed; nothing was removed:", e);
    return { ok: false, why: "failed" };
  } finally {
    conn.release();
  }
}
