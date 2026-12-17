/**
 * Author: Ravi Shanker Vidapalapati
 * Created (16 Dec 2026, tracker 1.61 review D16c "Pay a person interrupted transfer"): the whole life of one Pay a
 * person transfer, kept in a permanent record (migration 139).
 *
 * Before: the form's one-time reference was saved on its own, then each part was made with no record of it, so
 *  - an interruption right after the reference made every retry say "already sent" though nothing was saved, and
 *  - when some parts saved and others failed, nothing said which.
 * Now:
 *  1. Start: in ONE transaction (company lock first) the reference, the transfer (number, total, from, to) and every
 *     part (PENDING) are saved. A second press of the same form finds this transfer and continues it.
 *  2. Each part not yet SAVED is made with its own reference (derived from the transfer's), so a part that was made
 *     but not marked (for example the confirmation was lost) is found again, never made twice. After each part the
 *     record says SAVED (with what it made) or FAILED (with why), and how many tries; every try is in the history.
 *  3. The transfer is SAVED when every part is, otherwise PARTLY_SAVED. "Finish this transfer" (or sending the same
 *     form again) reads the saved parts and makes only the missing ones.
 * The part makers are passed in (deps) so the tests can interrupt at every step; the screen uses the real ones.
 */
import "server-only";
import { randomUUID } from "node:crypto";
import type { Pool, PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";

import { claimRequiredOperation, formKey, recordOperation, ReferenceRequired, REOPEN_FORM, uuidFromKey } from "@/lib/operation-keys";
import { isMissingColumn, isMissingTable } from "@/lib/db-errors";
import { nextAfter, type TransferLine } from "@/lib/pay-person";
import { verifyFundingPayment, verifySupplierBatch, type Verified } from "@/lib/payment-verify";
import { paySupplierCore, SupplierPayOutcome } from "@/lib/supplier-pay-create";
import { createInvestorPaymentCore } from "@/lib/investor-payment-core";
import { findAfterError } from "@/lib/commit-recovery";

type Row = RowDataPacket & Record<string, unknown>;
type User = { id: number; legal_business_id: number };

export type TransferStart = {
  partyId: number; date: string; method: string; bankId: number; paidTo: number; reference: string; remarks: string; lines: TransferLine[];
};
export type PartRow = {
  partNo: number; kind: "SUPPLIER" | "CAPITAL" | "PROFIT"; supplierId: number | null; divisionId: number | null; agreementId: number | null;
  treatment: string | null; amountPaise: bigint; status: "PENDING" | "MAKING" | "SAVED" | "FAILED" | "CANCELLED" | "NEEDS_CHECK" | "CHECKED" | "CHECKED_PAID" | "CHECKED_NOT_PAID"; recordNo: string | null; lastError: string | null; attempts: number;
};
export type TransferState = { id: number; transferNo: string; partyId: number; status: "STARTED" | "PARTLY_SAVED" | "SAVED" | "CLOSED"; totalPaise: bigint; parts: PartRow[] };
/** What a part maker reports: made (or found already made, `no` = what it is), or not made with the reason. */
export type PartResult = { ok: true; no: string; type: string } | { ok: false; reason: string };
/** Run inside the payment's own transaction, before it is saved: throws when this try no longer owns the part. */
export type PartGuard = (conn: PoolConnection) => Promise<void>;
export type PartDeps = {
  supplier: (user: User, p: PartRow, t: TransferHead, opKey: string, guard: PartGuard) => Promise<PartResult>;
  investor: (user: User, p: PartRow, t: TransferHead, opKey: string, guard: PartGuard) => Promise<PartResult>;
  /** Test hook: called at named steps; throwing there is an interruption. */
  hook?: (step: "before-start-commit" | "after-start" | "before-part" | "after-part-made" | "before-part-history" | "after-part-marked", partNo?: number) => Promise<void> | void;
};
export type TransferHead = { id: number; transferNo: string; date: string; method: string; bankId: number; paidTo: number; reference: string; remarks: string; opKey: string };
export type TransferOutcome = { outcome: "done" | "partly" | "refused"; message: string; transfer?: TransferState };

const rupees = (p: bigint) => `${p / 100n}.${String(p % 100n).padStart(2, "0")}`;
const paise = (s: unknown) => { const [w, f = ""] = String(s).split("."); return BigInt(w) * 100n + BigInt((f + "00").slice(0, 2)); };
/** The reference of one part: fixed for the transfer and the part number, a valid form reference. */
export const partKey = (businessId: number, transferKey: string, partNo: number) => formKey(uuidFromKey(businessId, `${transferKey}:part:${partNo}`))!;

async function history(q: Pick<PoolConnection, "execute">, businessId: number, userId: number, action: string, transferId: number, details: Record<string, unknown>) {
  await q.execute(
    `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, ?, 'PAYMENT_TRANSFER', ?, ?)`,
    [businessId, userId, action, transferId, JSON.stringify(details)]);
}

/** Reads a transfer and its parts as saved now (the only thing a retry trusts). */
export async function readTransfer(q: Pick<PoolConnection, "execute">, businessId: number, by: { id?: number; opKey?: string }): Promise<(TransferState & { head: TransferHead }) | null> {
  const [t] = await q.execute<Row[]>(
    `SELECT id, op_key, transfer_no, party_id, DATE_FORMAT(payment_date, '%Y-%m-%d') AS d, payment_method, source_bank_account_id, paid_to_bank_account_id,
            payment_reference, remarks, CAST(total_amount AS CHAR) AS total, status
       FROM acct_payment_transfers WHERE legal_business_id = ? AND ${by.id ? "id = ?" : "op_key = ?"}`, [businessId, by.id ?? by.opKey ?? ""]);
  const h = t[0];
  if (!h) return null;
  const [p] = await q.execute<Row[]>(
    `SELECT part_no, part_kind, supplier_id, division_id, agreement_id, treatment, CAST(amount AS CHAR) AS amt, status, record_no, last_error, attempts
       FROM acct_payment_transfer_parts WHERE legal_business_id = ? AND transfer_id = ? ORDER BY part_no`, [businessId, h.id]);
  const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  return {
    id: Number(h.id), transferNo: String(h.transfer_no), partyId: Number(h.party_id), status: h.status as TransferState["status"], totalPaise: paise(h.total),
    parts: p.map((r) => ({ partNo: Number(r.part_no), kind: r.part_kind as PartRow["kind"], supplierId: n(r.supplier_id), divisionId: n(r.division_id), agreementId: n(r.agreement_id),
      treatment: r.treatment === null ? null : String(r.treatment), amountPaise: paise(r.amt), status: r.status as PartRow["status"], recordNo: r.record_no === null ? null : String(r.record_no),
      lastError: r.last_error === null ? null : String(r.last_error), attempts: Number(r.attempts) })),
    head: { id: Number(h.id), transferNo: String(h.transfer_no), date: String(h.d), method: String(h.payment_method), bankId: Number(h.source_bank_account_id), paidTo: Number(h.paid_to_bank_account_id),
      reference: String(h.payment_reference ?? ""), remarks: String(h.remarks ?? ""), opKey: String(h.op_key) },
  };
}

/**
 * Starts a transfer from a form (or finds the one this form started) and makes every missing part.
 * `formToken`: the form's one-time token, required.
 */
export async function runTransfer(pool: Pool, user: User, formToken: unknown, start: TransferStart, deps: PartDeps): Promise<TransferOutcome> {
  const businessId = user.legal_business_id;
  const key = formKey(formToken);
  if (!key) return { outcome: "refused", message: REOPEN_FORM };
  let transferId: number;
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [businessId]);
    const used = await claimRequiredOperation(conn, businessId, key, user.id);
    if (used) {
      // This form was sent before. Only a saved transfer record says what happened; the reference alone does not.
      const found = await readTransfer(conn, businessId, { opKey: key });
      await conn.rollback();
      if (!found) return { outcome: "refused", message: "This form was sent before this update, and what it saved cannot be read from here. Nothing was done again. Check the statement below and enter any missing part on a newly opened form." };
      transferId = found.id;
    } else {
      const total = start.lines.reduce((s, l) => s + l.amount, 0n);
      // The next number after the highest used anywhere (transfers, supplier payments, investor payments), under the lock.
      const [used2] = await conn.execute<Row[]>(
        `SELECT CONVERT(transfer_no USING utf8mb4) COLLATE utf8mb4_unicode_ci AS t FROM acct_payment_transfers WHERE legal_business_id = ?
         UNION ALL SELECT CONVERT(transfer_no USING utf8mb4) COLLATE utf8mb4_unicode_ci FROM acct_purchase_payments WHERE legal_business_id = ? AND transfer_no LIKE 'TRF-%'
         UNION ALL SELECT CONVERT(transfer_no USING utf8mb4) COLLATE utf8mb4_unicode_ci FROM acct_funding_transactions WHERE legal_business_id = ? AND transfer_no LIKE 'TRF-%'`, [businessId, businessId, businessId]);
      const transferNo = nextAfter(used2.map((r) => (r.t === null ? null : String(r.t))));
      const [ins] = await conn.execute<ResultSetHeader>(
        `INSERT INTO acct_payment_transfers (legal_business_id, op_key, transfer_no, party_id, payment_date, payment_method, source_bank_account_id, paid_to_bank_account_id, payment_reference, remarks, total_amount, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [businessId, key, transferNo, start.partyId, start.date, start.method, start.bankId, start.paidTo, start.reference || null, start.remarks || null, rupees(total), user.id]);
      transferId = ins.insertId;
      for (const [i, l] of start.lines.entries()) {
        await conn.execute(
          `INSERT INTO acct_payment_transfer_parts (legal_business_id, transfer_id, part_no, part_kind, supplier_id, division_id, agreement_id, treatment, amount)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [businessId, transferId, i + 1, l.kind, l.kind === "SUPPLIER" ? l.supplierId : null, l.kind === "SUPPLIER" ? l.divisionId : null,
           l.kind === "SUPPLIER" ? null : l.agreementId, l.kind === "PROFIT" ? (l.treatment ?? "PROFIT_SHARE") : null, rupees(l.amount)]);
      }
      await recordOperation(conn, businessId, key, { type: "PAYMENT_TRANSFER", id: transferId, no: transferNo, link: `/accounting/pay-person?party=${start.partyId}` });
      await history(conn, businessId, user.id, "PAYMENT_TRANSFER_STARTED", transferId, { transferNo, total: rupees(total), parts: start.lines.length, partyId: start.partyId });
      await deps.hook?.("before-start-commit");
      await conn.commit();
    }
  } catch (e) {
    await conn.rollback().catch(() => {});
    if (e instanceof ReferenceRequired) return { outcome: "refused", message: e.why === "missing" ? REOPEN_FORM : "Duplicate protection is not set up (database file 135). Nothing was saved." };
    if (isMissingTable(e)) return { outcome: "refused", message: "Database file 139 has not been run yet, so a transfer cannot be recorded. Nothing was saved." };
    throw e;
  } finally {
    conn.release();
  }
  await deps.hook?.("after-start");
  return finishTransfer(pool, user, transferId, deps);
}

/**
 * Makes every part of a saved transfer that is still to be made, then sets the transfer's status. Safe to repeat.
 * Change (16 Dec 2026, tracker 1.61 review D16d), Ravi Shanker Vidapalapati:
 *  - a part is first CLAIMED under the transfer's row lock (status MAKING, making_since now), only if the transfer is
 *    not CLOSED and the part is PENDING, FAILED or MAKING (a try that stopped, or another Finish at this moment:
 *    making it again is safe because the part's reference finds the payment already made). Close takes the same lock
 *    and refuses while a part has been MAKING for less than STALE_MINUTES, so Finish and Close cannot contradict;
 *  - before a part is made, every check of the start is repeated (their account, the supplier's link to them, the
 *    agreement is theirs, the account money leaves from) against the records as they are now;
 *  - a payment reported made (new or found by its reference) is read back and compared (payment-verify.ts); any
 *    difference puts the part under NEEDS_CHECK with the reason, and it is never made again automatically;
 *  - the history is written only when the part's status really changed (before: also when the update changed nothing).
 */
export const STALE_MINUTES = 5;
export async function finishTransfer(pool: Pool, user: User, transferId: number, deps: PartDeps): Promise<TransferOutcome> {
  const businessId = user.legal_business_id;
  const t0 = await readTransfer(pool, businessId, { id: transferId });
  if (!t0) return { outcome: "refused", message: "That transfer was not found." };
  if (t0.status === "CLOSED") return { outcome: "refused", message: `Transfer ${t0.transferNo} was closed; its missing parts are not made.`, transfer: t0 };
  for (const part of t0.parts) {
    if (!["PENDING", "FAILED", "MAKING"].includes(part.status)) continue;
    // 1. Claim the part under the lock (or skip: closed, made or being made by someone else just now).
    let claimed;
    try {
      claimed = await claimPart(pool, businessId, transferId, part.partNo);
    } catch (e) {
      // Review D16e: each try's id needs database file 141; before it, no part is made (nothing half-done).
      if (isMissingColumn(e)) return { outcome: "refused", message: "Database file 141 has not been run yet, so the parts cannot be made safely. Nothing was paid. Run it in phpMyAdmin, then press \"Finish this transfer\".", transfer: t0 };
      throw e;
    }
    if (!claimed) continue;
    const t = claimed.transfer;
    const p = claimed.part;
    await deps.hook?.("before-part", p.partNo);
    /*
     * Author: Ravi Shanker Vidapalapati
     * Change (17 Dec 2026, tracker 1.70, review D17 "the newer try can record failure without checking whether the
     * earlier payment exists"): before making a part, and again before marking it FAILED, the part's permanent
     * reference is looked up (paymentUnderReference) and a payment found there is read back and compared, never made
     * again and never called failed.
     * Before: an earlier try could save the payment and stop before marking the part; the next try then checked the
     * bills again, found them already paid ("more than owed") and marked the part FAILED although the money had gone.
     * Now: a payment under the reference decides the part (SAVED, or NEEDS_CHECK when it differs); a lookup that
     * cannot be read leaves the part as it is for the next Finish (never FAILED on a guess).
     */
    const key = partKey(businessId, t.head.opKey, p.partNo);
    const earlier = await paymentUnderReference(pool, businessId, key);
    // 2. The start's checks, again, on the records as they are now (only when nothing was made yet).
    const linkProblem = earlier.state === "none" ? await checkLinks(pool, businessId, t.partyId, t.head, p) : null;
    let r: PartResult;
    if (earlier.state === "unknown") continue;
    if (earlier.state === "found") r = earlier.result;
    else if (linkProblem) r = { ok: false, reason: linkProblem };
    else {
      try {
        const guard = partGuard(businessId, transferId, p.partNo, claimed.attempt);
        r = p.kind === "SUPPLIER" ? await deps.supplier(user, p, t.head, key, guard) : await deps.investor(user, p, t.head, key, guard);
      } catch (e) {
        r = { ok: false, reason: e instanceof Error ? e.message.slice(0, 300) : "could not be saved" };
      }
    }
    await deps.hook?.("after-part-made", p.partNo);
    if (!r.ok) {
      const again = await paymentUnderReference(pool, businessId, key);
      if (again.state === "unknown") continue; // not established: the part stays MAKING for the next Finish
      if (again.state === "found") r = again.result;
    }
    // 3. A payment reported made is read back and compared before it counts as saved.
    let status: "SAVED" | "FAILED" | "NEEDS_CHECK" = r.ok ? "SAVED" : "FAILED";
    let reason = r.ok ? null : r.reason;
    if (r.ok) {
      const v = await verifyPart(pool, businessId, t, p, r.no);
      if (!v.ok) { status = "NEEDS_CHECK"; reason = v.reason; }
    }
    // 4. Mark it, only if it is still THIS try's MAKING (its attempt id); history only when it changed.
    /*
     * Change (16 Dec 2026, tracker 1.70, review D16e "history saved separately"), Ravi Shanker Vidapalapati: the
     * part's new status and its history line are saved in ONE transaction, under the transfer's lock. Before: two
     * separate statements, so a failed history line left a status change with no history. Now: if the history
     * cannot be written, the status is not changed either (the part stays MAKING and the next Finish settles it by
     * its reference). The update also requires this try's attempt id (before: any MAKING).
     */
    const mc = await pool.getConnection();
    try {
      await mc.beginTransaction();
      await mc.execute(`SELECT id FROM acct_payment_transfers WHERE legal_business_id = ? AND id = ? FOR UPDATE`, [businessId, transferId]);
      const [u] = await mc.execute<ResultSetHeader>(
        `UPDATE acct_payment_transfer_parts SET status = ?, record_type = ?, record_no = ?, last_error = ?, making_since = NULL, making_attempt = NULL
          WHERE legal_business_id = ? AND transfer_id = ? AND part_no = ? AND status = 'MAKING' AND making_attempt = ?`,
        [status, r.ok ? r.type : null, r.ok ? r.no : null, reason, businessId, transferId, p.partNo, claimed.attempt]);
      if (u.affectedRows === 1) {
        await deps.hook?.("before-part-history", p.partNo);
        await history(mc, businessId, user.id, status === "SAVED" ? "PAYMENT_TRANSFER_PART_SAVED" : status === "NEEDS_CHECK" ? "PAYMENT_TRANSFER_PART_NEEDS_CHECK" : "PAYMENT_TRANSFER_PART_FAILED", transferId,
          { transferNo: t.transferNo, part: p.partNo, kind: p.kind, amount: rupees(p.amountPaise), ...(r.ok ? { record: r.no } : {}), ...(reason ? { reason } : {}), attempt: p.attempts, attemptId: claimed.attempt });
      }
      await mc.commit();
    } catch (e) {
      await mc.rollback().catch(() => {});
      throw e;
    } finally {
      mc.release();
    }
    await deps.hook?.("after-part-marked", p.partNo);
  }
  return settle(pool, businessId, transferId);
}

/** Sets the transfer's status from its parts (under its lock) and words the result. */
async function settle(pool: Pool, businessId: number, transferId: number): Promise<TransferOutcome> {
  const conn = await pool.getConnection();
  let after: TransferState & { head: TransferHead };
  try {
    await conn.beginTransaction();
    await conn.execute(`SELECT id FROM acct_payment_transfers WHERE legal_business_id = ? AND id = ? FOR UPDATE`, [businessId, transferId]);
    after = (await readTransfer(conn, businessId, { id: transferId }))!;
    if (after.status !== "CLOSED") {
      // Review D17 (17 Dec 2026): only a payment that exists counts as paid: SAVED, or CHECKED_PAID (the owner found
      // it and it stands). Before (D16e): any CHECKED part counted as saved, also when no money went out.
      const all = after.parts.every((p) => p.status === "SAVED" || p.status === "CHECKED_PAID");
      await conn.execute(`UPDATE acct_payment_transfers SET status = ?, attempts = attempts + 1 WHERE legal_business_id = ? AND id = ?`, [all ? "SAVED" : "PARTLY_SAVED", businessId, transferId]);
      after.status = all ? "SAVED" : "PARTLY_SAVED";
    }
    await conn.commit();
  } catch (e) { await conn.rollback().catch(() => {}); throw e; } finally { conn.release(); }
  const words = (p: PartRow) => `${p.kind === "SUPPLIER" ? "supplier bills" : p.kind === "CAPITAL" ? "capital back" : "profit"} ${rupees(p.amountPaise)}`;
  const saved = after.parts.filter((p) => p.status === "SAVED" || p.status === "CHECKED_PAID");
  const held = after.parts.filter((p) => p.status === "NEEDS_CHECK");
  const notPaid = after.parts.filter((p) => p.status === "CHECKED_NOT_PAID");
  // Review D18: parts checked before the outcome was recorded (database file 142) say exactly that, neither paid nor not paid.
  const oldChecked = after.parts.filter((p) => p.status === "CHECKED");
  const notSaved = after.parts.filter((p) => !["SAVED", "NEEDS_CHECK", "CANCELLED", "CHECKED", "CHECKED_PAID", "CHECKED_NOT_PAID"].includes(p.status));
  const done = after.status === "SAVED";
  return {
    outcome: done ? "done" : "partly", transfer: after,
    message: done
      ? `Transfer ${after.transferNo} saved as drafts: ${saved.map((p) => `${words(p)} (${p.recordNo})`).join("; ")}. Confirm each against the bank statement.`
      : `Transfer ${after.transferNo}: saved ${saved.length ? saved.map((p) => `${words(p)} (${p.recordNo})`).join("; ") : "nothing yet"}.` +
        (held.length ? ` NEEDS CHECKING (not made again): ${held.map((p) => `${words(p)}: ${p.lastError}`).join("; ")}.` : "") +
        (notPaid.length ? ` NOT PAID (checked by the owner: no money went out): ${notPaid.map(words).join("; ")}. Close the transfer when nothing more is to be paid.` : "") +
        (oldChecked.length ? ` Previously checked, payment outcome not recorded: ${oldChecked.map(words).join("; ")}.` : "") +
        (notSaved.length ? ` NOT saved: ${notSaved.map((p) => `${words(p)}: ${p.status === "MAKING" ? "being made by another try at this moment (look again shortly)" : p.lastError ?? "not tried"}`).join("; ")}. Fix the reason, then press "Finish this transfer": only the missing parts are made.` : ""),
  };
}

/** Claims one part for making, under the transfer's lock. null: not to be made now (closed, saved, held, being made). */
async function claimPart(pool: Pool, businessId: number, transferId: number, partNo: number): Promise<{ transfer: TransferState & { head: TransferHead }; part: PartRow; attempt: string } | null> {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.execute(`SELECT id FROM acct_payment_transfers WHERE legal_business_id = ? AND id = ? FOR UPDATE`, [businessId, transferId]);
    const t = await readTransfer(conn, businessId, { id: transferId });
    const [row] = await conn.execute<Row[]>(
      `SELECT status FROM acct_payment_transfer_parts WHERE legal_business_id = ? AND transfer_id = ? AND part_no = ? FOR UPDATE`, [businessId, transferId, partNo]);
    const st = String(row[0]?.status ?? "");
    // MAKING is taken again too (a try that stopped, or another Finish now): safe, because the part's own reference
    // makes a second making find the first payment instead of making another. Only Close waits for MAKING.
    const ok = t && t.status !== "CLOSED" && (st === "PENDING" || st === "FAILED" || st === "MAKING");
    if (!ok) { await conn.rollback(); return null; }
    // Review D16e (16 Dec 2026): every try gets its own id; an earlier try that still runs loses the part here.
    const attempt = randomUUID();
    await conn.execute(
      `UPDATE acct_payment_transfer_parts SET status = 'MAKING', making_since = NOW(), making_attempt = ?, attempts = attempts + 1
        WHERE legal_business_id = ? AND transfer_id = ? AND part_no = ?`, [attempt, businessId, transferId, partNo]);
    await conn.commit();
    const part = t!.parts.find((x) => x.partNo === partNo)!;
    return { transfer: t!, part: { ...part, status: "MAKING", attempts: part.attempts + 1 }, attempt };
  } catch (e) { await conn.rollback().catch(() => {}); throw e; } finally { conn.release(); }
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (17 Dec 2026, tracker 1.70, review D17): the payment saved under a part's permanent reference, if any.
 * A locking read: a payment still being saved under it is waited for (up to 10 seconds). "unknown" when it cannot be
 * read; the caller then changes nothing.
 */
async function paymentUnderReference(pool: Pool, businessId: number, key: string): Promise<{ state: "none" } | { state: "unknown" } | { state: "found"; result: PartResult }> {
  const f = await findAfterError(pool, businessId, key);
  if (f.state === "unknown") return { state: "unknown" };
  if (f.state === "not-saved") return { state: "none" };
  const no = f.used.recordNo;
  if (!no) return { state: "found", result: { ok: false, reason: `the reference is used, but by a ${f.used.recordType ?? "record"} with no payment number` } };
  return { state: "found", result: { ok: true, no, type: f.used.recordType === "FUNDING_TRANSACTION" ? "FUNDING_TRANSACTION" : "SUPPLIER_PAYMENT_BATCH" } };
}

/** Whether a part's payment stands in the books: "live" (not cancelled), "void" (cancelled), "none" (no record). */
async function paymentStanding(q: Pick<PoolConnection, "execute">, businessId: number, p: PartRow): Promise<"live" | "void" | "none"> {
  if (!p.recordNo) return "none";
  const [rows] = p.kind === "SUPPLIER"
    ? await q.execute<Row[]>(`SELECT status FROM acct_purchase_payments WHERE legal_business_id = ? AND batch_no = ?`, [businessId, p.recordNo])
    : await q.execute<Row[]>(`SELECT status FROM acct_funding_transactions WHERE legal_business_id = ? AND transaction_no = ?`, [businessId, p.recordNo]);
  if (rows.length === 0) return "none";
  return rows.every((r) => r.status === "VOID") ? "void" : "live";
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (16 Dec 2026, tracker 1.70, review D16e "Finish and Close can still conflict after five minutes"): the check
 * a part's payment runs INSIDE its own transaction, just before it is saved (after the company lock, the same order as
 * Close): the transfer is not CLOSED and the part is still MAKING by THIS try (its attempt id). Otherwise the payment
 * is refused and nothing is saved. Before: a try that had stopped for more than five minutes could resume and save its
 * payment after Close had cancelled the part, or after a newer try had taken it over. A timeout does not prove that
 * the earlier try has stopped; this check does not depend on time.
 */
export class PartNotOwned extends Error {}
export function partGuard(businessId: number, transferId: number, partNo: number, attempt: string): PartGuard {
  return async (conn) => {
    const [t] = await conn.execute<Row[]>(`SELECT status FROM acct_payment_transfers WHERE legal_business_id = ? AND id = ? FOR UPDATE`, [businessId, transferId]);
    const [p] = await conn.execute<Row[]>(`SELECT status, making_attempt FROM acct_payment_transfer_parts WHERE legal_business_id = ? AND transfer_id = ? AND part_no = ? FOR UPDATE`, [businessId, transferId, partNo]);
    if (!t[0] || t[0].status === "CLOSED") throw new PartNotOwned("the transfer was closed");
    if (!p[0] || p[0].status !== "MAKING" || String(p[0].making_attempt ?? "") !== attempt) throw new PartNotOwned("another try or a Close has taken this part over");
  };
}

/**
 * The start's checks, on the records as they are now (review D16d): the account money leaves from is the company's,
 * active and checked; their account is theirs and active; a supplier part's supplier is linked to them; an investor
 * part's agreement is theirs. null when all hold, otherwise the reason (the part is not made).
 */
export async function checkLinks(q: Pick<PoolConnection, "execute">, businessId: number, partyId: number, h: TransferHead, p: PartRow): Promise<string | null> {
  const [src] = await q.execute<Row[]>(`SELECT id FROM acct_bank_accounts WHERE legal_business_id = ? AND id = ? AND ownership_type = 'BUSINESS' AND status = 'ACTIVE' AND verification_status = 'VERIFIED'`, [businessId, h.bankId]);
  if (src.length !== 1) return "the account the money left from is not an active, checked company account";
  const [to] = await q.execute<Row[]>(`SELECT id FROM acct_bank_accounts WHERE legal_business_id = ? AND id = ? AND ownership_type = 'INVESTOR' AND funding_party_id = ? AND status = 'ACTIVE'`, [businessId, h.paidTo, partyId]);
  if (to.length !== 1) return "the 'paid to' account is no longer one of this person's active accounts";
  if (p.kind === "SUPPLIER") {
    const [sp] = await q.execute<Row[]>(`SELECT id FROM acct_suppliers WHERE legal_business_id = ? AND id = ? AND funding_party_id = ?`, [businessId, p.supplierId ?? 0, partyId]);
    if (sp.length !== 1) return "the supplier is no longer linked to this person";
  } else {
    const [ag] = await q.execute<Row[]>(`SELECT id FROM acct_funding_agreements WHERE legal_business_id = ? AND id = ? AND party_id = ?`, [businessId, p.agreementId ?? 0, partyId]);
    if (ag.length !== 1) return "the agreement is not this person's";
  }
  return null;
}

/** Reads the payment a part made and compares it with the part (payment-verify.ts). */
async function verifyPart(q: Pick<PoolConnection, "execute">, businessId: number, t: TransferState & { head: TransferHead }, p: PartRow, no: string): Promise<Verified> {
  return p.kind === "SUPPLIER"
    ? verifySupplierBatch(q, businessId, no, { supplierId: p.supplierId ?? 0, divisionId: p.divisionId, amountPaise: p.amountPaise, bankId: t.head.bankId, paidTo: t.head.paidTo, transferNo: t.transferNo,
        date: t.head.date, method: t.head.method, reference: t.head.reference || null })
    : verifyFundingPayment(q, businessId, no, { agreementId: p.agreementId ?? 0, kind: p.kind === "CAPITAL" ? "PRINCIPAL_REPAID" : "RETURN_PAID", amountPaise: p.amountPaise, bankId: t.head.bankId, paidTo: t.head.paidTo, transferNo: t.transferNo,
        date: t.head.date, method: t.head.method, reference: t.head.reference || null, treatment: p.kind === "PROFIT" ? (p.treatment ?? "PROFIT_SHARE") : null });
}

/** Transfers of a person that are not fully saved, for the "Finish this transfer" list. Missing table: none. */
export async function unfinishedTransfers(pool: Pool, businessId: number, partyId: number): Promise<TransferState[]> {
  let rows: Row[];
  try {
    [rows] = await pool.execute<Row[]>(`SELECT id FROM acct_payment_transfers WHERE legal_business_id = ? AND party_id = ? AND status IN ('STARTED', 'PARTLY_SAVED') ORDER BY id`, [businessId, partyId]);
  } catch (e) { if (isMissingTable(e)) return []; throw e; }
  const out: TransferState[] = [];
  for (const r of rows) { const t = await readTransfer(pool, businessId, { id: Number(r.id) }); if (t) out.push(t); }
  return out;
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (16 Dec 2026, tracker 1.61 review D16c): the owner closes a transfer whose missing parts should not be made.
 * Change (16 Dec 2026, review D16d): Close and Finish take the same lock. A part being made right now (MAKING, less
 * than STALE_MINUTES) makes Close refuse ("try again in a minute"). For every other part not saved, the part's
 * reference is looked up first: a payment already made for it is read back and compared, and the part becomes SAVED
 * (it matches) or NEEDS_CHECK (it does not), never CANCELLED; only a part with nothing made becomes CANCELLED.
 * Before: a part being made at that moment could be marked CANCELLED while its payment was saved.
 */
export async function closeTransfer(pool: Pool, user: User, transferId: number, reason: string): Promise<TransferOutcome> {
  const businessId = user.legal_business_id;
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    // Review D16e (16 Dec 2026): the company lock first, the same order as the payment saves (company, transfer).
    await conn.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [businessId]);
    await conn.execute(`SELECT id FROM acct_payment_transfers WHERE legal_business_id = ? AND id = ? FOR UPDATE`, [businessId, transferId]);
    const t = await readTransfer(conn, businessId, { id: transferId });
    /*
     * Change (16 Dec 2026, tracker 1.70, review D16e "closing a transfer can hide a payment needing investigation"),
     * Ravi Shanker Vidapalapati: a transfer with a part under "Needs checking" cannot be closed. Before: it could, and
     * the part left the list of unfinished transfers. Now: the owner first marks it checked with a reason
     * (resolvePart); until then it stays on the "Needs checking" list.
     */
    const open = t?.parts.filter((p) => p.status === "NEEDS_CHECK") ?? [];
    if (t && open.length > 0) { await conn.rollback(); return { outcome: "refused", message: `Part ${open.map((p) => p.partNo).join(", ")} of transfer ${t.transferNo} needs checking. Look into it and mark it as checked (with the reason) first; then the transfer can be closed.`, transfer: t }; }
    if (!t || t.status === "SAVED" || t.status === "CLOSED") { await conn.rollback(); return { outcome: "refused", message: !t ? "That transfer was not found." : `Transfer ${t.transferNo} is already ${t.status === "SAVED" ? "fully saved" : "closed"}.` }; }
    const [busy] = await conn.execute<Row[]>(
      `SELECT part_no FROM acct_payment_transfer_parts WHERE legal_business_id = ? AND transfer_id = ? AND status = 'MAKING' AND making_since > NOW() - INTERVAL ? MINUTE FOR UPDATE`,
      [businessId, transferId, STALE_MINUTES]);
    if (busy.length > 0) { await conn.rollback(); return { outcome: "refused", message: `Part ${busy.map((b) => b.part_no).join(", ")} of transfer ${t.transferNo} is being made right now. Try again in a minute.`, transfer: t }; }
    /*
     * Change (17 Dec 2026, tracker 1.70, review D17 "closing can still produce contradictory statuses"), Ravi Shanker
     * Vidapalapati: Close first reads back every payment made under a missing part's reference. If one differs (for
     * example it was cancelled or changed after an interruption), that part is held under "Needs checking", the parts
     * found right are kept as saved, NOTHING is cancelled and the transfer stays OPEN; the owner resolves the part and
     * closes afterwards. Before: the part was held but the transfer was marked CLOSED in the same step.
     */
    const found: Array<{ p: PartRow; no: string; ok: boolean; reason: string | null }> = [];
    const missing: PartRow[] = [];
    for (const p of t.parts) {
      if (!["PENDING", "FAILED", "MAKING"].includes(p.status)) continue;
      const [k] = await conn.execute<Row[]>(`SELECT record_no FROM acct_operation_keys WHERE legal_business_id = ? AND op_key = ? LOCK IN SHARE MODE`, [businessId, partKey(businessId, t.head.opKey, p.partNo)]);
      if (k[0]?.record_no) {
        const v = await verifyPart(conn, businessId, t, p, String(k[0].record_no));
        found.push({ p, no: String(k[0].record_no), ok: v.ok, reason: v.ok ? null : v.reason });
      } else missing.push(p);
    }
    for (const f of found) {
      await conn.execute(`UPDATE acct_payment_transfer_parts SET status = ?, record_no = ?, last_error = ?, making_since = NULL, making_attempt = NULL WHERE legal_business_id = ? AND transfer_id = ? AND part_no = ?`,
        [f.ok ? "SAVED" : "NEEDS_CHECK", f.no, f.reason, businessId, transferId, f.p.partNo]);
    }
    const savedNow = found.filter((f) => f.ok).length;
    const held = found.filter((f) => !f.ok);
    if (held.length > 0) {
      await history(conn, businessId, user.id, "PAYMENT_TRANSFER_CLOSE_STOPPED", transferId, { transferNo: t.transferNo, foundMadeAndSaved: savedNow, needsChecking: held.map((f) => ({ part: f.p.partNo, record: f.no, reason: f.reason })), reason: reason.slice(0, 300) });
      await conn.commit();
      return { outcome: "refused", message: `Transfer ${t.transferNo} was NOT closed: part ${held.map((f) => `${f.p.partNo} (${f.no}: ${f.reason})`).join("; ")} was made but differs and needs checking. Nothing was cancelled. Look into it and mark it as checked, then close.`, transfer: (await readTransfer(pool, businessId, { id: transferId }))! };
    }
    let cancelled = 0;
    for (const p of missing) {
      await conn.execute(`UPDATE acct_payment_transfer_parts SET status = 'CANCELLED', making_since = NULL, making_attempt = NULL WHERE legal_business_id = ? AND transfer_id = ? AND part_no = ?`, [businessId, transferId, p.partNo]);
      cancelled += 1;
    }
    await conn.execute(`UPDATE acct_payment_transfers SET status = 'CLOSED' WHERE legal_business_id = ? AND id = ?`, [businessId, transferId]);
    await history(conn, businessId, user.id, "PAYMENT_TRANSFER_CLOSED", transferId, { transferNo: t.transferNo, partsCancelled: cancelled, foundMadeAndSaved: savedNow, reason: reason.slice(0, 300) });
    await conn.commit();
    return { outcome: "done", message: `Transfer ${t.transferNo} closed: ${cancelled} missing part(s) will not be made; the saved parts are kept.${savedNow ? ` ${savedNow} part(s) had in fact been made and are kept as saved.` : ""}`, transfer: (await readTransfer(pool, businessId, { id: transferId }))! };
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  } finally {
    conn.release();
  }
}

const rupeesPart = (p: bigint) => `${p / 100n}.${String(p % 100n).padStart(2, "0")}`;

/**
 * The real part makers: the supplier payment and investor payment saves, each with the part's own reference.
 * Moved here from pay-person-actions.ts (16 Dec 2026, review D16d) so the tests run the real routines. The transfer
 * number is written on a supplier batch only where it has none or the same one (before: written over any).
 */
export const realParts: PartDeps = {
  /*
   * Change (16 Dec 2026, tracker 1.70, review D16e), Ravi Shanker Vidapalapati: the payment saves get the part's
   * guard (run in their own transaction before saving) and the supplier save stores their account and the transfer
   * number with the payment. Before: those two were written onto the batch afterwards, also onto a batch found again
   * by its reference, before it was compared. Now: a payment found again is only read and compared (verifyPart).
   */
  async supplier(user, p, t, opKey, guard) {
    const f = new FormData();
    f.set("supplier_id", String(p.supplierId));
    f.set("payment_date", t.date);
    f.set("amount", rupeesPart(p.amountPaise));
    f.set("payment_method", t.method);
    f.set("payment_source", "BUSINESS_BANK");
    f.set("source_bank_account_id", String(t.bankId));
    f.set("payment_reference", t.reference);
    f.set("remarks", `${t.transferNo}${t.remarks ? ` ${t.remarks}` : ""}`);
    f.set("op_key", opKey);
    let url = "";
    try {
      await paySupplierCore(user, f, { activeDivisionId: p.divisionId ?? 0, guard, transfer: { transferNo: t.transferNo, paidTo: t.paidTo } });
    } catch (e) {
      if (!(e instanceof SupplierPayOutcome)) throw e;
      url = e.url;
    }
    const batch = /\/accounting\/pay-supplier\/([^/?]+)\?result=created/.exec(url)?.[1];
    if (!batch) return { ok: false, reason: /result=([a-z-]+)/.exec(url)?.[1] ?? "not saved" };
    return { ok: true, no: decodeURIComponent(batch), type: "SUPPLIER_PAYMENT_BATCH" };
  },
  async investor(user, p, t, opKey, guard) {
    const r = await createInvestorPaymentCore(user, {
      agreementId: p.agreementId ?? 0, kind: p.kind === "CAPITAL" ? "PRINCIPAL_REPAID" : "RETURN_PAID", treatment: p.treatment ?? "PROFIT_SHARE",
      date: t.date, amount: p.amountPaise, method: t.method, account: `BANK:${t.bankId}`, reference: t.reference,
      remarks: `${t.transferNo}${t.remarks ? ` ${t.remarks}` : ""}`, paidToBankAccountId: t.paidTo, transferNo: t.transferNo, opKey, guard,
    });
    // A payment found that differs ("pay-needs-check") is handed back with its number: finishTransfer reads it back
    // and holds the part under NEEDS_CHECK (never made again).
    return r.no ? { ok: true, no: r.no, type: "FUNDING_TRANSACTION" } : { ok: false, reason: r.reason ?? r.outcome };
  },
};

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (16 Dec 2026, tracker 1.70, review D16e): the owner marks a part under "Needs checking" as checked, with a
 * written reason (at least 10 characters), after looking into the payment in the books. Its history line is saved in
 * the same transaction. Nothing is paid or reversed here: a wrong payment is put right on its own screen first.
 * Change (17 Dec 2026, review D17 "Mark as checked incorrectly reports payment saved"): the owner says what he found,
 * and it is checked against the payment in the books before it is recorded:
 *  - "PAID": the payment exists and stands (not cancelled) -> CHECKED_PAID, counted as paid;
 *  - "NOT_PAID": no money went out: the payment is cancelled or there is none -> CHECKED_NOT_PAID, never counted as
 *    paid; the transfer can then be closed.
 * Before: one CHECKED status for both, and the transfer then reported the part as saved.
 */
export async function resolvePart(pool: Pool, user: User, transferId: number, partNo: number, note: string, found: "PAID" | "NOT_PAID"): Promise<TransferOutcome> {
  const businessId = user.legal_business_id;
  const why = note.trim();
  if (found !== "PAID" && found !== "NOT_PAID") return { outcome: "refused", message: "Say what you found: the payment was made, or no money went out." };
  if (why.length < 10) return { outcome: "refused", message: "Write what you found and what was done (at least 10 characters)." };
  const conn = await pool.getConnection();
  let words = "";
  try {
    await conn.beginTransaction();
    await conn.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [businessId]);
    await conn.execute(`SELECT id FROM acct_payment_transfers WHERE legal_business_id = ? AND id = ? FOR UPDATE`, [businessId, transferId]);
    const t = await readTransfer(conn, businessId, { id: transferId });
    const p = t?.parts.find((x) => x.partNo === partNo);
    if (!t || !p) { await conn.rollback(); return { outcome: "refused", message: "That part was not found." }; }
    if (p.status !== "NEEDS_CHECK") { await conn.rollback(); return { outcome: "refused", message: `Part ${partNo} of ${t.transferNo} is ${p.status.toLowerCase().replace(/_/g, " ")}, not waiting to be checked.`, transfer: t }; }
    // The payment in the books, read now, must agree with what the owner found.
    const standing = await paymentStanding(conn, businessId, p);
    if (found === "PAID" && standing !== "live") {
      await conn.rollback();
      return { outcome: "refused", message: `Payment ${p.recordNo ?? "(none)"} ${standing === "void" ? "is cancelled in the books" : "is not in the books"}, so it cannot be marked as made. Choose "No money went out", or put the payment right first.`, transfer: t };
    }
    /*
     * Change (17 Dec 2026, review D18 "Mark as checked must repeat the complete payment validation"), Ravi Shanker
     * Vidapalapati: "Payment was made" is accepted only when the payment passes the same full comparison as a saved
     * part (verifyPart: every row, the active amount after any cancellation, supplier or agreement, our bank, their
     * account, transfer number, date, method, reference). Before: any row still active was enough, so ₹300 left of a
     * ₹700 payment was confirmed as ₹700 paid and the transfer became SAVED.
     */
    if (found === "PAID") {
      const v = await verifyPart(conn, businessId, t, p, p.recordNo!);
      if (!v.ok) {
        await conn.rollback();
        return { outcome: "refused", message: `Payment ${p.recordNo} does not match the transfer, so it cannot be marked as made: ${v.reason}. It stays under "Needs checking"; put the payment right first.`, transfer: t };
      }
    }
    if (found === "NOT_PAID" && standing === "live") {
      await conn.rollback();
      return { outcome: "refused", message: `Payment ${p.recordNo} still stands in the books, so "no money went out" cannot be recorded. Cancel or correct that payment on its own screen first, or choose "Payment was made".`, transfer: t };
    }
    const status = found === "PAID" ? "CHECKED_PAID" : "CHECKED_NOT_PAID";
    try {
      await conn.execute(
        `UPDATE acct_payment_transfer_parts SET status = ?, checked_by = ?, checked_at = NOW(), check_note = ? WHERE legal_business_id = ? AND transfer_id = ? AND part_no = ? AND status = 'NEEDS_CHECK'`,
        [status, user.id, why.slice(0, 500), businessId, transferId, partNo]);
    } catch (e) {
      if (String((e as { code?: string }).code) === "WARN_DATA_TRUNCATED" || String((e as { code?: string }).code) === "ER_TRUNCATED_WRONG_VALUE_FOR_FIELD" || String((e as { message?: string }).message).includes("Data truncated")) {
        await conn.rollback();
        return { outcome: "refused", message: "Database file 142 has not been run yet, so the outcome cannot be recorded. Nothing was changed. Run it in phpMyAdmin, then try again.", transfer: t };
      }
      throw e;
    }
    await history(conn, businessId, user.id, found === "PAID" ? "PAYMENT_TRANSFER_PART_CHECKED_PAID" : "PAYMENT_TRANSFER_PART_CHECKED_NOT_PAID", transferId,
      { transferNo: t.transferNo, part: partNo, record: p.recordNo, paymentInBooks: standing, before: { status: "NEEDS_CHECK", reason: p.lastError }, after: { status }, note: why.slice(0, 500) });
    await conn.commit();
    words = found === "PAID" ? `Part ${partNo}: payment ${p.recordNo} confirmed as made.` : `Part ${partNo}: recorded that no money went out${p.recordNo ? ` (payment ${p.recordNo} is cancelled)` : ""}. It is not counted as paid.`;
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  } finally {
    conn.release();
  }
  const r = await settle(pool, businessId, transferId);
  return { ...r, message: `${words} ${r.message}` };
}

/** Every part waiting to be checked in this company, oldest first (the "Needs checking" list). Missing table: none. */
export async function partsNeedingCheck(pool: Pool, businessId: number): Promise<{ transferId: number; transferNo: string; partyId: number; partyName: string; partNo: number; kind: string; amountPaise: bigint; recordNo: string | null; reason: string | null }[]> {
  let rows: Row[];
  try {
    [rows] = await pool.execute<Row[]>(
      `SELECT t.id, t.transfer_no, t.party_id, fp.full_name, p.part_no, p.part_kind, CAST(p.amount AS CHAR) AS amt, p.record_no, p.last_error
         FROM acct_payment_transfer_parts p JOIN acct_payment_transfers t ON t.id = p.transfer_id AND t.legal_business_id = p.legal_business_id
         LEFT JOIN acct_funding_parties fp ON fp.id = t.party_id AND fp.legal_business_id = t.legal_business_id
        WHERE p.legal_business_id = ? AND p.status = 'NEEDS_CHECK' ORDER BY t.id, p.part_no`, [businessId]);
  } catch (e) { if (isMissingTable(e)) return []; throw e; }
  return rows.map((r) => ({ transferId: Number(r.id), transferNo: String(r.transfer_no), partyId: Number(r.party_id), partyName: String(r.full_name ?? ""), partNo: Number(r.part_no),
    kind: String(r.part_kind), amountPaise: paise(r.amt), recordNo: r.record_no == null ? null : String(r.record_no), reason: r.last_error == null ? null : String(r.last_error) }));
}
