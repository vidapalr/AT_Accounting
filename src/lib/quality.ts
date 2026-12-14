/**
 * Quality (ISO 9001 clause 10.2), tracker 1.41 part 1: complaints and problems worked through in five steps.
 * Pure rules shared by the pages, the actions and the tests.
 *
 *   1 What happened            (needed to record it)
 *   2 What we fixed right away (correction)
 *   3 Why it happened          (root cause)
 *   4 What changes, who, by when (corrective action)  -> ACTION_PLANNED
 *   5 Did it work?             (effectiveness)        -> CLOSED, or back to a new action if it did not
 */

export const KINDS = {
  CUSTOMER_COMPLAINT: "Customer complaint",
  SUPPLIER_PROBLEM: "Supplier problem",
  OUR_MISTAKE: "Our own mistake",
  AUDIT_FINDING: "Audit finding",
} as const;
export type Kind = keyof typeof KINDS;

export const STATUS = {
  OPEN: "Open",
  ACTION_PLANNED: "Action planned",
  CHECKING: "Action done, checking",
  CLOSED: "Closed",
  CANCELLED: "Cancelled",
} as const;
export type Status = keyof typeof STATUS;

export type Issue = {
  status: Status;
  whatHappened: string;
  fixedNow: string | null;
  whyHappened: string | null;
  actionPlan: string | null;
  actionOwnerId: number | null;
  actionDue: string | null;
  actionDoneOn: string | null;
  checkResult: string | null;
};

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (14 Dec 2026, tracker 1.55, review finding 12): a short stamp of a problem as a person saw it.
 * The page sends it with every form; the save compares it with the row it has locked. Before: the last of two
 * people saving won and quietly overwrote the other. Now: the second save is refused with "someone else changed
 * this", and nothing is overwritten. Pure (no database); the same text always gives the same stamp.
 */
export function issueStamp(i: Issue): string {
  const text = JSON.stringify([i.status, i.whatHappened, i.fixedNow, i.whyHappened, i.actionPlan, i.actionOwnerId, i.actionDue, i.actionDoneOn, i.checkResult]);
  let h = 0x811c9dc5;
  for (let k = 0; k < text.length; k++) {
    h ^= text.charCodeAt(k);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

const filled = (s: string | null | undefined, min = 5) => (s ?? "").trim().length >= min;

/** What is still missing before the next step, in plain words (empty = nothing). */
export function missingForPlan(i: Issue): string[] {
  const out: string[] = [];
  if (!filled(i.whyHappened)) out.push("why it happened");
  if (!filled(i.actionPlan)) out.push("what changes so it does not happen again");
  if (i.actionOwnerId === null) out.push("who does it");
  if (!i.actionDue) out.push("by when");
  return out;
}

/** Status after saving steps 2 to 4: an open problem with a full plan becomes "action planned". */
export function statusAfterSave(i: Issue): Status {
  if (i.status === "OPEN" && missingForPlan(i).length === 0) return "ACTION_PLANNED";
  return i.status;
}

/**
 * Can the action be marked done? Only a planned action with its plan complete.
 * Author: Ravi Shanker Vidapalapati. Change (14 Dec 2026, tracker 1.55, review D3-02): before, only the status was
 * checked, so a planned action whose cause, action, person or date had been emptied could be marked done. Now the
 * plan is checked again and what is missing is listed.
 */
export function canMarkDone(i: Issue): string | null {
  if (i.status !== "ACTION_PLANNED") return "Plan the action first (why it happened, what changes, who, by when).";
  const missing = missingForPlan(i);
  if (missing.length > 0) return `The plan is not complete. Fill in: ${missing.join(", ")}.`;
  return null;
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (14 Dec 2026, tracker 1.55, review D3-02): a save of steps 2 to 4 that would leave a planned (or
 * checking) action incomplete is refused. Before: the cause, action, person or date could be emptied and the
 * problem stayed "action planned". Now: the save lists what is missing and nothing is changed. An open problem
 * may still be saved bit by bit; it only becomes "planned" when complete (statusAfterSave).
 */
export function savePlanProblem(before: Issue, after: Issue): string | null {
  if (before.status !== "ACTION_PLANNED" && before.status !== "CHECKING") return null;
  const missing = missingForPlan(after);
  return missing.length > 0 ? `A planned action needs all of its plan. Fill in: ${missing.join(", ")}. Nothing was saved.` : null;
}

/**
 * Closing after the check. It worked: CLOSED. It did not: back to ACTION_PLANNED with the old action kept in the
 * change history, so a new action is planned. Refused without a check written.
 */
export function afterCheck(i: Issue, worked: boolean, checkText: string): { status: Status } | { error: string } {
  if (i.status !== "CHECKING") return { error: "Mark the action done first, then check whether it worked." };
  if (!filled(checkText)) return { error: "Write how you checked that it worked (for example: no more complaints in 4 weeks)." };
  return { status: worked ? "CLOSED" : "ACTION_PLANNED" };
}

/** Overdue: an open or planned action past its day. */
export function isOverdue(i: Pick<Issue, "status" | "actionDue">, today: string): boolean {
  return (i.status === "OPEN" || i.status === "ACTION_PLANNED") && !!i.actionDue && i.actionDue < today;
}

export type QualitySummary = { open: number; overdue: number; checking: number; closedThisYear: number };

export function qualitySummary(list: (Pick<Issue, "status" | "actionDue"> & { closedOn: string | null })[], today: string): QualitySummary {
  const year = today.slice(0, 4);
  return {
    open: list.filter((i) => i.status === "OPEN" || i.status === "ACTION_PLANNED").length,
    overdue: list.filter((i) => isOverdue(i, today)).length,
    checking: list.filter((i) => i.status === "CHECKING").length,
    closedThisYear: list.filter((i) => i.status === "CLOSED" && (i.closedOn ?? "").startsWith(year)).length,
  };
}
