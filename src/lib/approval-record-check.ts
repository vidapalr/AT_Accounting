/**
 * Author: Ravi Shanker Vidapalapati
 * Created (15 Dec 2026, tracker 1.60, review 09 D9-01): before an approval request is marked "Approved and posted",
 * the record it points to is read back and checked: it exists, it is the right kind, it belongs to the request's
 * company, it is not void, and its amount is the approved amount. Before: a reference found under the request's
 * operation key was trusted as it was, so a missing or different expense could still show "Approved and posted".
 * Now: any mismatch holds the request as NEEDS_CHECK ("Needs checking") with the reason; it is never posted again.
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

  if (type === "EXPENSE") {
    if (!id || id <= 0) return null;
    // Read by id alone, so an expense of another company is reported as such rather than as "missing".
    const [rows] = await conn.execute<Row[]>(
      `SELECT legal_business_id, expense_no, amount, status FROM acct_expenses WHERE id = ? LOCK IN SHARE MODE`, [id]);
    const r = rows[0];
    if (!r) return { type, id, no, businessId, amountPaise: 0n, rows: 0, voidRows: 0 };
    return {
      type, id, no: r.expense_no === null ? no : String(r.expense_no), businessId: Number(r.legal_business_id),
      amountPaise: decimalToPaise(String(r.amount)) ?? -1n, rows: 1, voidRows: String(r.status) === "VOID" ? 1 : 0,
    };
  }

  if (type === "SUPPLIER_PAYMENT") {
    if (!no) return null;
    const [rows] = await conn.execute<Row[]>(
      `SELECT legal_business_id, amount, status FROM acct_purchase_payments WHERE BINARY batch_no = BINARY ? LOCK IN SHARE MODE`, [no]);
    if (rows.length === 0) return { type, id: null, no, businessId, amountPaise: 0n, rows: 0, voidRows: 0 };
    const companies = new Set(rows.map((r) => Number(r.legal_business_id)));
    let sum = 0n;
    let voids = 0;
    for (const r of rows) {
      if (String(r.status) === "VOID") voids++;
      else sum += decimalToPaise(String(r.amount)) ?? 0n;
    }
    return {
      type, id: null, no, businessId: companies.size === 1 ? [...companies][0] : -1,
      amountPaise: sum, rows: rows.length, voidRows: voids,
    };
  }
  // Any other type (for example an APPROVAL_REQUEST or PURCHASE reference) is reported as the wrong kind.
  return { type, id, no, businessId, amountPaise: 0n, rows: 1, voidRows: 0 };
}
