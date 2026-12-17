"use server";

import { HandoverError, saveCashHandover } from "@/lib/cash-handover-data";
import { drawerCashOutProblem } from "@/lib/cash-deposit";
import { redirect } from "next/navigation";
import type { PoolConnection } from "mysql2/promise";
import type { ResultSetHeader, RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { holdApprovedRequest, markRequestGiven, RequestProblem } from "@/lib/staff-advance-request";
import { claimRequiredOperation, ReferenceRequired, REOPEN_FORM, moneyFormKey, recordOperation, type UsedOperation } from "@/lib/operation-keys";
import { checkSavedRecord, field } from "@/lib/saved-record-check";
import { findAfterError, NOT_SAVED_AFTER_ERROR, WAITING_TO_CONFIRM } from "@/lib/commit-recovery";
import { refreshScreens } from "@/lib/refresh";
import { requireAccess } from "@/lib/auth";
import { nextCode } from "@/lib/codes";

const PAGE = "/accounting/staff-advances";
type Row = RowDataPacket & Record<string, string | number | null>;
const todayIso = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
const isRedirect = (e: unknown) =>
  typeof (e as { digest?: unknown })?.digest === "string" && String((e as { digest: string }).digest).startsWith("NEXT_REDIRECT");
class Stop extends Error {}

function paise(value: string): bigint {
  const m = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(value.replace(/,/g, "").trim());
  return m ? BigInt(m[1]) * 100n + BigInt((m[2] ?? "").padEnd(2, "0") || "0") : -1n;
}
const rupees = (p: bigint) => `${p / 100n}.${String(p % 100n).padStart(2, "0")}`;

/** Give an advance to a staff member, paid from a cash drawer or bank. */
/** The same assistant draft was already given (its reference is used): open what was given. */
class AlreadyGiven extends Error { constructor(readonly link: string) { super("already-given"); } }

export async function giveStaffAdvanceAction(form: FormData): Promise<void> {
  const user = await requireAccess("salary");
  const businessId = user.legal_business_id;
  const text = (n: string) => String(form.get(n) ?? "").trim();
  const employeeId = Number(text("employee_id"));
  const amount = paise(text("amount"));
  const instalment = text("instalment") === "" ? null : paise(text("instalment"));
  const date = text("given_on");
  const note = text("note").slice(0, 300);
  const account = /^(CASH|BANK|INVESTOR):([1-9]\d*)$/.exec(text("account"));
  const how = text("how");
  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (14 Dec 2026, tracker 1.59 part 2, review 3.2): after a fixable refusal (no account chosen, a wrong
   * date, notes not adding up) a request advance goes back to the same request. Before: back to the plain page, where
   * the request was lost. A plain advance goes back to the plain page as before.
   */
  const backRequest = text("mode") === "REQUEST" && /^[1-9]\d{0,9}$/.test(text("request_id")) ? text("request_id") : "";
  const back = backRequest ? `${PAGE}?request=${backRequest}&` : `${PAGE}?`;
  const fail = (m: string) => redirect(`${back}error=${encodeURIComponent(m)}`);

  if (!Number.isInteger(employeeId) || employeeId <= 0) fail("Choose the person");
  if (amount <= 0n) fail("Type the amount in rupees");
  if (instalment !== null && (instalment <= 0n || instalment > amount)) fail("The monthly deduction must be more than zero and not more than the advance");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > todayIso()) fail("Check the date");
  if (!account) fail("Choose where the money is paid from");
  const [, kind, accountId] = account!;
  const allowed = kind === "CASH" ? ["CASH"] : ["UPI", "BANK_TRANSFER", "CHEQUE"];
  if (!allowed.includes(how)) fail(kind === "CASH" ? "A cash drawer pays in cash" : "A bank pays by UPI, bank transfer or cheque");

  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (14 Dec 2026, tracker 1.54, review 05): an assistant draft saves with its fixed reference (op_key).
   * Before: approving the same draft again after a timeout gave a second advance. Now: the reference is claimed with
   * the advance in one transaction; a second try shows the advance given the first time. Why: no money paid twice.
   */
  // Change (16 Dec 2026, tracker 1.61 review D16b): the screen form's one-time token too, and REQUIRED. Before: only an
  // assistant draft had a reference, so a double tap on the screen gave the advance twice; a missing one was "fresh".
  const opKey = moneyFormKey(form);
  const compareAdvance = (q: PoolConnection, used: UsedOperation) => checkSavedRecord(q, "acct_staff_advances", businessId, used.recordId, {
    employee_id: field.id(employeeId), given_on: field.date(date), amount: field.money(amount), paid_from: field.text(kind === "CASH" ? "CASH" : "BANK"),
    bank_account_id: field.id(kind === "CASH" ? null : Number(accountId), kind !== "CASH"), cash_account_id: field.id(kind === "CASH" ? Number(accountId) : null, kind === "CASH"),
    payment_method: field.text(how), instalment: field.money(instalment, false),
  }, { label: `Advance ${used.recordNo ?? ""}`.trim(), type: "STAFF_ADVANCE", usedType: used.recordType,
    words: { employee_id: "person", given_on: "date", paid_from: "paid from", bank_account_id: "bank", cash_account_id: "cash drawer", payment_method: "how", instalment: "monthly deduction" } });
  const conn: PoolConnection = await db.getConnection();
  let target = `${PAGE}?error=${encodeURIComponent(WAITING_TO_CONFIRM)}`;
  let unclear = false;
  try {
    await conn.beginTransaction();
    // Review D17 (17 Dec 2026), Ravi Shanker Vidapalapati: the company lock first (the order every cash save uses),
    // so the drawer check below and a deposit, closing or other payment from the same drawer cannot pass each other.
    await conn.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [businessId]);
    let used;
    try { used = await claimRequiredOperation(conn, businessId, opKey, user.id); }
    catch (e) { if (e instanceof ReferenceRequired) throw new Stop(REOPEN_FORM); throw e; }
    /*
     * Author: Ravi Shanker Vidapalapati
     * Change (16 Dec 2026, tracker 1.70, review D16e "staff advances: actual payment verification on retry"): the
     * advance found under the reference is read back and compared (person, date, amount, paid from, bank, drawer,
     * method, monthly deduction, record type) before "already given". Before: the reference's link was trusted.
     * Now: a difference is shown as "needs checking" and nothing is given again. The duplicate protection itself
     * (14 and 16 Dec) is unchanged.
     */
    if (used) {
      const v = await compareAdvance(conn, used);
      if (!v.ok) throw new Stop(`This form was saved before${used.recordNo ? ` as ${used.recordNo}` : ""}, but that advance now differs (${v.reason}). Nothing was given again; check it in the list.`);
      throw new AlreadyGiven(used.link ?? `${PAGE}?saved=${encodeURIComponent("Already given earlier from this draft. Nothing was given twice.")}`);
    }
    const [emps] = await conn.execute<Row[]>(
      `SELECT id, full_name FROM acct_employees WHERE legal_business_id = ? AND id = ? AND status = 'ACTIVE' FOR UPDATE`,
      [businessId, employeeId]
    );
    if (emps.length !== 1) throw new Stop("That person is not on the active list");
    /*
     * Author: Ravi Shanker Vidapalapati
     * Change (14 Dec 2026, tracker 1.55, review D3-01): an advance given for an approved staff request.
     * Before (morning of 14 Dec): only marked afterwards; a missing table or column counted as success, and the
     * amount was not compared. Now: the request is read and held here (FOR UPDATE) before anything is saved. It must
     * be this person's approved advance request, not given yet, and the amount must equal the approved amount.
     * Any failure, including requests not set up (111 not run), stops with a message and nothing is given; the
     * request is marked given in the same transaction below. Why: an approval covers one amount, once.
     * Change (14 Dec 2026, tracker 1.59, review D4 on D3-01): a form opened from a request says so (mode=REQUEST).
     * Before: if its request reference was lost or became 0, the advance went through as an ordinary one. Now: a
     * REQUEST form needs a valid request id, or nothing is given; only a form opened as a plain advance gives one.
     */
    const fromRequest = text("mode") === "REQUEST";
    const rawRequest = text("request_id");
    const requestId = /^[1-9]\d{0,9}$/.test(rawRequest) ? Number(rawRequest) : 0;
    if ((fromRequest || rawRequest !== "") && requestId === 0) {
      throw new Stop("This advance was for a staff request, but the request is missing or not valid. Nothing was given. Open it again from Requests and approvals.");
    }
    if (requestId > 0) await holdApprovedRequest(conn, businessId, requestId, employeeId, amount); // tracker 1.59 part 2: moved to staff-advance-request.ts
    let bankId: number | null = null;
    let cashId: number | null = null;
    if (kind === "CASH") {
      const [r] = await conn.execute<Row[]>(`SELECT id FROM acct_cash_accounts WHERE legal_business_id = ? AND id = ? AND status = 'ACTIVE'`, [businessId, Number(accountId)]);
      if (r.length !== 1) throw new Stop("That cash drawer cannot be used");
      cashId = Number(accountId);
      /*
       * Change (17 Dec 2026, tracker 1.70, review D17), Ravi Shanker Vidapalapati: the cash that physically leaves the
       * drawer (the advance plus any change sent back by UPI) is checked on every day from its date to today
       * (drawerCashOutProblem). Before: not checked, so the drawer could go below zero.
       */
      const problem = await drawerCashOutProblem(conn, { businessId, cashAccountId: cashId, date, amountPaise: amount, cashNotes: text("cash_notes") });
      if (problem) throw new Stop(problem);
    } else {
      // A business bank, or an investor's bank (the books then count it as money the investor put in).
      const [r] = await conn.execute<Row[]>(
        `SELECT id, funding_party_id FROM acct_bank_accounts WHERE legal_business_id = ? AND id = ? AND ownership_type = ? AND status = 'ACTIVE' AND verification_status = 'VERIFIED' AND can_send = 1`,
        [businessId, Number(accountId), kind === "INVESTOR" ? "INVESTOR" : "BUSINESS"]
      );
      if (r.length !== 1) throw new Stop("That bank account cannot be used for payments");
      if (kind === "INVESTOR" && r[0].funding_party_id === null) throw new Stop("That investor's bank is not linked to an investor. Link it on Bank accounts first");
      bankId = Number(accountId);
    }
    const no = await nextCode(conn, { table: "acct_staff_advances", column: "advance_no", prefix: "ADV-", width: 4, where: "legal_business_id = ?", params: [businessId] });
    const [ins] = await conn.execute<ResultSetHeader>(
      `INSERT INTO acct_staff_advances (legal_business_id, employee_id, advance_no, given_on, amount, paid_from, bank_account_id, cash_account_id, payment_method, instalment, note, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [businessId, employeeId, no, date, rupees(amount), kind === "CASH" ? "CASH" : "BANK", bankId, cashId, how, instalment === null ? null : rupees(instalment), note || null, user.id]
    );
    await conn.execute(
      `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, 'STAFF_ADVANCE_GIVEN', 'EMPLOYEE', ?, ?)`,
      [businessId, user.id, employeeId, JSON.stringify({ advanceNo: no, advanceId: ins.insertId, amount: rupees(amount) })]
    );
    // Notes counted when given from a cash drawer (change in notes or sent back by UPI).
    if (cashId) {
      try {
        await saveCashHandover(conn, { businessId, cashAccountId: cashId, date, direction: "OUT", amountPaise: amount, json: text("cash_notes"), source: "STAFF_ADVANCE", sourceId: ins.insertId, userId: user.id });
      } catch (e) {
        if (e instanceof HandoverError) throw new Stop(e.message);
        throw e;
      }
    }
    // The approved request (checked and held above) is marked given in this same transaction.
    if (requestId > 0) await markRequestGiven(conn, businessId, requestId, ins.insertId);
    target = `${PAGE}?saved=${encodeURIComponent(`${no}: ₹${Number(rupees(amount)).toLocaleString("en-IN")} given to ${emps[0].full_name}.`)}`;
    await recordOperation(conn, businessId, opKey, { type: "STAFF_ADVANCE", id: ins.insertId, no, link: target });
    await conn.commit();
  } catch (error) {
    await conn.rollback().catch(() => {});
    if (isRedirect(error)) throw error;
    if (error instanceof AlreadyGiven) target = error.link;
    else if (error instanceof Stop || error instanceof RequestProblem) target = `${back}error=${encodeURIComponent(error.message)}`;
    else {
      /*
       * Change (16 Dec 2026, review D16e "lost save confirmation"), Ravi Shanker Vidapalapati: an unclear error is
       * checked by the form's reference on a fresh connection before anything is said. Before: "could not be saved,
       * nothing was changed" even if it had been saved.
       */
      console.error("Staff advance stopped:", error);
      unclear = true;
    }
  } finally {
    conn.release();
  }
  if (unclear) {
    const f = await findAfterError(db, businessId, opKey);
    if (f.state === "not-saved") target = `${back}error=${encodeURIComponent(NOT_SAVED_AFTER_ERROR)}`;
    else if (f.state === "unknown") target = `${back}error=${encodeURIComponent(WAITING_TO_CONFIRM)}`;
    else {
      const c = await db.getConnection().catch(() => null);
      const v = c ? await compareAdvance(c, f.used).catch(() => null).finally(() => c.release()) : null;
      target = !v ? `${back}error=${encodeURIComponent(WAITING_TO_CONFIRM)}`
        : v.ok ? (f.used.link ?? `${PAGE}?saved=${encodeURIComponent(`Saved as ${f.used.recordNo ?? "an advance"}.`)}`)
        : `${back}error=${encodeURIComponent(`Saved as ${f.used.recordNo ?? "an advance"}, but it differs from the form (${v.reason}). Check it in the list.`)}`;
    }
  }
  refreshScreens(PAGE, "/accounting/salaries", "/accounting/cash-closing");
  redirect(target);
}
