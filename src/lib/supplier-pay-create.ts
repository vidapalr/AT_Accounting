import { randomBytes } from "node:crypto";
import { HandoverError, saveCashHandover } from "@/lib/cash-handover-data";
import { drawerCashOutProblem } from "@/lib/cash-deposit";
import { todayInIndia } from "@/lib/format";
import { paidDateProblem } from "@/lib/money-date";
import type { WorkScope } from "@/lib/scope";
import { refreshScreens } from "@/lib/refresh";
import type { RowDataPacket } from "mysql2";
import type { PoolConnection } from "mysql2/promise";

import { db } from "@/lib/db";
import { claimRequiredOperation, moneyFormKey, ReferenceRequired, recordOperation } from "@/lib/operation-keys";
import { markSchedulePaid, settleSchedule } from "@/lib/scheduled-payments";
import { getActiveDivisionId } from "@/lib/division-context";
import { billCreditSql } from "@/lib/supplier-ledger";
import {
  allocateOldestFirst,
  checkManualParts,
  type Allocation,
  type OpenBill,
} from "@/lib/supplier-pay-math";

const BASE = "/accounting/pay-supplier";

/** Thrown where the old code redirected, so the same code can run from a page or from an approval. */
export class SupplierPayOutcome extends Error {
  constructor(public url: string) { super(url); }
}
function redirect(url: string): never { throw new SupplierPayOutcome(url); }

export type SupplierPayUser = { id: number; legal_business_id: number; scope_division_id?: number | null; role?: string; scope?: WorkScope | null };
const METHODS = ["BANK_TRANSFER", "UPI", "CASH", "CHEQUE", "OTHER"];
const SOURCES = ["BUSINESS_BANK", "BUSINESS_CASH", "INVESTOR_BANK", "INVESTOR_CASH", "OWNER_PERSONAL"];

export function field(form: FormData, name: string): string {
  const v = form.get(name);
  return typeof v === "string" ? v.trim() : "";
}
function id(value: string): number | null {
  if (!/^[1-9]\d*$/.test(value)) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : null;
}
export function paiseOf(value: string): bigint | null {
  if (!/^\d{1,13}(?:\.\d{1,2})?$/.test(value)) return null;
  const [w, f = ""] = value.split(".");
  return BigInt(w) * 100n + BigInt(f.padEnd(2, "0"));
}
function toMoney(p: bigint): string {
  return `${p / 100n}.${String(p % 100n).padStart(2, "0")}`;
}
function validDate(v: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const [y, m, d] = v.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() + 1 === m && dt.getUTCDate() === d;
}

/** Records one payment to a supplier and spreads it over the bills. Saved as drafts, shown together. */
export async function paySupplierCore(
  user: SupplierPayUser,
  form: FormData,
  opts: { activeDivisionId?: number; guard?: (conn: PoolConnection) => Promise<void>; transfer?: { transferNo: string; paidTo: number } } = {}
): Promise<never> {
  const divisionId = opts.activeDivisionId ?? await getActiveDivisionId(user);
  const businessId = user.legal_business_id;

  const supplierId = id(field(form, "supplier_id"));
  const back: (code: string) => never = (code) =>
    redirect(`${BASE}?${supplierId ? `supplier=${supplierId}&` : ""}result=${code}`);

  const date = field(form, "payment_date");
  const amount = paiseOf(field(form, "amount"));
  const method = field(form, "payment_method");
  const source = field(form, "payment_source");
  const bankId = id(field(form, "source_bank_account_id"));
  const cashId = id(field(form, "source_cash_account_id"));
  const partyId = id(field(form, "funding_party_id"));
  const agreementId = id(field(form, "funding_agreement_id"));
  const payerName = field(form, "payer_name");
  const ownerAccountId = id(field(form, "owner_account_id"));
  const reference = field(form, "payment_reference");
  const evidence = field(form, "evidence_reference");
  const remarks = field(form, "remarks");
  // Tracker 1.71 (22 Dec 2026), Ravi Shanker Vidapalapati: the scheduled payment (Due to pay) this form settles, if any.
  // It travels in the form, so a payment sent for approval or made by a transfer settles it when it is really saved.
  const scheduledId = id(field(form, "scheduled_id"));
  const scheduledVersion = id(field(form, "scheduled_version")); // review D33-07: the plan's version shown on the form

  let treatment = "NONE";
  if (source === "INVESTOR_BANK" || source === "INVESTOR_CASH") {
    treatment = agreementId === null ? "TEMPORARY_ADVANCE" : "AGREEMENT";
  } else if (source === "OWNER_PERSONAL") {
    treatment = "OWNER_REIMBURSEMENT";
  }

  const sourceShapeOk =
    source === "BUSINESS_BANK" ? bankId !== null && cashId === null && partyId === null && agreementId === null
    : source === "BUSINESS_CASH" ? cashId !== null && bankId === null && partyId === null && agreementId === null
    : source === "INVESTOR_BANK" ? bankId !== null && cashId === null && partyId !== null
    : source === "INVESTOR_CASH" ? bankId === null && cashId === null && partyId !== null
    : source === "OWNER_PERSONAL" ? bankId === null && cashId === null && partyId === null && agreementId === null && payerName.length >= 2
    : false;

  if (
    supplierId === null || !validDate(date) || amount === null || amount <= 0n ||
    // Review D17 (17 Dec 2026): no payment dated after today (money-date.ts).
    paidDateProblem(date, todayInIndia()) !== null ||
    !METHODS.includes(method) || !SOURCES.includes(source) || !sourceShapeOk ||
    payerName.length > 160 || reference.length > 120 || evidence.length > 255 || remarks.length > 500
  ) {
    back("invalid");
  }

  // Parts typed by hand, if any: fields named part_<billId>.
  const typed: Allocation[] = [];
  for (const [key, value] of form.entries()) {
    if (!key.startsWith("part_") || typeof value !== "string" || value.trim() === "") continue;
    const billId = id(key.slice(5));
    const p = paiseOf(value.trim());
    if (billId === null || p === null) back("invalid");
    typed.push({ id: billId!, amount: p! });
  }

  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (14 Dec 2026, tracker 1.54, review 04): an approved request posts with its fixed reference (op_key).
   * Before: posting an approval again (after an interruption) made a second supplier payment. Now: the reference is
   * claimed with the payment in one transaction; a second try opens the batch made the first time.
   */
  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (16 Dec 2026, tracker 1.61 review D16b "missing form reference"): the reference is the approval's or
   * assistant draft's (op_key) or, for the screen form, its one-time token (submit_token), and it is REQUIRED.
   * Before: only op_key was read, so a supplier payment typed on the screen had no double-tap protection at all, and a
   * missing reference was treated as a fresh save. Now: missing or not valid, or the protection table missing:
   * refused ("reload-form"), nothing saved. Two real entries on two opened forms both save.
   */
  const opKey = moneyFormKey(form);
  const ALREADY = Symbol("already-saved");
  const SCHEDULE = Symbol("scheduled-payment-refused");
  const SENT = Symbol("already-sent-for-approval");
  const conn = await db.getConnection();
  let outcome = "failed";
  let why = "";
  let batchNo = "";

  try {
    await conn.beginTransaction();
    await conn.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [businessId]);
    // Tracker 1.59 part 5 (review 3.2), Ravi Shanker Vidapalapati: an approval's posting proves, inside this same
    // transaction, that it still owns the request (see approval-requests.ts postingGuard). Refused: nothing is saved.
    // It runs BEFORE the reference is claimed, so every posting locks the request first, then the reference (the same
    // order as the final result step): two attempts wait for each other instead of deadlocking.
    if (opts.guard) await opts.guard(conn);
    const used = await claimRequiredOperation(conn, businessId, opKey, user.id);
    // Review D16b: the same form was already sent for approval (above the limit then): it is not also saved here.
    if (used?.recordType === "APPROVAL_REQUEST") throw SENT;
    if (used) {
      batchNo = used.recordNo ?? "";
      throw ALREADY;
    }


    const bills: OpenBill[] = await supplierOpenBills(conn, businessId, divisionId, supplierId, true);
    const owed = bills.reduce((s, b) => s + b.due, 0n);
    /*
     * Author: Ravi Shanker Vidapalapati
     * Change (22 Dec 2026, tracker 1.71): paying a scheduled payment. Before: none. Now: the plan is locked after the
     * company and the supplier's bills, and must still be SCHEDULED for this supplier, division and amount; otherwise
     * nothing is saved and the reason is shown. It is marked PAID below in this same transaction.
     */
    if (scheduledId !== null && supplierId !== null && amount !== null) {
      const sp = await settleSchedule(conn, businessId, scheduledId, { kind: "SUPPLIER", targetId: supplierId, divisionId, amount, version: scheduledVersion });
      if (sp) { why = sp; throw SCHEDULE; }
    }

    let sourceValid = false;
    if (ownerAccountId !== null && source !== "OWNER_PERSONAL") {
      sourceValid = false;
    } else if (source === "BUSINESS_BANK" || source === "INVESTOR_BANK") {
      const [banks] = await conn.execute<RowDataPacket[]>(
        `SELECT ownership_type, funding_party_id, status FROM acct_bank_accounts
         WHERE legal_business_id = ? AND id = ?`,
        [businessId, bankId]
      );
      const b = banks[0];
      sourceValid = Boolean(
        b && b.status === "ACTIVE" &&
        b.ownership_type === (source === "BUSINESS_BANK" ? "BUSINESS" : "INVESTOR") &&
        (source === "BUSINESS_BANK" || Number(b.funding_party_id) === partyId)
      );
    } else if (source === "BUSINESS_CASH") {
      const [c] = await conn.execute<RowDataPacket[]>(
        `SELECT id FROM acct_cash_accounts WHERE legal_business_id = ? AND id = ? AND status = 'ACTIVE'`,
        [businessId, cashId]
      );
      sourceValid = c.length === 1;
    } else {
      sourceValid = true;
      if (ownerAccountId !== null) {
        const [oa] = await conn.execute<RowDataPacket[]>(
          `SELECT id FROM acct_owner_accounts WHERE legal_business_id = ? AND id = ? AND status = 'ACTIVE'`,
          [businessId, ownerAccountId]
        );
        sourceValid = oa.length === 1;
      }
    }
    if (sourceValid && partyId !== null) {
      const [p] = await conn.execute<RowDataPacket[]>(
        `SELECT id FROM acct_funding_parties WHERE legal_business_id = ? AND id = ?`,
        [businessId, partyId]
      );
      sourceValid = p.length === 1;
    }
    if (sourceValid && agreementId !== null) {
      const [a] = await conn.execute<RowDataPacket[]>(
        `SELECT party_id, division_id, branch_id, status,
                DATE_FORMAT(effective_from, '%Y-%m-%d') AS starts_on,
                DATE_FORMAT(effective_to, '%Y-%m-%d') AS ends_on
         FROM acct_funding_agreements WHERE legal_business_id = ? AND id = ?`,
        [businessId, agreementId]
      );
      const ag = a[0];
      sourceValid = Boolean(
        ag && ag.status === "ACTIVE" && Number(ag.party_id) === partyId &&
        // A branch agreement (partner branch) is fine: the money counts for that branch.
        (ag.division_id === null || Number(ag.division_id) === divisionId) &&
        ag.starts_on <= date &&
        (ag.ends_on === null || ag.ends_on >= date)
      );
    }

    let parts: Allocation[] = [];
    if (!sourceValid) {
      outcome = "source-invalid";
    } else if (amount! > owed) {
      outcome = "more-than-owed";
    } else if (typed.length > 0) {
      const check = checkManualParts(bills, typed, amount!);
      if (check === "ok") parts = typed;
      else outcome = check === "total-differs" ? "parts-differ" : "part-too-big";
    } else {
      parts = allocateOldestFirst(bills, amount!).allocations;
    }

    if (parts.length > 0) {
      let duplicate = false;
      if (reference) {
        const [d] = await conn.execute<RowDataPacket[]>(
          `SELECT p.id FROM acct_purchase_payments p
           JOIN acct_purchase_headers h ON h.id = p.purchase_id AND h.legal_business_id = p.legal_business_id
           WHERE p.legal_business_id = ? AND h.supplier_id = ? AND p.payment_source = ?
             AND p.payment_reference = ? AND p.status <> 'VOID' LIMIT 1`,
          [businessId, supplierId, source, reference]
        );
        duplicate = d.length > 0;
      }
      /*
       * Author: Ravi Shanker Vidapalapati
       * Change (17 Dec 2026, tracker 1.70, review D17): a payment from a cash drawer is checked against the cash that
       * physically leaves it (the amount plus any change sent back by UPI) on every day from its date to today
       * (drawerCashOutProblem, under the company lock already held). Before: not checked.
       */
      const cashProblem = !duplicate && cashId ? await drawerCashOutProblem(conn, { businessId, cashAccountId: Number(cashId), date, amountPaise: amount!, cashNotes: field(form, "cash_notes") }) : null;
      if (cashProblem) {
        outcome = "no-cash";
        why = cashProblem;
      } else if (duplicate) {
        outcome = "duplicate-reference";
      } else {
        batchNo = "ATX-BATCH-" + randomBytes(6).toString("hex").toUpperCase();
        let firstPaymentId = 0;
        for (const part of parts) {
          const paymentNo = "ATX-PAY-" + randomBytes(8).toString("hex").toUpperCase();
          const [made] = await conn.execute(
            `INSERT INTO acct_purchase_payments (
               legal_business_id, division_id, purchase_id, payment_no, payment_date, amount,
               payment_method, payment_source, funding_treatment, source_bank_account_id,
               source_cash_account_id, funding_party_id, funding_agreement_id, payer_name,
               payment_reference, evidence_reference, remarks, cutover_treatment, status,
               created_by, batch_no
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'UNREVIEWED', 'DRAFT', ?, ?)`,
            [
              businessId, divisionId, part.id, paymentNo, date, toMoney(part.amount),
              method, source, treatment, bankId, cashId, partyId, agreementId,
              payerName || null, reference || null, evidence || null, remarks || null,
              user.id, batchNo,
            ]
          );
          if (!firstPaymentId) firstPaymentId = (made as { insertId: number }).insertId;
        }
        // Notes counted when paid from a cash drawer (change in notes or sent back by UPI), once for the whole payment.
        if (cashId) {
          await saveCashHandover(conn, {
            businessId, cashAccountId: Number(cashId), date, direction: "OUT", amountPaise: amount!, json: field(form, "cash_notes"),
            source: "SUPPLIER_PAYMENT", sourceId: firstPaymentId, userId: user.id,
          });
        }
        /*
         * Author: Ravi Shanker Vidapalapati
         * Change (16 Dec 2026, tracker 1.70, review D16e): a Pay a person part saves their account and the transfer
         * number with the payment, in this same transaction. Before: Pay a person wrote them onto the batch afterwards
         * (and also onto a batch found again by its reference), so a wrong payment could be corrected before it was
         * compared. Now: written only here, when the payment is made; a payment found again is only read and compared.
         */
        if (opts.transfer) {
          await conn.execute(
            `UPDATE acct_purchase_payments SET transfer_no = ?, paid_to_bank_account_id = ? WHERE legal_business_id = ? AND batch_no = ?`,
            [opts.transfer.transferNo, opts.transfer.paidTo, businessId, batchNo]
          );
        }
        if (ownerAccountId !== null) {
          await conn.execute(
            `UPDATE acct_purchase_payments SET owner_account_id = ? WHERE legal_business_id = ? AND batch_no = ?`,
            [ownerAccountId, businessId, batchNo]
          );
        }
        await conn.execute(
          `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json)
           VALUES (?, ?, 'SUPPLIER_PAYMENT_BATCH_CREATED', 'SUPPLIER', ?, ?)`,
          [businessId, user.id, supplierId, JSON.stringify({
            batch_no: batchNo, amount: toMoney(amount!), bills: parts.length, payment_source: source,
          })]
        );
        if (scheduledId !== null) await markSchedulePaid(conn, businessId, scheduledId, { type: "SUPPLIER_PAYMENT", id: null, no: batchNo, date, userId: user.id });
        await recordOperation(conn, businessId, opKey, { type: "SUPPLIER_PAYMENT", id: null, no: batchNo, link: `${BASE}/${batchNo}?result=created` });
        await conn.commit();
        outcome = "created";
      }
    }
    if (outcome !== "created") await conn.rollback();
  } catch (error) {
    await conn.rollback().catch(() => {});
    if (error === ALREADY) {
      outcome = "created"; // saved by the earlier try of the same approval
    } else if (error === SENT) {
      outcome = "already-sent";
    } else if (error === SCHEDULE) {
      outcome = "schedule"; // tracker 1.71: the plan was paid, cancelled or differs; `why` says which

    } else if (error instanceof ReferenceRequired) {
      outcome = "reload-form"; // review D16b: no reference, nothing saved
    } else {
      console.error("Supplier payment failed", error);
      outcome = error instanceof HandoverError ? "cash-notes" : "failed";
    }
  } finally {
    conn.release();
  }

  if (outcome === "created") {
    /*
     * Author: Ravi Shanker Vidapalapati
     * Change (15 Dec 2026, tracker 1.60, review "end-to-end supplier approval testing"): refreshing the purchases
     * screen may fail without changing the outcome. Before: a failure there (for example when an approval is posted
     * outside a page request) reported "could not save" for a payment that WAS saved and committed, inviting a second
     * entry. Now: the payment is reported as saved; the screen refreshes on the next visit.
     */
    refreshScreens("/accounting/purchases"); // shared helper since the review of 15 Dec 20:45
    redirect(`${BASE}/${batchNo}?result=created`);
  }
  if (why) redirect(`${BASE}?${supplierId ? `supplier=${supplierId}&` : ""}result=${outcome}&why=${encodeURIComponent(why.slice(0, 400))}`);
  back(outcome);
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Change (22 Dec 2026, tracker 1.71): moved out of paySupplierCore so a scheduled supplier payment checks the same open
 * bills (no copy of the query). Same query as before: posted bills of the supplier in the division, less credit, less
 * payments drafted or confirmed, oldest first; locked when `lock` (as the payment did).
 */
export async function supplierOpenBills(conn: PoolConnection, businessId: number, divisionId: number, supplierId: number, lock: boolean): Promise<OpenBill[]> {
  const [headers] = await conn.execute<RowDataPacket[]>(
    `SELECT h.id,
            CAST(COALESCE((SELECT SUM(l.line_amount) FROM acct_purchase_lines l
                            WHERE l.legal_business_id = h.legal_business_id
                              AND l.division_id = h.division_id AND l.purchase_id = h.id), 0)
                 - ${billCreditSql("h")} AS CHAR) AS total,
            CAST(COALESCE((SELECT SUM(p.amount) FROM acct_purchase_payments p
                            WHERE p.legal_business_id = h.legal_business_id
                              AND p.division_id = h.division_id AND p.purchase_id = h.id
                              AND p.status IN ('DRAFT','VERIFIED')), 0) AS CHAR) AS paid
     FROM acct_purchase_headers h
     WHERE h.legal_business_id = ? AND h.division_id = ? AND h.supplier_id = ? AND h.status = 'POSTED'
     ORDER BY COALESCE(h.received_date, h.invoice_date), h.id${lock ? "\n     FOR UPDATE" : ""}`,
    [businessId, divisionId, supplierId]
  );
  const bills: OpenBill[] = [];
  for (const h of headers) {
    const total = paiseOf(String(h.total));
    const paid = paiseOf(String(h.paid));
    if (total === null || paid === null) continue;
    if (total > paid) bills.push({ id: Number(h.id), due: total - paid });
  }
  return bills;
}
