/**
 * Author: Ravi Shanker Vidapalapati
 * Created (16 Dec 2026, tracker 1.70 "one-time reference on every money form"): saving one cash deposit (drawer to
 * bank), moved here from cash-deposit-actions.ts so the database tests run the real routine.
 *
 * Before: no reference, so a double click or a resent form deposited the same cash twice; and the checks (drawer,
 * bank, day closed, cash in the drawer) were read BEFORE the company lock, so two deposits at once could each pass
 * the "enough cash" check, or a closing saved meanwhile was missed.
 * Now: lock first; the form's one-time reference is claimed in the same transaction; every check is read under the
 * lock; on a repeat the saved deposit is read back and compared (checkSavedRecord) before "already saved" is shown,
 * a different or cancelled one is "needs checking" and nothing is saved again.
 */
import "server-only";
import type { Pool, PoolConnection, RowDataPacket } from "mysql2/promise";

import { audit } from "@/lib/audit";
import { nextCode } from "@/lib/codes";
import { paiseText } from "@/lib/cash-math";
import { cashInDrawer } from "@/lib/cash-deposit";
import { autoReverseForEdit } from "@/lib/ledger/reverse-in-tx";
import { claimRequiredOperation, recordOperation, ReferenceRequired, REOPEN_FORM } from "@/lib/operation-keys";
import { checkSavedRecord } from "@/lib/saved-record-check";

type Row = RowDataPacket & Record<string, string | number | null>;
class Stop extends Error {}

export type CashDepositInput = { accountId: number; bankId: number; date: string; amount: bigint; reference: string; note: string; opKey: string | null };
export type CashDepositResult =
  | { outcome: "saved"; no: string; id: number; drawer: string; bank: string }
  | { outcome: "already"; no: string } | { outcome: "needs-check"; no: string; reason: string }
  | { outcome: "refused"; message: string };

export async function saveCashDepositCore(pool: Pool, user: { id: number; legal_business_id: number }, i: CashDepositInput): Promise<CashDepositResult> {
  const businessId = user.legal_business_id;
  const conn: PoolConnection = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [businessId]);
    const used = await claimRequiredOperation(conn, businessId, i.opKey, user.id);
    if (used) {
      const v = await checkSavedRecord(conn, "acct_cash_deposits", businessId, used.recordId,
        { cash_account_id: i.accountId, bank_account_id: i.bankId, deposit_date: i.date, amount: paiseText(i.amount) },
        { label: `Deposit ${used.recordNo ?? ""}`.trim(), cancelled: { column: "status", values: ["CANCELLED"] }, words: { cash_account_id: "cash drawer", bank_account_id: "bank", deposit_date: "date" } });
      await conn.rollback();
      return v.ok ? { outcome: "already", no: used.recordNo ?? "" } : { outcome: "needs-check", no: used.recordNo ?? "", reason: v.reason };
    }
    const [drawer] = await conn.execute<Row[]>(`SELECT cash_name FROM acct_cash_accounts WHERE legal_business_id = ? AND id = ? AND status = 'ACTIVE'`, [businessId, i.accountId]);
    if (!drawer[0]) throw new Stop("That cash drawer is not available.");
    const [bank] = await conn.execute<Row[]>(
      `SELECT bank_name, account_number_last4 FROM acct_bank_accounts WHERE legal_business_id = ? AND id = ? AND ownership_type = 'BUSINESS' AND status = 'ACTIVE'`,
      [businessId, i.bankId]
    );
    if (!bank[0]) throw new Stop("Choose one of the group's bank accounts.");
    const [closed] = await conn.execute<Row[]>(
      `SELECT 1 FROM acct_cash_closings WHERE legal_business_id = ? AND cash_account_id = ? AND closing_date >= ? LIMIT 1`,
      [businessId, i.accountId, i.date]
    );
    if (closed.length) throw new Stop(`${drawer[0].cash_name} is already closed for ${i.date} or later. Use a later day, or enter it as "Cash taken away" when changing that closing.`);
    const have = await cashInDrawer(conn, businessId, i.accountId, i.date);
    if (have !== null && i.amount > have) {
      throw new Stop(`${drawer[0].cash_name} should hold only ₹${paiseText(have > 0n ? have : 0n)} on ${i.date}. Enter the sales or cash received first, or check the amount.`);
    }
    const no = await nextCode(conn, { table: "acct_cash_deposits", column: "deposit_no", prefix: "DEP-", width: 4, where: "legal_business_id = ?", params: [businessId] });
    const [res] = await conn.execute(
      `INSERT INTO acct_cash_deposits (legal_business_id, deposit_no, cash_account_id, bank_account_id, deposit_date, amount, reference, note, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [businessId, no, i.accountId, i.bankId, i.date, paiseText(i.amount), i.reference.slice(0, 120) || null, i.note.slice(0, 300) || null, user.id]
    );
    const id = Number((res as { insertId: number }).insertId);
    const bankName = `${bank[0].bank_name} ••${bank[0].account_number_last4 ?? ""}`;
    await audit(conn, {
      businessId, userId: user.id, action: "cash_deposit.create", subject: "cash_deposit", subjectId: id,
      details: { depositNo: no, drawer: drawer[0].cash_name, bank: bankName, date: i.date, amount: paiseText(i.amount), reference: i.reference },
    });
    await recordOperation(conn, businessId, i.opKey, { type: "CASH_DEPOSIT", id, no, link: "/accounting/cash-deposit" });
    await conn.commit();
    return { outcome: "saved", no, id, drawer: String(drawer[0].cash_name), bank: String(bank[0].bank_name) };
  } catch (e) {
    await conn.rollback().catch(() => {});
    if (e instanceof Stop) return { outcome: "refused", message: e.message };
    if (e instanceof ReferenceRequired) return { outcome: "refused", message: e.why === "missing" ? REOPEN_FORM : "Duplicate protection is not set up (database file 135). Nothing was saved." };
    if ((e as { code?: string }).code === "ER_NO_SUCH_TABLE") return { outcome: "refused", message: "Run database file 131_cash_deposits.sql in phpMyAdmin first." };
    throw e;
  } finally {
    conn.release();
  }
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Change (16 Dec 2026, tracker 1.70): the cancel of a deposit, moved here from cash-deposit-actions.ts unchanged in
 * its rules, so the database tests run Save against Cancel on the real routines. Under the company lock, the deposit
 * row locked, refused when already cancelled or the drawer is closed for that day; the books entry is reversed.
 */
export async function cancelCashDepositCore(pool: Pool, user: { id: number; legal_business_id: number }, id: number, reason: string): Promise<{ msg: string; err: string; account: number }> {
  const businessId = user.legal_business_id;
  const conn: PoolConnection = await pool.getConnection();
  let msg = "";
  let err = "";
  let account = 0;
  try {
    await conn.beginTransaction();
    await conn.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [businessId]);
    const [rows] = await conn.execute<Row[]>(
      `SELECT d.deposit_no, d.cash_account_id, DATE_FORMAT(d.deposit_date, '%Y-%m-%d') AS dd, d.amount, d.status
         FROM acct_cash_deposits d WHERE d.legal_business_id = ? AND d.id = ? FOR UPDATE`,
      [businessId, Number.isSafeInteger(id) ? id : 0]
    );
    const d = rows[0];
    if (!d || d.status !== "ACTIVE") throw new Error("STOP:That deposit was not found or is already cancelled.");
    account = Number(d.cash_account_id);
    const [closed] = await conn.execute<Row[]>(
      `SELECT 1 FROM acct_cash_closings WHERE legal_business_id = ? AND cash_account_id = ? AND closing_date >= ? LIMIT 1`,
      [businessId, account, d.dd]
    );
    if (closed.length) throw new Error(`STOP:The drawer is already closed for ${d.dd} or later, so this deposit is part of that count. Change that closing instead.`);
    const undone = await autoReverseForEdit(conn, { businessId, userId: user.id, sourceType: "CASH_DEPOSIT", sourceId: id, reason: `Cancelled: ${reason}` });
    if (!undone.ok) throw new Error(undone.reason === "period-closed" ? `STOP:The month of ${undone.journalNo ?? "that entry"} is closed.` : "STOP:The entry in the books could not be reversed. Nothing was changed.");
    await conn.execute(
      `UPDATE acct_cash_deposits SET status = 'CANCELLED', cancel_reason = ?, cancelled_by = ?, cancelled_at = NOW() WHERE legal_business_id = ? AND id = ?`,
      [reason, user.id, businessId, id]
    );
    await audit(conn, { businessId, userId: user.id, action: "cash_deposit.cancel", subject: "cash_deposit", subjectId: id, details: { depositNo: d.deposit_no, before: { status: "ACTIVE" }, after: { status: "CANCELLED" }, reason } });
    await conn.commit();
    msg = `${d.deposit_no} cancelled. The cash counts as in the drawer again.`;
  } catch (e) {
    await conn.rollback().catch(() => {});
    const m = e instanceof Error && e.message.startsWith("STOP:") ? e.message.slice(5) : null;
    if (!m) throw e;
    err = m;
  } finally {
    conn.release();
  }
  return { msg, err, account };
}
