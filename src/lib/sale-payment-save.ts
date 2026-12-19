/**
 * Author: Ravi Shanker Vidapalapati
 * Created (19 Dec 2026, tracker 1.70 part 2c): taking a payment against a saved bill, moved out of
 * sale-payment-actions.ts so it runs on a real test database through the same code the screen uses. The rules are
 * unchanged (never more than the bill unless the customer is known, the extra kept as credit we owe them; not before
 * the bill's date; notes counted for cash), except:
 *  - the company lock is taken first, then the form's one-time reference is claimed in the same transaction;
 *  - the same form again (double press, resent form) is answered by reading back what was saved and comparing it:
 *    the bill, date, method, bank or drawer, reference and the amount (the payment on the bill, plus any extra kept
 *    as the customer's credit); a cancelled payment or credit is "needs checking". Nothing is saved twice;
 *  - after an unclear error the same read-back is done before anything is said (saved / not saved / not yet known).
 * Before: none of this, so a double press could record the same money twice (the second as customer credit).
 */
import "server-only";
import type { Pool, PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";

import { HandoverError, saveCashHandover } from "@/lib/cash-handover-data";
import { canUseBranch, type ScopedUser } from "@/lib/scope";
import { findAfterError, NOT_SAVED_AFTER_ERROR, WAITING_TO_CONFIRM } from "@/lib/commit-recovery";
import { claimRequiredOperation, recordOperation, ReferenceRequired, type UsedOperation } from "@/lib/operation-keys";
import { checkSavedRecord, field } from "@/lib/saved-record-check";
import { splitPayment } from "@/lib/customer-credit-math";
import { lockCustomer } from "@/lib/customer-credit";
import { isMissingTable } from "@/lib/db-errors";
import { insertSalePayment, receivingAccount, rupeesText } from "@/lib/sale-payments";

type Row = RowDataPacket & Record<string, string | number | null>;

export type BillPaymentInput = {
  saleId: number; amount: bigint; method: string; account: string; date: string; reference: string; cashNotes: string; opKey: string | null;
};
export type BillPaymentResult = { result: string; why?: string };

const toPaise = (v: unknown): bigint => {
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(v ?? ""));
  if (!m) throw new Error(`Unreadable amount: ${String(v)}`);
  return BigInt(m[1]) * 100n + BigInt((m[2] ?? "").padEnd(2, "0"));
};

/**
 * Compares what the earlier try of this form saved with the form. The record named by the reference is the payment
 * on the bill (or, when the whole amount went to credit, the credit). When the payment is smaller than the form's
 * amount, the rest must be the customer's credit from the same save (same bill, date, method, account), not cancelled.
 */
async function compareSaved(q: Pick<PoolConnection, "execute">, businessId: number, used: UsedOperation, i: BillPaymentInput, acc: { bankId: number | null; cashId: number | null } | null): Promise<{ ok: true } | { ok: false; reason: string }> {
  const label = `Payment ${used.recordNo ?? ""}`.trim();
  if (!acc) return { ok: false, reason: `${label}: the account on this form cannot be read now` };
  if (used.recordType === "CUSTOMER_CREDIT") {
    return checkSavedRecord(q, "acct_customer_credits", businessId, used.recordId, {
      source_sale_id: field.id(i.saleId), entry_type: field.text("RECEIVED"), entry_date: field.date(i.date), amount: field.money(i.amount),
      payment_method: field.text(i.method), bank_account_id: field.id(acc.bankId, acc.bankId !== null), cash_account_id: field.id(acc.cashId, acc.cashId !== null),
      reference: field.ref(i.reference || null),
    }, { label, type: "CUSTOMER_CREDIT", usedType: used.recordType, cancelled: { column: "status", values: ["VOID"] },
      words: { source_sale_id: "bill", entry_date: "date", payment_method: "how", bank_account_id: "bank", cash_account_id: "cash drawer" } });
  }
  const base = await checkSavedRecord(q, "acct_sales_payments", businessId, used.recordId, {
    sale_id: field.id(i.saleId), payment_date: field.date(i.date), payment_method: field.text(i.method),
    bank_account_id: field.id(acc.bankId, acc.bankId !== null), cash_account_id: field.id(acc.cashId, acc.cashId !== null),
    payment_reference: field.ref(i.reference || null),
  }, { label, type: "SALE_PAYMENT", usedType: used.recordType, cancelled: { column: "status", values: ["VOID"] },
    words: { sale_id: "bill", payment_date: "date", payment_method: "how", bank_account_id: "bank", cash_account_id: "cash drawer", payment_reference: "reference" } });
  if (!base.ok) return base;
  const [p] = await q.execute<Row[]>(`SELECT CAST(amount AS CHAR) AS amount FROM acct_sales_payments WHERE legal_business_id = ? AND id = ?`, [businessId, used.recordId]);
  const onBill = toPaise(p[0]?.amount);
  if (onBill === i.amount) return { ok: true };
  if (onBill > i.amount) return { ok: false, reason: `${label}: the saved payment is more than this form's amount` };
  // The rest must be the customer's credit made by the same save.
  const rest = i.amount - onBill;
  const [c] = await q.execute<Row[]>(
    `SELECT id FROM acct_customer_credits
      WHERE legal_business_id = ? AND source_sale_id = ? AND entry_type = 'RECEIVED' AND status = 'RECORDED' AND entry_date = ?
        AND amount = ? AND payment_method = ? AND bank_account_id <=> ? AND cash_account_id <=> ? LIMIT 1`,
    [businessId, i.saleId, i.date, rupeesText(rest), i.method, acc.bankId, acc.cashId]);
  return c.length ? { ok: true } : { ok: false, reason: `${label}: ${rupeesText(onBill)} is on the bill, but the extra ${rupeesText(rest)} kept as the customer's credit is missing or was cancelled` };
}

export async function receiveBillPaymentCore(pool: Pool, user: ScopedUser & { id: number; legal_business_id: number }, i: BillPaymentInput): Promise<BillPaymentResult> {
  const businessId = user.legal_business_id;
  const saleId = i.saleId;
  let result = "failed";
  let why = "";
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [businessId]);
    const used = await claimRequiredOperation(conn, businessId, i.opKey, user.id);
    if (used) {
      const acc = await receivingAccount(conn, businessId, i.method, i.account, user);
      const v = await compareSaved(conn, businessId, used, i, acc);
      await conn.rollback();
      return v.ok ? { result: "already" } : { result: "needs-check", why: v.reason };
    }
    const [sales] = await conn.execute<Row[]>(
      `SELECT id, division_id, branch_id, customer_id, status, DATE_FORMAT(invoice_date, '%Y-%m-%d') AS invoice_date,
              ROUND(grand_total * 100) AS total_paise
         FROM acct_sales_headers
        WHERE legal_business_id = ? AND id = ?
        FOR UPDATE`,
      [businessId, saleId]
    );
    const sale = sales[0] && canUseBranch(user, Number(sales[0].division_id), sales[0].branch_id === null ? null : Number(sales[0].branch_id)) ? sales[0] : undefined;
    if (!sale) result = "invalid";
    else if (sale.status !== "POSTED") result = "not-posted";
    else {
      const [paid] = await conn.execute<Row[]>(
        `SELECT COALESCE(SUM(ROUND(amount * 100)), 0) AS paid_paise FROM acct_sales_payments WHERE legal_business_id = ? AND sale_id = ? AND status = 'RECORDED'`,
        [businessId, saleId]);
      const outstanding = BigInt(sale.total_paise as string | number) - BigInt(paid[0].paid_paise as string | number);
      const acc = await receivingAccount(conn, businessId, i.method, i.account, user);
      const bankId = acc?.bankId ?? null;
      const cashId = acc?.cashId ?? null;
      if (bankId === null && cashId === null) result = "invalid-account";
      else if (i.amount > outstanding && !sale.customer_id) result = "too-much"; // extra kept only as a known customer's credit
      else if (i.date < String(sale.invoice_date)) result = "invalid-date";
      else {
        const split = splitPayment(i.amount, outstanding);
        let record: { type: string; id: number } | null = null;
        if (split.toBill > 0n && acc) {
          const id = await insertSalePayment(conn, { businessId, userId: user.id, divisionId: Number(sale.division_id), saleId, date: i.date, method: i.method, acc, amount: split.toBill, reference: i.reference });
          record = { type: "SALE_PAYMENT", id };
        }
        if (split.toCredit > 0n) {
          await lockCustomer(conn, businessId, Number(sale.customer_id));
          const [c] = await conn.execute<ResultSetHeader>(
            `INSERT INTO acct_customer_credits
               (legal_business_id, division_id, customer_id, entry_type, entry_date, amount, payment_method,
                bank_account_id, cash_account_id, reference, source_sale_id, remarks, created_by)
             VALUES (?, ?, ?, 'RECEIVED', ?, ?, ?, ?, ?, ?, ?, 'Paid more than the bill', ?)`,
            [businessId, sale.division_id, Number(sale.customer_id), i.date, rupeesText(split.toCredit), i.method, bankId, cashId, i.reference || null, saleId, user.id]);
          record ??= { type: "CUSTOMER_CREDIT", id: c.insertId };
        }
        if (cashId) {
          await saveCashHandover(conn, { businessId, cashAccountId: cashId, date: i.date, direction: "IN", amountPaise: i.amount, json: i.cashNotes, source: "SALE_PAYMENT", sourceId: saleId, saleId, userId: user.id });
        }
        if (record) await recordOperation(conn, businessId, i.opKey, { type: record.type, id: record.id, no: `${record.type === "SALE_PAYMENT" ? "Bill payment" : "Customer credit"} ${record.id}`, link: `/accounting/sales/${saleId}` });
        await conn.commit();
        result = split.toCredit > 0n ? "ok-credit" : "ok";
      }
    }
    if (result !== "ok" && result !== "ok-credit") await conn.rollback();
  } catch (error) {
    await conn.rollback().catch(() => {});
    if (error instanceof HandoverError) result = "cash-notes";
    else if (error instanceof ReferenceRequired) result = error.why === "missing" ? "reload-form" : "no-protection";
    else if (isMissingTable(error)) result = "credit-setup";
    else {
      console.error("Receive sale payment failed:", error);
      const f = await findAfterError(pool, businessId, i.opKey);
      if (f.state === "unknown") { result = "unknown"; why = WAITING_TO_CONFIRM; }
      else if (f.state === "not-saved") { result = "failed"; why = NOT_SAVED_AFTER_ERROR; }
      else {
        const c = await pool.getConnection().catch(() => null);
        if (!c) { result = "unknown"; why = WAITING_TO_CONFIRM; }
        else {
          try {
            const acc = await receivingAccount(c, businessId, i.method, i.account, user);
            const v = await compareSaved(c, businessId, f.used, i, acc);
            if (v.ok) result = f.used.recordType === "CUSTOMER_CREDIT" ? "ok-credit" : "ok";
            else { result = "needs-check"; why = v.reason; }
          } catch { result = "unknown"; why = WAITING_TO_CONFIRM; } finally { c.release(); }
        }
      }
    }
  } finally {
    conn.release();
  }
  return why ? { result, why } : { result };
}
