/**
 * Author: Ravi Shanker Vidapalapati
 * Created (15 Dec 2026, tracker 1.60, review 09 D9-01): before an approval request is marked "Approved and posted",
 * the record it points to is read back and checked: it exists, it is the right kind, it belongs to the request's
 * company, it is not void, and its amount is the approved amount. Before: a reference found under the request's
 * operation key was trusted as it was, so a missing or different record could still show "Approved and posted".
 * Now: any mismatch holds the request as NEEDS_CHECK ("Needs checking") with the reason; it is never posted again.
 *
 * Change (15 Dec 2026, tracker 1.60, review D10-03): reads are limited to the request's company and also read the
 * details that identify the record (see findPostedRecord).
 *
 * The rule itself (recordProblem) is pure, in approval-record-rules.ts; findPostedRecord() reads the record inside
 * the posting transaction.
 */
import "server-only";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";

import { isMissingTable } from "@/lib/db-errors";
import { approvalKey } from "@/lib/operation-keys";
import { decimalToPaise, RECORD_TYPE, type FoundRecord } from "@/lib/approval-record-rules";

export { recordProblem } from "@/lib/approval-record-rules";

type Row = RowDataPacket & Record<string, unknown>;

/**
 * Reads the record a request was posted as. The operation key (migration 135) names it; when 135 is not run, the
 * posting's own result (expense id, or supplier batch number) is used. Reads with a shared lock inside the caller's
 * transaction, so a record being changed at the same moment is waited for.
 */
export async function findPostedRecord(
  conn: PoolConnection,
  businessId: number,
  requestId: number,
  kind: string,
  fallback: { id: number | null; no: string | null }
): Promise<FoundRecord | null> {
  let type: string | null = RECORD_TYPE[kind] ?? null;
  let id = fallback.id;
  let no = fallback.no;
  try {
    const [keys] = await conn.execute<Row[]>(
      `SELECT legal_business_id, record_type, record_id, record_no FROM acct_operation_keys
        WHERE legal_business_id = ? AND op_key = ? LOCK IN SHARE MODE`, [businessId, approvalKey(requestId)]);
    const k = keys[0];
    if (k && k.record_type !== null) {
      type = String(k.record_type);
      id = k.record_id === null ? null : Number(k.record_id);
      no = k.record_no === null ? null : String(k.record_no);
    }
  } catch (e) {
    if (!isMissingTable(e)) throw e; // 135 not run: use the posting's own result
  }
  if (!type) return null;

  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (15 Dec 2026, tracker 1.60, review D10-03): every read is limited to the request's company, and the details
   * that identify the record are read too (expense: category, description, payee; supplier payment: the supplier of
   * each bill paid, the bills and parts, the dates). Before: the expense was read by id alone and the supplier batch by
   * its number alone (any company), and only the total was compared. Now: a record outside the company is "not in this
   * company's books", and the same amount for a different supplier, bills or expense is refused (identityProblem).
   */
  if (type === "EXPENSE") {
    if (!id || id <= 0) return null;
    const [rows] = await conn.execute<Row[]>(
      `SELECT expense_no, amount, status, category, description, payee_name, DATE_FORMAT(expense_date, '%Y-%m-%d') AS d
         FROM acct_expenses WHERE id = ? AND legal_business_id = ? LOCK IN SHARE MODE`, [id, businessId]);
    const r = rows[0];
    if (!r) return { type, id, no, businessId, amountPaise: 0n, rows: 0, voidRows: 0 };
    // Tracker 1.60 (review D10 follow-up): the cash drawers the expense was paid from (payments not voided).
    const [pays] = await conn.execute<Row[]>(
      `SELECT cash_account_id FROM acct_expense_payments WHERE expense_id = ? AND legal_business_id = ? AND status <> 'VOID' LOCK IN SHARE MODE`,
      [id, businessId]);
    return {
      type, id, no: r.expense_no === null ? no : String(r.expense_no), businessId,
      amountPaise: decimalToPaise(String(r.amount)) ?? -1n, rows: 1, voidRows: String(r.status) === "VOID" ? 1 : 0,
      category: r.category === null ? null : String(r.category),
      description: r.description === null ? null : String(r.description),
      payee: r.payee_name === null ? null : String(r.payee_name),
      date: r.d === null ? null : String(r.d),
      cashAccountIds: pays.map((x) => (x.cash_account_id === null ? -1 : Number(x.cash_account_id))),
    };
  }

  if (type === "SUPPLIER_PAYMENT") {
    if (!no) return null;
    const [rows] = await conn.execute<Row[]>(
      `SELECT p.purchase_id, p.amount, p.status, DATE_FORMAT(p.payment_date, '%Y-%m-%d') AS d, h.supplier_id, p.payment_method, p.payment_source
         FROM acct_purchase_payments p
         LEFT JOIN acct_purchase_headers h ON h.id = p.purchase_id AND h.legal_business_id = p.legal_business_id
        WHERE p.legal_business_id = ? AND BINARY p.batch_no = BINARY ? LOCK IN SHARE MODE`, [businessId, no]);
    if (rows.length === 0) return { type, id: null, no, businessId, amountPaise: 0n, rows: 0, voidRows: 0 };
    let sum = 0n;
    let voids = 0;
    const parts: Record<string, bigint> = {};
    for (const r of rows) {
      if (String(r.status) === "VOID") { voids++; continue; }
      const p = decimalToPaise(String(r.amount)) ?? 0n;
      sum += p;
      const k = String(r.purchase_id);
      parts[k] = (parts[k] ?? 0n) + p;
    }
    return {
      type, id: null, no, businessId, amountPaise: sum, rows: rows.length, voidRows: voids, parts,
      // A bill with no supplier (missing header) counts as a different supplier (-1), never as a match.
      supplierIds: [...new Set(rows.map((r) => (r.supplier_id === null ? -1 : Number(r.supplier_id))))],
      dates: [...new Set(rows.map((r) => String(r.d)))],
      methods: [...new Set(rows.map((r) => String(r.payment_method)))],
      sources: [...new Set(rows.map((r) => String(r.payment_source)))],
    };
  }
  // Any other type (for example an APPROVAL_REQUEST or PURCHASE reference) is reported as the wrong kind.
  return { type, id, no, businessId, amountPaise: 0n, rows: 1, voidRows: 0 };
}
