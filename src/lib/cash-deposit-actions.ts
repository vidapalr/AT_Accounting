"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { canRedoCashClosing } from "@/lib/access";
import { cashAccountInScope } from "@/lib/scope";
import { audit } from "@/lib/audit";
import { nextCode } from "@/lib/codes";
import { paiseText, parseRupees } from "@/lib/cash-math";
import { todayInIndia } from "@/lib/format";
import { autoReverseForEdit } from "@/lib/ledger/reverse-in-tx";
import { cashInDrawer } from "@/lib/cash-deposit";

type Row = RowDataPacket & Record<string, string | number | null>;
const PAGE = "/accounting/cash-deposit";

function back(kind: "saved" | "error", msg: string, account?: number): never {
  redirect(`${PAGE}?${account ? `account=${account}&` : ""}${kind}=${encodeURIComponent(msg.slice(0, 260))}`);
}

/**
 * Deposit cash to bank: cash from a drawer to a group bank account at any time of the day. The drawer then
 * expects that much less at closing, and the books move it from the drawer to the bank by themselves.
 * Refused: a day already closed for that drawer (change the closing instead), a date in the future, more than
 * the cash the drawer should hold.
 */
export async function depositCashAction(form: FormData): Promise<void> {
  const user = await requireAccess("cash_closing");
  const businessId = user.legal_business_id;
  const text = (k: string) => String(form.get(k) ?? "").trim();
  const accountId = Number(text("cash_account_id"));
  const bankId = Number(text("bank_account_id"));
  const date = text("deposit_date");
  const reference = text("reference").slice(0, 120);
  const note = text("note").slice(0, 300);
  if (!Number.isSafeInteger(accountId) || accountId <= 0) back("error", "Choose the cash drawer.");
  if (!Number.isSafeInteger(bankId) || bankId <= 0) back("error", "Choose the bank account.", accountId);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > todayInIndia()) back("error", "Choose the day of the deposit (today or earlier).", accountId);
  let amount = 0n;
  try { amount = parseRupees(text("amount")); } catch { back("error", "Type the amount in rupees, like 100000.", accountId); }
  if (amount <= 0n) back("error", "Type the amount deposited.", accountId);
  if (!(await cashAccountInScope(user, businessId, accountId))) back("error", "That cash drawer is not yours to use.");

  const [drawer] = await db.execute<Row[]>(`SELECT cash_name FROM acct_cash_accounts WHERE legal_business_id = ? AND id = ? AND status = 'ACTIVE'`, [businessId, accountId]);
  if (!drawer[0]) back("error", "That cash drawer is not available.");
  const [bank] = await db.execute<Row[]>(
    `SELECT bank_name, account_number_last4 FROM acct_bank_accounts WHERE legal_business_id = ? AND id = ? AND ownership_type = 'BUSINESS' AND status = 'ACTIVE'`,
    [businessId, bankId]
  );
  if (!bank[0]) back("error", "Choose one of the group's bank accounts.", accountId);
  const [closed] = await db.execute<Row[]>(
    `SELECT 1 FROM acct_cash_closings WHERE legal_business_id = ? AND cash_account_id = ? AND closing_date >= ? LIMIT 1`,
    [businessId, accountId, date]
  );
  if (closed.length) back("error", `${drawer[0].cash_name} is already closed for ${date} or later. Use a later day, or enter it as "Cash taken away" when changing that closing.`, accountId);
  const have = await cashInDrawer(db, businessId, accountId, date);
  if (have !== null && amount > have) {
    back("error", `${drawer[0].cash_name} should hold only ₹${paiseText(have > 0n ? have : 0n)} on ${date}. Enter the sales or cash received first, or check the amount.`, accountId);
  }

  const conn: PoolConnection = await db.getConnection();
  let no = "";
  try {
    await conn.beginTransaction();
    await conn.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [businessId]);
    no = await nextCode(conn, { table: "acct_cash_deposits", column: "deposit_no", prefix: "DEP-", width: 4, where: "legal_business_id = ?", params: [businessId] });
    const [res] = await conn.execute(
      `INSERT INTO acct_cash_deposits (legal_business_id, deposit_no, cash_account_id, bank_account_id, deposit_date, amount, reference, note, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [businessId, no, accountId, bankId, date, paiseText(amount), reference || null, note || null, user.id]
    );
    await audit(conn, {
      businessId, userId: user.id, action: "cash_deposit.create", subject: "cash_deposit", subjectId: Number((res as { insertId: number }).insertId),
      details: { depositNo: no, drawer: drawer[0].cash_name, bank: `${bank[0].bank_name} ••${bank[0].account_number_last4 ?? ""}`, date, amount: paiseText(amount), reference },
    });
    await conn.commit();
  } catch (e) {
    await conn.rollback().catch(() => {});
    if ((e as { code?: string }).code === "ER_NO_SUCH_TABLE") back("error", "Run database file 131_cash_deposits.sql in phpMyAdmin first.", accountId);
    throw e;
  } finally {
    conn.release();
  }
  revalidatePath(PAGE);
  revalidatePath("/accounting/cash-closing");
  back("saved", `${no}: ₹${paiseText(amount)} deposited from ${drawer[0].cash_name} to ${bank[0].bank_name}. The drawer now expects that much less; it goes into the books by itself.`, accountId);
}

/**
 * Cancels a deposit entered by mistake (owner or accountant). Its entry in the books is reversed, nothing is
 * deleted. Refused once the drawer is closed for that day or later (change that closing instead).
 */
export async function cancelCashDepositAction(form: FormData): Promise<void> {
  const user = await requireAccess("cash_closing");
  if (!canRedoCashClosing(user.role)) back("error", "Only the owner or the accountant can cancel a deposit.");
  const businessId = user.legal_business_id;
  const id = Number(form.get("deposit_id"));
  const reason = String(form.get("reason") ?? "").trim().slice(0, 300);
  if (reason.length < 3) back("error", "Write why the deposit is cancelled.");
  const conn: PoolConnection = await db.getConnection();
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
  if (err) back("error", err, account || undefined);
  revalidatePath(PAGE);
  revalidatePath("/accounting/cash-closing");
  back("saved", msg, account);
}
