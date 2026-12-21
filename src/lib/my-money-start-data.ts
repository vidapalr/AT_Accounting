/**
 * Author: Ravi Shanker Vidapalapati
 * Created (21 Dec 2026, tracker 1.77): reading and saving the clean start of My money (migration 146). Private to the
 * owner who records it: every query is scoped to the owner, as the rest of My money (personal-money-actions.ts).
 *  - startOf: the owner's start date (null when not set, or before migration 146).
 *  - startCheck: for each account, the balance typed for the start morning and what My money has for that morning now
 *    ("drift" when something dated before the start changed afterwards: an account's opening figure, a backdated
 *    business entry).
 *  - setStart: saves the start date and the typed balances in one transaction under a lock on the owner's settings row,
 *    so two presses at once cannot both add a correcting line: the second sees the first's line and adds nothing.
 */
import "server-only";
import type { Pool, PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";

import { isMissingColumn, isMissingTable } from "@/lib/db-errors";
import { loadPersonalMoney } from "@/lib/personal-money-data";
import { rupeesText } from "@/lib/sale-payments";
import { toPaise } from "@/lib/reports/money";
import { balanceBefore, dayBefore, shortDate, startCorrection, typedBalance } from "@/lib/my-money-start";

type Row = RowDataPacket & Record<string, unknown>;

export async function startOf(db: Pool | PoolConnection, businessId: number, ownerId: number): Promise<string | null | "needs-146"> {
  try {
    const [rows] = await db.execute<Row[]>(
      `SELECT DATE_FORMAT(start_date, '%Y-%m-%d') AS d FROM acct_personal_settings WHERE legal_business_id = ? AND owner_user_id = ?`, [businessId, ownerId]);
    return rows[0]?.d ? String(rows[0].d) : null;
  } catch (e) {
    if (isMissingTable(e) || isMissingColumn(e)) return "needs-146";
    throw e;
  }
}

export type StartRow = { accountId: number; name: string; kind: string; foundNow: bigint; typed: bigint | null; drift: boolean };

/** Each account with what My money has for the start morning now, and what was typed for it (if anything). */
export async function startCheck(db: Pool, businessId: number, ownerId: number, start: string, today: string): Promise<StartRow[]> {
  const data = await loadPersonalMoney(db, businessId, ownerId, today);
  const typed = new Map<number, bigint>();
  try {
    const [rows] = await db.execute<Row[]>(
      `SELECT account_id, balance FROM acct_personal_start_balances WHERE legal_business_id = ? AND owner_user_id = ? AND start_date = ?`, [businessId, ownerId, start]);
    for (const r of rows) typed.set(Number(r.account_id), toPaise(String(r.balance)));
  } catch (e) {
    if (!isMissingTable(e)) throw e;
  }
  return data.accounts.map((a) => {
    const foundNow = balanceBefore(a.openingBalance, data.statements.get(a.id) ?? [], start);
    const t = typed.get(a.id) ?? null;
    return { accountId: a.id, name: a.name, kind: a.kind, foundNow, typed: t, drift: t !== null && t !== foundNow };
  });
}

/**
 * Sets the start date and, for each account given, its balance on the start morning (typed as shown by the bank or
 * card app; a card: what is owed). Adds one correcting line per account where needed, dated the day before the start.
 * Returns how many lines were added.
 */
export async function setStart(db: Pool, businessId: number, ownerId: number, start: string, today: string, typed: Map<number, bigint>): Promise<{ added: number }> {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    // One start at a time for this owner: the settings row is the lock.
    await conn.execute(`INSERT IGNORE INTO acct_personal_settings (legal_business_id, owner_user_id, start_date) VALUES (?, ?, NULL)`, [businessId, ownerId]);
    await conn.execute(`SELECT start_date FROM acct_personal_settings WHERE legal_business_id = ? AND owner_user_id = ? FOR UPDATE`, [businessId, ownerId]);
    // Read under the lock: a start saved by another press is committed and seen here, so it is not added twice.
    const data = await loadPersonalMoney(conn, businessId, ownerId, today);
    const byId = new Map(data.accounts.map((a) => [a.id, a]));
    let added = 0;
    for (const [accountId, typedValue] of typed) {
      const a = byId.get(accountId);
      if (!a) throw new Error(`Account ${accountId} is not one of yours.`);
      const wanted = typedBalance(a.kind, typedValue);
      const found = balanceBefore(a.openingBalance, data.statements.get(a.id) ?? [], start);
      const fix = startCorrection(found, wanted);
      let entryId: number | null = null;
      if (fix) {
        const [ins] = await conn.execute<ResultSetHeader>(
          `INSERT INTO acct_personal_entries (legal_business_id, owner_user_id, entry_date, kind, amount, interest_amount, account_id, note)
           VALUES (?, ?, ?, ?, ?, 0, ?, ?)`,
          [businessId, ownerId, dayBefore(start), fix.kind, rupeesText(fix.amount), accountId, `Balance set for the start on ${shortDate(start)}`]);
        entryId = ins.insertId;
        added++;
      }
      await conn.execute(
        `INSERT INTO acct_personal_start_balances (legal_business_id, owner_user_id, account_id, start_date, balance, found_balance, entry_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE balance = VALUES(balance), found_balance = VALUES(found_balance), entry_id = COALESCE(VALUES(entry_id), entry_id), set_at = CURRENT_TIMESTAMP`,
        [businessId, ownerId, accountId, start, signedText(wanted), signedText(found), entryId]);
    }
    await conn.execute(`UPDATE acct_personal_settings SET start_date = ? WHERE legal_business_id = ? AND owner_user_id = ?`, [start, businessId, ownerId]);
    await conn.commit();
    return { added };
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  } finally {
    conn.release();
  }
}

const signedText = (p: bigint) => (p < 0n ? `-${rupeesText(-p)}` : rupeesText(p));

/** Changes only the start date (no balances typed): e.g. moving it later. */
export async function setStartDateOnly(db: Pool, businessId: number, ownerId: number, start: string | null): Promise<void> {
  await db.execute(
    `INSERT INTO acct_personal_settings (legal_business_id, owner_user_id, start_date) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE start_date = VALUES(start_date)`,
    [businessId, ownerId, start]);
}
