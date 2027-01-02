import { refreshScreens } from "@/lib/refresh";
import { HandoverError, saveCashHandover } from "@/lib/cash-handover-data";
import { drawerCashOutProblem } from "@/lib/cash-deposit";
import { todayInIndia } from "@/lib/format";
import { paidDateProblem } from "@/lib/money-date";
import { kindOfExpenseSource, methodFits } from "@/lib/payment-methods";
import { checkExpenseReference, enteredFields } from "@/lib/expense-recovery";
import { scopeOf, type WorkScope } from "@/lib/scope";
import type { ResultSetHeader, RowDataPacket } from "mysql2";
import type { PoolConnection } from "mysql2/promise";
import { db } from "@/lib/db";
import { claimRequiredOperation, linkOperationPart, moneyFormKey, ReferenceRequired, PAYMENT_PART, recordOperation } from "@/lib/operation-keys";
import { getActiveDivisionId } from "@/lib/division-context";
import { businessDocCode, divisionDocCode } from "@/lib/doc-numbers";
import { EXPENSE_CATEGORY_KEYS } from "@/lib/expense-categories";
import { applyExpenseGst, readExpenseGst } from "@/lib/gst/data";

const PAGE = "/accounting/expenses";

/** Thrown where the old code redirected, so the same code can run from a page or from an approval. */
/** Review D17: the drawer cannot spare the cash (message in plain words). */
class NoCash extends Error {}

export class ExpenseOutcome extends Error {
  constructor(public url: string) { super(url); }
}
function redirect(url: string): never { throw new ExpenseOutcome(url); }

export type ExpenseUser = { id: number; legal_business_id: number; scope_division_id?: number | null; role?: string; scope?: WorkScope | null };

const CATEGORIES = EXPENSE_CATEGORY_KEYS;

function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y &&
    date.getUTCMonth() + 1 === m &&
    date.getUTCDate() === d;
}

function validMoney(value: string): boolean {
  return /^\d{1,16}(\.\d{1,2})?$/.test(value) &&
    Number.isFinite(Number(value)) &&
    Number(value) > 0 &&
    Number(value) <= 9999999999999999.99;
}

function paise(value: string): bigint {
  const [whole, fraction = ""] = value.split(".");
  return (
    BigInt(whole) * 100n +
    BigInt(fraction.padEnd(2, "0"))
  );
}

function segment(value: string): string {
  const letters = value.toUpperCase().replace(/[^A-Z]/g, "");
  if (letters.length < 2) throw new Error("Invalid code");
  return letters.slice(0, 2);
}

export async function createExpenseCore(
  user: ExpenseUser,
  form: FormData,
  opts: { activeDivisionId?: number; guard?: (conn: PoolConnection) => Promise<void> } = {}
): Promise<never> {
  const ACTIVE_DIVISION_ID = opts.activeDivisionId ?? await getActiveDivisionId(user);
  const businessId = user.legal_business_id;

  const level = String(form.get("allocation_level") ?? "");
  const rawDivision = String(form.get("division_id") ?? "");
  const rawBranch = String(form.get("branch_id") ?? "");
  const expenseDate = String(form.get("expense_date") ?? "");
  const category = String(form.get("category") ?? "");
  const description = String(form.get("description") ?? "").trim();
  const payeeName = String(form.get("payee_name") ?? "").trim();
  const amount = String(form.get("amount") ?? "").trim();
  const remarks = String(form.get("remarks") ?? "").trim();
  const isSetupCost = form.get("is_setup_cost") === "1" ? 1 : 0;
  // 2 Jan 2027 (owner 18:02 "if there are any expenses related to the chitti where to enter them", migration 162): the
  // chitti the expense is for, from "Spent for this chitti". Checked below against the expense's division.
  const chitRaw = String(form.get("chit_group_id") ?? "").trim();
  const chitGroupId = /^[1-9]\d{0,9}$/.test(chitRaw) ? Number(chitRaw) : null;
  if (chitRaw && chitGroupId === null) redirect(`${PAGE}?result=invalid`);
  const gst = readExpenseGst(form);
  if (gst === "bad") redirect(`${PAGE}?result=invalid-gst`);
  const mode = String(form.get("mode") ?? "CONFIRMED");
  const paymentSource = String(
    form.get("initial_payment_source") ?? "UNPAID"
  );

  const paymentDate = String(
    form.get("initial_payment_date") ?? ""
  );

  const paymentMethod = String(
    form.get("initial_payment_method") ?? ""
  );

  const paymentAccount = String(
    form.get("initial_payment_account") ?? ""
  );

  const cashNotes = String(form.get("cash_notes") ?? "");
  const paidAmount = String(
    form.get("initial_paid_amount") ?? ""
  ).trim();

  const paymentReference = String(
    form.get("initial_payment_reference") ?? ""
  ).trim();

  const investorIdRaw = String(
    form.get("initial_funding_party_id") ?? ""
  );

  const permittedSources = [
    "UNPAID",
    "BUSINESS_BANK",
    "BUSINESS_CASH",
    "INVESTOR_BANK",
    "INVESTOR_CASH",
    "OWNER_PERSONAL",
  ];

  const permittedMethods = [
    "CASH", "UPI", "BANK_TRANSFER",
    "CARD", "CHEQUE", "OTHER",
  ];

  const hasPayment = paymentSource !== "UNPAID";

  const divisionId =
    level === "GROUP" ? null : Number(rawDivision);
  const branchId =
    level === "BRANCH" ? Number(rawBranch) : null;

  const validId = (id: number | null) =>
    id !== null && Number.isSafeInteger(id) && id > 0;

  // A cost belongs to one branch, the whole division or the whole group (owner, 7 Dec 2026). Group and division
  // costs are only for people who see the whole group (a branch login books to its own branches).
  if (level !== "BRANCH" && !scopeOf(user).all) {
    redirect(`${PAGE}?result=choose-branch`);
  }

  if (
    !["GROUP", "DIVISION", "BRANCH"].includes(level) ||
    !["DRAFT", "CONFIRMED"].includes(mode) ||
    !validDate(expenseDate) ||
    !CATEGORIES.has(category) ||
    !description || description.length > 500 ||
    (mode === "CONFIRMED" && !payeeName) || payeeName.length > 150 ||
    remarks.length > 500 ||
    !validMoney(amount) ||
    (level !== "GROUP" && !validId(divisionId)) ||
    (level === "BRANCH" && !validId(branchId))
  ) {
    redirect(`${PAGE}?result=invalid`);
  }

  if (
    !permittedSources.includes(paymentSource) ||
    (mode === "DRAFT" && hasPayment) ||
    (
      hasPayment && (
        !validDate(paymentDate) ||
        !permittedMethods.includes(paymentMethod) ||
        paymentReference.length > 150 ||
        !validMoney(paidAmount) ||
        // Review D18 (17 Dec 2026), Ravi Shanker Vidapalapati: the shared account-and-method rule
        // (payment-methods.ts). Before: only "a drawer must be cash" was checked, so a bank account with the method
        // Cash was accepted. Now: a bank pays by UPI, transfer, card, cheque or other; a drawer only in cash.
        !methodFits(kindOfExpenseSource(paymentSource), paymentMethod)
      )
    )
  ) {
    redirect(`${PAGE}?result=invalid-payment`);
  }

  if (hasPayment && paise(paidAmount) > paise(amount)) {
    redirect(`${PAGE}?result=payment-exceeds-expense`);
  }

  // Review D17 (17 Dec 2026), Ravi Shanker Vidapalapati: a payment made with the expense cannot be dated after today
  // (money-date.ts, the one rule for every money screen). Before: any valid date was accepted.
  if (hasPayment && paidDateProblem(paymentDate, todayInIndia())) {
    redirect(`${PAGE}?result=future-date`);
  }

  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (14 Dec 2026, tracker 1.54, review 04): an approved request posts with its fixed reference (op_key).
   * Before: posting an approval again (after an interruption) made a second expense. Now: the reference is claimed
   * with the expense in one transaction; a second try is answered "created" with the first expense's id.
   */
  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (16 Dec 2026, tracker 1.61 review D16b "missing form reference"): the reference is the approval's or
   * assistant draft's (op_key) or, for the screen form, its one-time token (submit_token), and it is REQUIRED.
   * Before: only op_key was read, so a expense typed on the screen had no double-tap protection at all, and a
   * missing reference was treated as a fresh save. Now: missing or not valid, or the protection table missing:
   * refused ("reload-form"), nothing saved. Two real entries on two opened forms both save.
   */
  const opKey = moneyFormKey(form);
  const ALREADY = Symbol("already-saved");
  const SENT = Symbol("already-sent-for-approval");
  const conn = await db.getConnection();
  let outcome = "failed";
  let refused: ExpenseOutcome | null = null; // 2 Jan 2027: a plain refusal raised inside the transaction
  let why = "";
  let createdId = 0;
  // Tracker 1.60: the payment row saved with the expense (linked to the reference below), or null when unpaid.
  let initialPaymentId: number | null = null;

  try {
    await conn.beginTransaction();

    const [business] = await conn.execute<RowDataPacket[]>(
      `SELECT id FROM acct_legal_businesses
       WHERE id = ? FOR UPDATE`,
      [businessId]
    );

    if (business.length !== 1) {
      throw new Error("Business not found");
    }
    // Tracker 1.59 part 5 (review 3.2), Ravi Shanker Vidapalapati: an approval's posting proves, inside this same
    // transaction, that it still owns the request (see approval-requests.ts postingGuard). Refused: nothing is saved.
    // It runs BEFORE the reference is claimed, so every posting locks the request first, then the reference (the same
    // order as the final result step): two attempts wait for each other instead of deadlocking.
    if (opts.guard) await opts.guard(conn);
    const used = await claimRequiredOperation(conn, businessId, opKey, user.id);
    // Review D16b: the same form was already sent for approval (above the limit then): it is not also saved here.
    if (used?.recordType === "APPROVAL_REQUEST") throw SENT;
    if (used) {
      createdId = used.recordId ?? 0;
      throw ALREADY;
    }


    let divisionCode = "GP";
    let branchCode = "HQ";

    // Group and division costs need database file 123 (cost accounts that no longer demand a branch).
    if (level !== "BRANCH") {
      const [strict] = await conn.execute<RowDataPacket[]>(
        `SELECT 1 FROM acct_chart_of_accounts
          WHERE legal_business_id = ? AND account_type = 'EXPENSE' AND status = 'ACTIVE'
            AND (requires_branch = 1 OR (requires_division = 1 AND ? IS NULL)) LIMIT 1`,
        [businessId, divisionId]
      );
      if (strict.length > 0) outcome = "needs-migration";
    }

    if (outcome === "needs-migration") {
      // nothing more to check
    } else if (level !== "GROUP") {
      // For this release, expenses are restricted to
      // the active division.
      if (divisionId !== ACTIVE_DIVISION_ID) {
        outcome = "invalid-division";
      } else {
        const [divisions] = await conn.execute<RowDataPacket[]>(
          `SELECT id
           FROM acct_divisions
           WHERE legal_business_id = ? AND id = ?`,
          [businessId, divisionId]
        );

        if (divisions.length !== 1) {
          outcome = "invalid-division";
        } else {
          divisionCode = await divisionDocCode(conn, businessId, divisionId);
        }
      }
    }

    if (outcome !== "invalid-division" && outcome !== "needs-migration" && level === "BRANCH") {
      const [branches] = await conn.execute<RowDataPacket[]>(
        `SELECT branch_code
         FROM acct_branches
         WHERE legal_business_id = ?
           AND division_id = ?
           AND id = ?
           AND status = 'ACTIVE'`,
        [businessId, divisionId, branchId]
      );

      if (branches.length !== 1) {
        outcome = "invalid-branch";
      } else {
        branchCode = segment(String(branches[0].branch_code));
      }
    }

    if (outcome === "failed") {
      // The prefix identifies the allocation scope.
      // EX identifies an expense document.
      const prefix = `${await businessDocCode(conn, businessId)}_${divisionCode}_${branchCode}_EX`;

      await conn.execute(
        `INSERT INTO acct_document_sequences (
           legal_business_id, document_type,
           code_prefix, last_number
         )
         VALUES (?, 'EXPENSE', ?, 0)
         ON DUPLICATE KEY UPDATE id = id`,
        [businessId, prefix]
      );

      const [sequences] = await conn.execute<RowDataPacket[]>(
        `SELECT id, last_number
         FROM acct_document_sequences
         WHERE legal_business_id = ?
           AND document_type = 'EXPENSE'
           AND code_prefix = ?
         FOR UPDATE`,
        [businessId, prefix]
      );

      if (sequences.length !== 1) {
        throw new Error("Expense sequence missing");
      }

      const sequence = sequences[0];
      const next = BigInt(sequence.last_number) + 1n;

      await conn.execute(
        `UPDATE acct_document_sequences
         SET last_number = ?
         WHERE id = ?`,
        [next.toString(), sequence.id]
      );

      const expenseNo =
        `${prefix}_${next.toString().padStart(2, "0")}`;

      const [saved] = await conn.execute<ResultSetHeader>(
        `INSERT INTO acct_expenses (
           legal_business_id, division_id, branch_id,
           allocation_level, expense_no, expense_date,
           category, description, payee_name, amount, status,
           remarks, created_by, confirmed_by, is_setup_cost, confirmed_at
         ) VALUES (
           ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
           ${mode === "CONFIRMED" ? "CURRENT_TIMESTAMP" : "NULL"}
         )`,
        [
          businessId, divisionId, branchId,
          level, expenseNo, expenseDate,
          category, description, payeeName || null, amount, mode,
          remarks || null, user.id,
          mode === "CONFIRMED" ? user.id : null,
          isSetupCost,
        ]
      );

      createdId = saved.insertId;
      await applyExpenseGst(conn, businessId, createdId, expenseDate, paise(amount), gst);
      /*
       * Author: Ravi Shanker Vidapalapati
       * Change (2 Jan 2027, owner 18:02, migration 162): an expense for a chitti names it. Before: not there. Now: the
       * chitti must be this company's and in the expense's division (a group-level expense cannot name one); before
       * 162 is run it is refused rather than saved without the name. Why: the chitti's statement lists its expenses.
       */
      if (chitGroupId !== null) {
        const [g] = await conn.execute<RowDataPacket[]>(`SELECT * FROM acct_chit_groups WHERE legal_business_id = ? AND id = ?`, [businessId, chitGroupId]);
        if (g.length !== 1 || divisionId === null || Number(g[0].division_id) !== divisionId) throw new ExpenseOutcome(`${PAGE}?result=chit-division&chit=${chitGroupId}`);
        // 2 Jan 2027 (owner 19:33 "all the expenses from chit holder"): a chitti run for the chit holder pays its own
        // expenses from the holder's money, so it cannot be a set-up cost, split across branches, or claim GST back.
        if (String(g[0].run_for ?? "OWN") === "HOLDER" && (isSetupCost === 1 || gst.mode === "ITC")) throw new ExpenseOutcome(`${PAGE}?result=chit-holder-kind&chit=${chitGroupId}`);
        try {
          await conn.execute(`UPDATE acct_expenses SET chit_group_id = ? WHERE legal_business_id = ? AND id = ?`, [chitGroupId, businessId, createdId]);
        } catch (e) {
          if ((e as { code?: string }).code === "ER_BAD_FIELD_ERROR") throw new ExpenseOutcome(`${PAGE}?result=needs-162`);
          throw e;
        }
      }

      if (hasPayment) {
        let bankId: number | null = null;
        let cashId: number | null = null;
        let fundingPartyId: number | null = null;

        const bankMatch = /^BANK:([1-9]\d*)$/.exec(paymentAccount);
        const cashMatch = /^CASH:([1-9]\d*)$/.exec(paymentAccount);

        if (
          paymentSource === "BUSINESS_BANK" ||
          paymentSource === "INVESTOR_BANK"
        ) {
          const accountId = bankMatch
            ? Number(bankMatch[1])
            : 0;

          if (!Number.isSafeInteger(accountId) || accountId <= 0) {
            throw new Error("Select a valid paying bank");
          }

          const ownership = paymentSource === "INVESTOR_BANK"
            ? "INVESTOR"
            : "BUSINESS";

          const [bankRows] = await conn.execute<RowDataPacket[]>(
            `SELECT id, funding_party_id
             FROM acct_bank_accounts
             WHERE legal_business_id = ?
               AND id = ?
               AND ownership_type = ?
               AND status = 'ACTIVE'
               AND verification_status = 'VERIFIED'
               AND can_send = 1`,
            [businessId, accountId, ownership]
          );

          if (bankRows.length !== 1) {
            throw new Error("Bank account is not eligible");
          }

          bankId = accountId;

          if (ownership === "INVESTOR") {
            fundingPartyId = Number(bankRows[0].funding_party_id);
          }
        } else if (paymentSource === "BUSINESS_CASH") {
          const accountId = cashMatch
            ? Number(cashMatch[1])
            : 0;

          if (!Number.isSafeInteger(accountId) || accountId <= 0) {
            throw new Error("Select a valid cash account");
          }

          const [cashRows] = await conn.execute<RowDataPacket[]>(
            `SELECT id
             FROM acct_cash_accounts
             WHERE legal_business_id = ?
               AND id = ?
               AND status = 'ACTIVE'
               AND (? IS NULL OR division_id IS NULL OR division_id <=> ?)
               AND (? IS NULL OR branch_id IS NULL OR branch_id <=> ?)`,
            // A group or division cost may be paid from any drawer (of that division); a branch cost from its own.
            [businessId, accountId, divisionId, divisionId, branchId, branchId]
          );

          if (cashRows.length !== 1) {
            throw new Error("Cash account is not eligible");
          }

          cashId = accountId;
        } else if (paymentSource === "INVESTOR_CASH") {
          const partyId = Number(investorIdRaw);

          if (
            paymentAccount !== "" ||
            !Number.isSafeInteger(partyId) ||
            partyId <= 0
          ) {
            throw new Error("Select a valid investor");
          }

          const [partyRows] = await conn.execute<RowDataPacket[]>(
            `SELECT id
             FROM acct_funding_parties
             WHERE legal_business_id = ?
               AND id = ?
               AND status = 'ACTIVE'`,
            [businessId, partyId]
          );

          if (partyRows.length !== 1) {
            throw new Error("Investor not found");
          }

          fundingPartyId = partyId;
        } else if (
          paymentSource === "OWNER_PERSONAL" &&
          paymentAccount !== ""
        ) {
          throw new Error("Owner personal is not a Group account");
        }

        /*
         * Change (17 Dec 2026, tracker 1.70, review D17), Ravi Shanker Vidapalapati: a payment from a cash drawer is
         * checked against the cash that physically leaves it (the amount plus any change sent back by UPI) on every day
         * from its date to today (drawerCashOutProblem). Before: not checked.
         */
        if (cashId) {
          const problem = await drawerCashOutProblem(conn, { businessId, cashAccountId: Number(cashId), date: paymentDate, amountPaise: paise(paidAmount), cashNotes });
          if (problem) throw new NoCash(problem);
        }
        const [paymentMade] = await conn.execute(
          `INSERT INTO acct_expense_payments (
             legal_business_id,
             division_id,
             expense_id,
             payment_date,
             payment_method,
             payment_source,
             bank_account_id,
             cash_account_id,
             funding_party_id,
             amount,
             payment_reference,
             status,
             created_by
           ) VALUES (
             ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
             'RECORDED', ?
           )`,
          [
            businessId,
            divisionId,
            createdId,
            paymentDate,
            paymentMethod,
            paymentSource,
            bankId,
            cashId,
            fundingPartyId,
            paidAmount,
            paymentReference || null,
            user.id,
          ]
        );
        initialPaymentId = (paymentMade as { insertId: number }).insertId;
        // Notes counted when paid in cash (change in notes or sent back by UPI).
        if (cashId && cashNotes) {
          await saveCashHandover(conn, {
            businessId, cashAccountId: Number(cashId), date: paymentDate, direction: "OUT", amountPaise: BigInt(Math.round(Number(paidAmount) * 100)),
            json: cashNotes, source: "EXPENSE_PAYMENT", sourceId: (paymentMade as { insertId: number }).insertId, userId: user.id,
          });
        }
      }

      // Tracker 1.60 (review of 15 Dec 20:45, point C): the reference also says WHICH payment was saved with the
      // expense (&payment=<id>), in the same save, so a later check knows a link is expected and can tell a missing
      // link from an expense saved before links existed.
      await recordOperation(conn, businessId, opKey, {
        type: "EXPENSE", id: createdId,
        link: `${PAGE}?result=created&id=${createdId}${initialPaymentId ? `&payment=${initialPaymentId}` : ""}`,
      });
      /*
       * Author: Ravi Shanker Vidapalapati
       * Change (15 Dec 2026, tracker 1.60, review "original expense payment identity"): the payment saved with the
       * expense is linked to the same reference, in the same transaction. Before: nothing named it, so a check could
       * only take the oldest payment, and a later instalment of the same amount could stand in for a missing one.
       * Now: <reference>-payment names that payment row for good.
       */
      await linkOperationPart(conn, businessId, opKey, PAYMENT_PART, { type: "EXPENSE_PAYMENT", id: initialPaymentId }, user.id);
      await conn.commit();
      outcome = "created";
    } else {
      await conn.rollback();
    }
  } catch (error) {
    await conn.rollback().catch(() => {});
    if (error === ALREADY) {
      outcome = "repeat"; // the same form was saved before: checked in full below (review D18)
    } else if (error === SENT) {
      outcome = "already-sent";
    } else if (error instanceof ReferenceRequired) {
      outcome = "reload-form"; // review D16b: no reference, nothing saved
    } else if (error instanceof ExpenseOutcome) {
      refused = error; // 2 Jan 2027: a plain refusal inside the transaction (the chitti check); rolled back, nothing saved
    } else {
      console.error("Create expense failed:", error);
      outcome = error instanceof HandoverError ? "cash-notes" : error instanceof NoCash ? "no-cash" : "unclear";
      if (error instanceof NoCash) why = error.message;
    }
  } finally {
    conn.release();
  }
  if (refused) throw refused;

  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (17 Dec 2026, tracker 1.70 part 2, review D16e "lost save confirmation"): an error that does not say whether
   * the expense was saved (the commit's reply lost, the connection dropped) is checked on a fresh connection by the
   * form's reference (findAfterError) before anything is said. Before: "Unable to save the expense", even when it had
   * been saved, so the person entered it again on a new form.
   * Now: found as this expense with the same amount, date and kind -> "created"; found but different -> "needs-check";
   * sent for approval under it -> "already-sent"; certainly not saved -> "not-saved"; still unclear -> "unknown".
   */
  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (17 Dec 2026, tracker 1.70, review D18 "expense recovery can confirm the wrong saved expense"): the same
   * form arriving again ("repeat": double press, retry, approval or assistant posting again) and a lost reply
   * ("unclear") are both answered by ONE routine, checkExpenseReference, which compares the saved expense with this
   * form in full (draft or confirmed, payee, description, place, amount, date, kind of cost, the payment saved with
   * it and its account, method, date and reference). Before: a repeat answered "created" without any comparison, and
   * a lost reply compared only amount, date and kind of cost. Now: same in full -> "created" with its number;
   * different -> "needs-check" with the difference; nothing is ever saved twice.
   */
  if (outcome === "repeat" || outcome === "unclear") {
    const c = await checkExpenseReference(db, businessId, opKey, enteredFields(form));
    if (c.state === "saved") { outcome = "created"; createdId = c.id; }
    else if (c.state === "needs-check") { outcome = "needs-check"; why = c.why; createdId = c.id ?? 0; }
    else if (c.state === "sent-for-approval") outcome = "already-sent";
    else outcome = c.state; // "not-saved" or "unknown"
  }

  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (15 Dec 2026, tracker 1.60): refreshing the screens may fail without changing the outcome. Before: a
   * failure there reported "could not save" for an expense that WAS saved and committed, inviting a second entry.
   * Now: it is reported as saved; the screens refresh on the next visit. (Shared helper refreshScreens since the
   * review of 15 Dec 20:45.)
   */
  if (outcome === "created") refreshScreens(PAGE, "/accounting/account-balances", "/accounting/sales-purchase-report");

  redirect(
    `${PAGE}?result=${encodeURIComponent(outcome)}` +
    (createdId ? `&id=${createdId}` : "") + (why ? `&why=${encodeURIComponent(why.slice(0, 400))}` : "") +
    // Review D18: the form's reference is kept for "Check previous submission" (never the whole list).
    (opKey && ["unknown", "needs-check", "not-saved"].includes(outcome) && !form.get("op_key") ? `&ref=${encodeURIComponent(String(form.get("submit_token") ?? ""))}` : "")
  );
}
