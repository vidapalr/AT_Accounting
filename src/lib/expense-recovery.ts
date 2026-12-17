/**
 * Author: Ravi Shanker Vidapalapati
 * Created (17 Dec 2026, tracker 1.70, review D18 "expense recovery can confirm the wrong saved expense"): one
 * routine that tells what became of a new-expense form, by its one-time reference, and checks the saved expense in
 * full. It is used when the same form arrives again (double press, retry), when the save's reply was lost, and by
 * "Check previous submission" on the Expenses page, so nobody is sent to look through the expense list (it shows only
 * the latest rows).
 *
 * Before: a repeat of the same form answered "saved" without comparing anything, and a lost reply compared only the
 * amount, date and kind of cost. Now: the saved expense is read with the same reader and rules as an approval
 * (findRecordByKey + recordProblem): kind and company, cancelled, amount, kind of cost, payee, description, date,
 * draft or confirmed, group / division / branch, and the payment saved with it (that it exists and is not cancelled,
 * its amount, source, method, date, reference, bank account or drawer, funding person), and that no more was paid
 * than the expense. Any difference is "needs-check" with the reason; nothing is saved again.
 *
 * Outcomes: saved (with the number), sent-for-approval, needs-check (with the reason), not-saved (safe to enter
 * again), unknown (the reference is kept; check again).
 */
import "server-only";
import type { Pool } from "mysql2/promise";

import { findAfterError } from "@/lib/commit-recovery";
import { findRecordByKey, recordProblem } from "@/lib/approval-record-check";
import { decimalToPaise, type FoundRecord } from "@/lib/approval-record-rules";

export type ExpenseCheck =
  | { state: "saved"; id: number; no: string | null }
  | { state: "needs-check"; id: number | null; no: string | null; why: string }
  | { state: "sent-for-approval" }
  | { state: "not-saved" }
  | { state: "unknown" };

/** What the person entered on the form (all fields as text), when the form itself is at hand. */
export type Entered = Record<string, string>;

/**
 * Pure: problems that can be seen in a saved expense without the form (used by "Check previous submission"):
 * missing, cancelled, the payment saved with it missing or cancelled, more paid than the expense.
 */
export function savedExpenseProblem(found: FoundRecord | null): string | null {
  if (!found || found.rows === 0) return "The saved expense could not be found in this company's books.";
  const ref = found.no ? ` ${found.no}` : "";
  if (found.voidRows > 0) return `The saved expense${ref} was cancelled (void).`;
  const pays = found.payments ?? [];
  if (typeof found.expectedPaymentId === "number") {
    const first = pays.find((p) => p.id === found.expectedPaymentId);
    if (found.linkedPaymentId !== found.expectedPaymentId || !first) return `The payment saved with the expense${ref} is missing or its link changed.`;
    if (first.void) return `The payment saved with the expense${ref} was cancelled.`;
  }
  const paid = pays.filter((p) => !p.void).reduce((t, p) => t + p.amountPaise, 0n);
  if (paid > found.amountPaise) return `More has been paid for the saved expense${ref} than the expense itself.`;
  return null;
}

/**
 * Reads what became of the form with this reference. `entered`: the form's own fields, compared in full; without
 * it (a check by reference alone) only the saved expense's own consistency is checked. Never writes anything.
 */
export async function checkExpenseReference(db: Pool, businessId: number, key: string | null, entered?: Entered): Promise<ExpenseCheck> {
  const f = await findAfterError(db, businessId, key);
  if (f.state !== "saved") return f;
  const used = f.used;
  if (used.recordType === "APPROVAL_REQUEST") return { state: "sent-for-approval" };
  // A reference claimed without a record (a save still running or stopped part way) cannot be told yet.
  if (used.recordType !== "EXPENSE" || !used.recordId) {
    return used.recordType === null ? { state: "unknown" } : { state: "needs-check", id: null, no: used.recordNo, why: "This reference was used for a different kind of record." };
  }
  let conn;
  try {
    conn = await db.getConnection();
  } catch {
    return { state: "unknown" };
  }
  try {
    await conn.beginTransaction();
    const found = await findRecordByKey(conn, businessId, key as string, "EXPENSE", { id: used.recordId, no: used.recordNo });
    await conn.commit();
    let why: string | null;
    if (entered) {
      const amountPaise = decimalToPaise(String(entered.amount ?? "")) ?? -1n;
      // The form leaves "mode" out when it is the usual "confirmed"; the save treats it as CONFIRMED, so does the check.
      const payload = { ...entered, mode: String(entered.mode ?? "").trim() || "CONFIRMED" };
      why = recordProblem({ kind: "EXPENSE", businessId, amountPaise, payload }, found);
    } else {
      why = savedExpenseProblem(found);
    }
    const no = found?.no ?? used.recordNo;
    return why ? { state: "needs-check", id: used.recordId, no, why } : { state: "saved", id: used.recordId, no };
  } catch {
    await conn.rollback().catch(() => {});
    return { state: "unknown" };
  } finally {
    conn.release();
  }
}

/** The form's fields as text (files are left out), for `entered`. */
export function enteredFields(form: FormData): Entered {
  const out: Entered = {};
  for (const [k, v] of form.entries()) if (typeof v === "string") out[k] = v;
  return out;
}
