/**
 * Author: Ravi Shanker Vidapalapati
 * Created (22 Dec 2026, tracker 1.71, owner 22 Dec 19:44 "Yes, build it"): the rules of a scheduled payment, pure so
 * every screen, the approval path and the phone app use the same words. A scheduled payment is a plan: nothing is paid
 * and no money, dues or books change until it is paid on the day through the normal payment screen.
 */
import { inr as rupees } from "./reports/money.ts";

export type ScheduleKind = "EXPENSE" | "SUPPLIER";
export const SCHEDULE_SOURCES = ["BUSINESS_BANK", "BUSINESS_CASH", "OWNER_PERSONAL"] as const;
const BANK_METHODS = ["UPI", "BANK_TRANSFER", "CHEQUE", "CARD", "OTHER"];

export type ScheduleInput = {
  amount: bigint | null; dueDate: string; source: string; method: string;
  bankAccountId: number | null; cashAccountId: number | null; note: string;
};

function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

/** The plain-words problems with a new or changed plan; none = it may be saved. `open` = what is still owed now, less
 * what is already planned for the same expense or supplier (other plans only). */
export function scheduleProblems(i: ScheduleInput, today: string, open: bigint | null): string[] {
  const out: string[] = [];
  if (i.amount === null || i.amount <= 0n) out.push("Enter the amount to pay, more than zero.");
  if (!isCalendarDate(i.dueDate)) out.push("Choose the day to pay.");
  else if (i.dueDate < today) out.push("Choose today or a later day to pay.");
  else if (i.dueDate > addDays(today, 366)) out.push("Choose a day within the next year.");
  if (!(SCHEDULE_SOURCES as readonly string[]).includes(i.source)) out.push("Choose where the money will come from.");
  else if (i.source === "BUSINESS_BANK" && (i.bankAccountId === null || i.cashAccountId !== null || !BANK_METHODS.includes(i.method))) out.push("For a bank payment choose the bank and how (UPI, transfer, cheque).");
  else if (i.source === "BUSINESS_CASH" && (i.cashAccountId === null || i.bankAccountId !== null || i.method !== "CASH")) out.push("For a cash payment choose the cash drawer.");
  else if (i.source === "OWNER_PERSONAL" && (i.bankAccountId !== null || i.cashAccountId !== null || !["CASH", ...BANK_METHODS].includes(i.method))) out.push("From your own pocket: choose how it will be paid, and no business bank or drawer.");
  if (i.note.length > 300) out.push("Keep the note under 300 letters.");
  // Missing is never zero: when what is owed cannot be read, the plan is not saved.
  if (open === null) out.push("What is still owed could not be read. Try again.");
  else if (i.amount !== null && i.amount > 0n && i.amount > open) {
    out.push(open <= 0n ? "Nothing is left to plan: it is fully paid or already planned." : `That is more than is still owed and not yet planned (${rupees(open)}).`);
  }
  return out;
}

/** What a scheduled payment must still be for this payment to settle it; null = it may be paid now. */
/**
 * Change (23 Dec 2026, review D33-07), Ravi Shanker Vidapalapati: the payment form carries the plan's version.
 * Before: a form opened before the plan was changed (another day, another amount, another account) could still settle
 * it. Now: the version must be given and be the plan's current one; otherwise nothing is paid and the plan's current
 * amount and day are said, to open it again from Due to pay.
 */
export function payProblem(row: { status: string; kind: string; expense_id: number | null; supplier_id: number | null; division_id: number | null; amount: bigint; paid_on: string | null; version: number; due_date: string },
  pay: { kind: ScheduleKind; targetId: number; divisionId: number | null; amount: bigint; version: number | null }): string | null {
  if (row.status === "PAID") return `This scheduled payment was already paid${row.paid_on ? ` on ${row.paid_on}` : ""}. Nothing was paid again.`;
  if (row.status === "CANCELLED") return "This scheduled payment was cancelled. Nothing was paid.";
  if (row.status !== "SCHEDULED") return "This scheduled payment cannot be paid now. Nothing was paid.";
  if (pay.version === null || pay.version !== row.version) return `This scheduled payment was changed after this screen was opened (now ${rupees(row.amount)}, due ${row.due_date}). Open it again from Due to pay. Nothing was paid.`;
  const target = row.kind === "EXPENSE" ? row.expense_id : row.supplier_id;
  if (row.kind !== pay.kind || target !== pay.targetId) return "This form is for a different expense or supplier than the scheduled payment. Nothing was paid.";
  if (pay.kind === "SUPPLIER" && row.division_id !== null && pay.divisionId !== null && row.division_id !== pay.divisionId) return "This scheduled payment belongs to another division. Switch division and pay it there. Nothing was paid.";
  if (row.amount !== pay.amount) return `The scheduled amount is ${rupees(row.amount)}. Pay that amount, or change the scheduled payment first. Nothing was paid.`;
  return null;
}

export type DueState = "overdue" | "today" | "week" | "later";
export function dueState(dueDate: string, today: string): DueState {
  if (dueDate < today) return "overdue";
  if (dueDate === today) return "today";
  return dueDate <= addDays(today, 7) ? "week" : "later";
}
export const DUE_WORDS: Record<DueState, string> = { overdue: "Overdue", today: "Due today", week: "This week", later: "Later" };

export function addDays(iso: string, days: number): string {
  const t = new Date(`${iso}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + days);
  return t.toISOString().slice(0, 10);
}
