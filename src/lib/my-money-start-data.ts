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

/** `openedAfter` (review D28, 21 Dec 2026): the account's own opening date is on or after the start, so it has no start morning to set. */
export type StartRow = { accountId: number; name: string; kind: string; foundNow: bigint; typed: bigint | null; drift: boolean; openedAfter: boolean };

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
    const openedAfter = a.openingDate !== null && a.openingDate >= start;
    return { accountId: a.id, name: a.name, kind: a.kind, foundNow, typed: t, drift: !openedAfter && t !== null && t !== foundNow, openedAfter };
  });
}

/**
 * Sets the start date and, for each account given, its balance on the start morning (typed as shown by the bank or
 * card app; a card: what is owed). Adds one correcting line per account where needed, dated the day before the start.
 * Returns how many lines were added.
 */
/**
 * Author: Ravi Shanker Vidapalapati
 * Change (21 Dec 2026, review D28 follow-up, D30 round): the typed balances are bound to the start date they were typed
 * for. Before: the screen only warned that balances belong to one date; the server saved them for whatever date came
 * with them (changed in the date box, or changed in another window). Now: balances are saved only when the date sent
 * with them, the date the screen showed them for (balancesFor) and the saved start read under the lock are the same.
 */
export class StartChanged extends Error {}
export async function setStart(db: Pool, businessId: number, ownerId: number, start: string, today: string, typed: Map<number, bigint>, balancesFor: string): Promise<{ added: number }> {
  if (balancesFor !== start) throw new StartChanged(`The balances were typed for ${shortDate(balancesFor || start)}, not ${shortDate(start)}.`);
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    // One start at a time for this owner: the settings row is the lock. The insert-or-touch takes it exclusively in one
    // step (review D28, 21 Dec 2026: a shared lock first, then FOR UPDATE, deadlocked two saves at the same moment).
    await conn.execute(`INSERT INTO acct_personal_settings (legal_business_id, owner_user_id, start_date) VALUES (?, ?, NULL) ON DUPLICATE KEY UPDATE owner_user_id = owner_user_id`, [businessId, ownerId]);
    const [saved] = await conn.execute<Row[]>(`SELECT DATE_FORMAT(start_date, '%Y-%m-%d') AS d FROM acct_personal_settings WHERE legal_business_id = ? AND owner_user_id = ? FOR UPDATE`, [businessId, ownerId]);
    const savedStart = saved[0]?.d ? String(saved[0].d) : null;
    if (savedStart !== balancesFor) throw new StartChanged(`The start date is now ${savedStart ? shortDate(savedStart) : "not set"}; the balances were typed for ${shortDate(balancesFor)}.`);
    // Read under the lock: a start saved by another press is committed and seen here, so it is not added twice.
    const data = await loadPersonalMoney(conn, businessId, ownerId, today);
    const byId = new Map(data.accounts.map((a) => [a.id, a]));
    let added = 0;
    for (const [accountId, typedValue] of typed) {
      const a = byId.get(accountId);
      if (!a) throw new Error(`Account ${accountId} is not one of yours.`);
      // Review D28 (21 Dec 2026): an account opened on or after the start keeps its own opening figure; nothing to set.
      if (a.openingDate !== null && a.openingDate >= start) continue;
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
  // Review D28 (21 Dec 2026): under the owner's lock, so a money save at the same moment sees the old or the new date, never half.
  await withOwnerLock(db, businessId, ownerId, async (conn) => {
    await conn.execute(`UPDATE acct_personal_settings SET start_date = ? WHERE legal_business_id = ? AND owner_user_id = ?`, [start, businessId, ownerId]);
    return null;
  });
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (21 Dec 2026, review D28 edge cases): one locked save of the owner's money. Takes the owner's settings row as
 * the lock (the same lock the start takes), reads the start date under it, and runs `work` on that connection in one
 * transaction. Before: the start date was read separately from the save, so a start changed at the same moment was not
 * seen; and a loan or investment and its money line were two separate saves. Now: either everything is saved, or
 * nothing, and always against the start date as it stands. `work` returns a problem (nothing saved) or null.
 * Before migration 146 there is no start and no lock row: the work still runs in one transaction.
 */
export async function withOwnerLock(db: Pool, businessId: number, ownerId: number, work: (conn: PoolConnection, start: string | null) => Promise<string | null>): Promise<string | null> {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    let start: string | null = null;
    try {
      await conn.execute(`INSERT INTO acct_personal_settings (legal_business_id, owner_user_id, start_date) VALUES (?, ?, NULL) ON DUPLICATE KEY UPDATE owner_user_id = owner_user_id`, [businessId, ownerId]);
      const [rows] = await conn.execute<Row[]>(
        `SELECT DATE_FORMAT(start_date, '%Y-%m-%d') AS d FROM acct_personal_settings WHERE legal_business_id = ? AND owner_user_id = ? FOR UPDATE`, [businessId, ownerId]);
      start = rows[0]?.d ? String(rows[0].d) : null;
    } catch (e) {
      if (!isMissingTable(e) && !isMissingColumn(e)) throw e;
    }
    const problem = await work(conn, start);
    if (problem) await conn.rollback(); else await conn.commit();
    return problem;
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  } finally {
    conn.release();
  }
}
