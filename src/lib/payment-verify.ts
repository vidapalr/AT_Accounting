/**
 * Author: Ravi Shanker Vidapalapati
 * Created (16 Dec 2026, tracker 1.61 review D16d "verify the actual transaction"): the one routine that reads a
 * saved payment back and compares it with what it was meant to be, before anything says "saved". The same principle
 * as the approval checks (approval-requests.ts postingGuard), now shared by Pay a person and standalone investor
 * payments.
 *
 * Before: a payment found by its one-time reference was taken as the right one (a reference alone was proof).
 * Now: company, type, supplier or investor agreement, amount, the account it left from, their account, the transfer
 * number and "not cancelled" are compared; any difference is returned as a reason, and the caller holds the payment
 * under "Needs checking" instead of reporting it saved or making it again.
 */
import type { PoolConnection, RowDataPacket } from "mysql2/promise";

type Row = RowDataPacket & Record<string, unknown>;
type Q = Pick<PoolConnection, "execute">;
export type Verified = { ok: true } | { ok: false; reason: string };

const paise = (s: unknown) => { const [w, f = ""] = String(s ?? "0").split("."); const neg = w.startsWith("-"); const v = BigInt(w.replace("-", "")) * 100n + BigInt((f + "00").slice(0, 2)); return neg ? -v : v; };
const r2 = (p: bigint) => `${p / 100n}.${String(p % 100n).padStart(2, "0")}`;

/** A supplier payment batch (its rows, one per bill): same supplier, division, amount, bank, their account, transfer number, none void. */
export async function verifySupplierBatch(q: Q, businessId: number, batchNo: string, want: {
  supplierId: number; divisionId: number | null; amountPaise: bigint; bankId: number; paidTo: number | null; transferNo: string | null;
}): Promise<Verified> {
  const [rows] = await q.execute<Row[]>(
    `SELECT p.id, p.status, p.division_id, CAST(p.amount AS CHAR) AS amt, p.payment_source, p.source_bank_account_id, p.paid_to_bank_account_id, p.transfer_no, pu.supplier_id
       FROM acct_purchase_payments p LEFT JOIN acct_purchase_headers pu ON pu.id = p.purchase_id AND pu.legal_business_id = p.legal_business_id
      WHERE p.legal_business_id = ? AND p.batch_no = ?`, [businessId, batchNo]);
  if (rows.length === 0) return { ok: false, reason: `supplier payment ${batchNo} not found in this company` };
  const why: string[] = [];
  if (rows.some((r) => r.status === "VOID")) why.push("cancelled (void)");
  if (rows.some((r) => Number(r.supplier_id) !== want.supplierId)) why.push("another supplier");
  if (want.divisionId !== null && rows.some((r) => Number(r.division_id) !== want.divisionId)) why.push("another division");
  const total = rows.reduce((t, r) => t + paise(r.amt), 0n);
  if (total !== want.amountPaise) why.push(`amount ${r2(total)}, expected ${r2(want.amountPaise)}`);
  if (rows.some((r) => r.payment_source !== "BUSINESS_BANK" || Number(r.source_bank_account_id) !== want.bankId)) why.push("paid from another account");
  if (want.paidTo !== null && rows.some((r) => r.paid_to_bank_account_id !== null && Number(r.paid_to_bank_account_id) !== want.paidTo)) why.push("paid to another account of theirs");
  if (want.transferNo !== null && rows.some((r) => r.transfer_no !== null && String(r.transfer_no) !== want.transferNo)) why.push("belongs to another transfer");
  return why.length ? { ok: false, reason: `supplier payment ${batchNo}: ${why.join("; ")}` } : { ok: true };
}

/** An investor payment: same agreement, type, amount, bank, their account, transfer number, not void. */
export async function verifyFundingPayment(q: Q, businessId: number, transactionNo: string, want: {
  agreementId: number; kind: "PRINCIPAL_REPAID" | "RETURN_PAID"; amountPaise: bigint; bankId: number | null; cashId?: number | null; paidTo: number | null; transferNo: string | null;
}): Promise<Verified> {
  const [rows] = await q.execute<Row[]>(
    `SELECT status, agreement_id, transaction_type, CAST(amount AS CHAR) AS amt, bank_account_id, cash_account_id, paid_to_bank_account_id, transfer_no
       FROM acct_funding_transactions WHERE legal_business_id = ? AND transaction_no = ?`, [businessId, transactionNo]);
  const r = rows[0];
  if (!r) return { ok: false, reason: `investor payment ${transactionNo} not found in this company` };
  const why: string[] = [];
  if (r.status === "VOID") why.push("cancelled (void)");
  if (Number(r.agreement_id) !== want.agreementId) why.push("another agreement");
  if (r.transaction_type !== want.kind) why.push(`a ${String(r.transaction_type).toLowerCase().replace("_", " ")}, not a ${want.kind.toLowerCase().replace("_", " ")}`);
  if (paise(r.amt) !== want.amountPaise) why.push(`amount ${String(r.amt)}, expected ${r2(want.amountPaise)}`);
  if (want.bankId !== null && Number(r.bank_account_id) !== want.bankId) why.push("paid from another account");
  if (want.cashId != null && Number(r.cash_account_id) !== want.cashId) why.push("paid from another drawer");
  if (want.paidTo !== null && (r.paid_to_bank_account_id === null || Number(r.paid_to_bank_account_id) !== want.paidTo)) why.push("paid to another account of theirs");
  if (want.transferNo !== null && String(r.transfer_no ?? "") !== want.transferNo) why.push("belongs to another transfer");
  return why.length ? { ok: false, reason: `investor payment ${transactionNo}: ${why.join("; ")}` } : { ok: true };
}
