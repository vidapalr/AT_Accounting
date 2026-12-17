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
import { approvalKey, PAYMENT_PART } from "@/lib/operation-keys";
import { decimalToPaise, RECORD_TYPE, SUPPLIER_ACCOUNT_FIELDS, type FoundRecord } from "@/lib/approval-record-rules";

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
  return findRecordByKey(conn, businessId, approvalKey(requestId), kind, fallback);
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (17 Dec 2026, tracker 1.70, review D18 "use the same complete verification routine"): the same read as
 * findPostedRecord, for any one-time reference (an approval's, a form's or an assistant draft's), so a repeated form,
 * a lost connection, an approval and an assistant retry all compare the saved expense or supplier payment by the same
 * rules (recordProblem: kind, company, cancelled rows, amount, details, the payment saved with it and its accounts).
 */
export async function findRecordByKey(
  conn: PoolConnection,
  businessId: number,
  key: string,
  kind: string,
  fallback: { id: number | null; no: string | null }
): Promise<FoundRecord | null> {
  let type: string | null = RECORD_TYPE[kind] ?? null;
  let id = fallback.id;
  let no = fallback.no;
  let keysReadable = false; // false: migration 135 not run, so no link can exist
  let expectedPaymentId: number | null = null;
  try {
    const [keys] = await conn.execute<Row[]>(
      `SELECT legal_business_id, record_type, record_id, record_no, link FROM acct_operation_keys
        WHERE legal_business_id = ? AND op_key = ? LOCK IN SHARE MODE`, [businessId, key]);
    const k = keys[0];
    keysReadable = true;
    if (k && k.record_type !== null) {
      type = String(k.record_type);
      id = k.record_id === null ? null : Number(k.record_id);
      no = k.record_no === null ? null : String(k.record_no);
      // Tracker 1.60 (review of 15 Dec 20:45, point C): the payment the save itself named, if any.
      const m = /[?&]payment=([1-9]\d*)(?:&|$)/.exec(String(k.link ?? ""));
      expectedPaymentId = m ? Number(m[1]) : null;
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
      `SELECT expense_no, amount, status, category, description, payee_name, DATE_FORMAT(expense_date, '%Y-%m-%d') AS d,
              UNIX_TIMESTAMP(created_at) AS saved_at, division_id, branch_id, allocation_level
         FROM acct_expenses WHERE id = ? AND legal_business_id = ? LOCK IN SHARE MODE`, [id, businessId]);
    const r = rows[0];
    if (!r) return { type, id, no, businessId, amountPaise: 0n, rows: 0, voidRows: 0 };
    /*
     * Author: Ravi Shanker Vidapalapati
     * Change (15 Dec 2026, tracker 1.60, review D12-01): every payment row of the expense is read, with its amount,
     * status and accounts. Before: only the cash drawer of the payments not cancelled. Now: the amounts are added up
     * and the accounts compared (expensePaymentProblem, and the shop spending rule).
     */
    const [pays] = await conn.execute<Row[]>(
      `SELECT id, amount, status, cash_account_id, bank_account_id, funding_party_id, payment_source, payment_method,
              DATE_FORMAT(payment_date, '%Y-%m-%d') AS d, payment_reference, UNIX_TIMESTAMP(created_at) AS saved_at
         FROM acct_expense_payments WHERE expense_id = ? AND legal_business_id = ? ORDER BY id LOCK IN SHARE MODE`,
      [id, businessId]);
    const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
    // Tracker 1.60 (review "original expense payment identity"): the payment linked as saved with the expense.
    // null = no link row (saved before links existed, unpaid, link removed, or 135 not run).
    let linkedPaymentId: number | null = null;
    if (keysReadable) try {
      const [ln] = await conn.execute<Row[]>(
        `SELECT record_id FROM acct_operation_keys WHERE legal_business_id = ? AND op_key = ? AND record_type = 'EXPENSE_PAYMENT' LOCK IN SHARE MODE`,
        [businessId, `${key}-${PAYMENT_PART}`]);
      linkedPaymentId = ln[0] ? Number(ln[0].record_id) : null;
    } catch (e) {
      if (!isMissingTable(e)) throw e;
    }
    return {
      type, id, no: r.expense_no === null ? no : String(r.expense_no), businessId,
      amountPaise: decimalToPaise(String(r.amount)) ?? -1n, rows: 1, voidRows: String(r.status) === "VOID" ? 1 : 0,
      category: r.category === null ? null : String(r.category),
      description: r.description === null ? null : String(r.description),
      payee: r.payee_name === null ? null : String(r.payee_name),
      date: r.d === null ? null : String(r.d),
      // Review D18 (17 Dec 2026): draft or confirmed, and the place the cost was booked to.
      status: String(r.status ?? ""), divisionId: num(r.division_id), branchId: num(r.branch_id), level: r.allocation_level === null || r.allocation_level === undefined ? null : String(r.allocation_level),
      payments: pays.map((x) => ({
        id: Number(x.id), amountPaise: decimalToPaise(String(x.amount)) ?? -1n, void: String(x.status) === "VOID",
        cash: num(x.cash_account_id), bank: num(x.bank_account_id), party: num(x.funding_party_id),
        source: String(x.payment_source ?? ""), method: String(x.payment_method ?? ""),
        date: x.d === null ? null : String(x.d), reference: x.payment_reference === null ? null : String(x.payment_reference),
        savedAt: num(x.saved_at),
      })),
      linkedPaymentId, expectedPaymentId, savedAt: num(r.saved_at),
    };
  }

  if (type === "SUPPLIER_PAYMENT") {
    if (!no) return null;
    const [rows] = await conn.execute<Row[]>(
      `SELECT p.purchase_id, p.amount, p.status, DATE_FORMAT(p.payment_date, '%Y-%m-%d') AS d, h.supplier_id, p.payment_method, p.payment_source,
              p.source_bank_account_id, p.source_cash_account_id, p.funding_party_id, p.funding_agreement_id, p.owner_account_id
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
      // Tracker 1.60 (review D12-02): the exact accounts of every row not cancelled, as text ("" when empty).
      accounts: rows.filter((r) => String(r.status) !== "VOID").map((r) => Object.fromEntries(
        Object.keys(SUPPLIER_ACCOUNT_FIELDS).map((f) => [f, r[f] === null || r[f] === undefined ? "" : String(r[f])]))),
    };
  }
  // Any other type (for example an APPROVAL_REQUEST or PURCHASE reference) is reported as the wrong kind.
  return { type, id, no, businessId, amountPaise: 0n, rows: 1, voidRows: 0 };
}
