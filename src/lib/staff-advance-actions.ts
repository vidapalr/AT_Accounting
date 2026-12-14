"use server";

import { HandoverError, saveCashHandover } from "@/lib/cash-handover-data";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { PoolConnection } from "mysql2/promise";
import type { ResultSetHeader, RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { isMissingColumn, isMissingTable } from "@/lib/db-errors";
import { advanceAgainstRequestProblem } from "@/lib/staff-requests";
import { claimOperation, opKeyOf, recordOperation } from "@/lib/operation-keys";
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
  const fail = (m: string) => redirect(`${PAGE}?error=${encodeURIComponent(m)}`);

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
  const opKey = opKeyOf(form.get("op_key"));
  const conn: PoolConnection = await db.getConnection();
  let target = `${PAGE}?error=${encodeURIComponent("The advance could not be saved. Nothing was changed.")}`;
  try {
    await conn.beginTransaction();
    const used = await claimOperation(conn, businessId, opKey, user.id);
    if (used) throw new AlreadyGiven(used.link ?? `${PAGE}?saved=${encodeURIComponent("Already given earlier from this draft. Nothing was given twice.")}`);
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
    if (requestId > 0) {
      let reqs: Row[];
      try {
        [reqs] = await conn.execute<Row[]>(
          `SELECT id, ROUND(amount * 100) AS paise, advance_id FROM acct_staff_requests
            WHERE legal_business_id = ? AND id = ? AND employee_id = ? AND kind = 'ADVANCE' AND status = 'APPROVED' FOR UPDATE`,
          [businessId, requestId, employeeId]
        );
      } catch (e) {
        if (isMissingTable(e) || isMissingColumn(e)) throw new Stop("Staff requests are not set up yet (database step 111). Nothing was given.");
        throw e;
      }
      if (!reqs[0]) throw new Stop("That is not an approved advance request for this person. Nothing was given.");
      if (reqs[0].advance_id !== null) throw new Stop("This request was already given. Nothing was given twice.");
      const problem = advanceAgainstRequestProblem(amount, reqs[0].paise === null ? null : BigInt(String(reqs[0].paise)));
      if (problem) throw new Stop(problem);
    }
    let bankId: number | null = null;
    let cashId: number | null = null;
    if (kind === "CASH") {
      const [r] = await conn.execute<Row[]>(`SELECT id FROM acct_cash_accounts WHERE legal_business_id = ? AND id = ? AND status = 'ACTIVE'`, [businessId, Number(accountId)]);
      if (r.length !== 1) throw new Stop("That cash drawer cannot be used");
      cashId = Number(accountId);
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
    // Given for an approved request (Requests and approvals): mark it given, so it is not given twice.
    // The approved request (checked and held above) is now marked given, in this same transaction.
    if (requestId > 0) {
      const [u] = await conn.execute<ResultSetHeader>(
        `UPDATE acct_staff_requests SET advance_id = ? WHERE legal_business_id = ? AND id = ? AND advance_id IS NULL`,
        [ins.insertId, businessId, requestId]
      );
      if (u.affectedRows !== 1) throw new Stop("The request could not be marked as given, so nothing was given. Please try again.");
    }
    target = `${PAGE}?saved=${encodeURIComponent(`${no}: ₹${Number(rupees(amount)).toLocaleString("en-IN")} given to ${emps[0].full_name}.`)}`;
    await recordOperation(conn, businessId, opKey, { type: "STAFF_ADVANCE", id: ins.insertId, no, link: target });
    await conn.commit();
  } catch (error) {
    await conn.rollback().catch(() => {});
    if (isRedirect(error)) throw error;
    if (error instanceof AlreadyGiven) target = error.link;
    else if (error instanceof Stop) target = `${PAGE}?error=${encodeURIComponent(error.message)}`;
    else console.error("Staff advance failed:", error);
  } finally {
    conn.release();
  }
  revalidatePath(PAGE);
  revalidatePath("/accounting/salaries");
  revalidatePath("/accounting/cash-closing");
  redirect(target);
}
