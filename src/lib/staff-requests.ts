/**
 * Staff requests (tracker 1.25 phase C): leave, attendance correction, a day at another branch, salary advance.
 * Pure rules only, so the phone app can use them too.
 *
 * Owner decision D3 (2 Dec 2026): the person's manager decides first; an advance above Rs 5,000 then also needs
 * the owner. When there is no manager with a login, or the manager has not answered in 2 days, the owner decides.
 */
import { isDate as isRealDate } from "./reports/money.ts";

export type RequestKind = "LEAVE" | "ATTENDANCE_FIX" | "SHIFT_MOVE" | "ADVANCE";
export type Step = "MANAGER" | "OWNER";
export type RequestStatus = "WAITING" | "APPROVED" | "REJECTED" | "CANCELLED";

export const OWNER_ADVANCE_LIMIT_PAISE = 500000n; // Rs 5,000
export const MANAGER_WAIT_DAYS = 2;
export const MAX_REQUEST_DAYS = 31;

export const KIND_LABEL: Record<RequestKind, string> = {
  LEAVE: "Leave",
  ATTENDANCE_FIX: "Correct my attendance",
  SHIFT_MOVE: "Work at another branch",
  ADVANCE: "Salary advance",
};

export const DAY_STATUSES = ["PRESENT", "HALF_DAY", "ABSENT", "LEAVE", "WEEKLY_OFF", "HOLIDAY"] as const;
export type DayStatus = (typeof DAY_STATUSES)[number];
export const DAY_LABEL: Record<DayStatus, string> = {
  PRESENT: "Present", HALF_DAY: "Half day", ABSENT: "Absent", LEAVE: "Leave", WEEKLY_OFF: "Weekly off", HOLIDAY: "Holiday",
};

export type RequestInput = {
  kind: string;
  fromDate: string;
  toDate: string;
  dayStatus: string;
  branchId: number | null;
  amountPaise: bigint | null;
  reason: string;
};

// Review D28-04 (21 Dec 2026): the shared strict check (a real calendar day; 2027-02-29 refused). Before: a local copy let it pass.
const isDate = (s: string) => isRealDate(s);

export function daysInclusive(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000) + 1;
}

/** Checks a new request; returns a plain-words problem, or the cleaned request. */
export function checkRequest(input: RequestInput, today: string, homeBranchId: number | null):
  | { error: string }
  | { kind: RequestKind; fromDate: string | null; toDate: string | null; dayStatus: DayStatus | null; branchId: number | null; amountPaise: bigint | null; reason: string } {
  const kind = input.kind as RequestKind;
  if (!(kind in KIND_LABEL)) return { error: "Choose what you are asking for." };
  const reason = input.reason.trim().slice(0, 300);
  if (kind === "ADVANCE") {
    if (input.amountPaise === null || input.amountPaise <= 0n) return { error: "Type how much advance you need." };
    if (input.amountPaise > 10000000n) return { error: "That is more than Rs 1,00,000. Talk to the owner." };
    if (!reason) return { error: "Say what the advance is for." };
    return { kind, fromDate: null, toDate: null, dayStatus: null, branchId: null, amountPaise: input.amountPaise, reason };
  }
  if (!isDate(input.fromDate)) return { error: "Choose the date." };
  const to = input.toDate && kind !== "ATTENDANCE_FIX" ? input.toDate : input.fromDate;
  if (!isDate(to) || to < input.fromDate) return { error: "The last day cannot be before the first day." };
  if (daysInclusive(input.fromDate, to) > MAX_REQUEST_DAYS) return { error: `Ask for at most ${MAX_REQUEST_DAYS} days at a time.` };
  if (kind === "ATTENDANCE_FIX") {
    if (input.fromDate > today) return { error: "Attendance can only be corrected for today or earlier." };
    if (!(DAY_STATUSES as readonly string[]).includes(input.dayStatus)) return { error: "Choose what the day should show." };
    if (!reason) return { error: "Say why the attendance is wrong." };
    return { kind, fromDate: input.fromDate, toDate: input.fromDate, dayStatus: input.dayStatus as DayStatus, branchId: null, amountPaise: null, reason };
  }
  if (kind === "SHIFT_MOVE") {
    if (!input.branchId) return { error: "Choose the branch." };
    if (input.branchId === homeBranchId) return { error: "That is already your branch." };
    return { kind, fromDate: input.fromDate, toDate: to, dayStatus: null, branchId: input.branchId, amountPaise: null, reason };
  }
  return { kind, fromDate: input.fromDate, toDate: to, dayStatus: null, branchId: null, amountPaise: null, reason };
}

/** Where a new request goes first: the manager if they can sign in, otherwise straight to the owner. */
export function firstStep(manager: { employeeId: number; hasLogin: boolean } | null): Step {
  return manager?.hasLogin ? "MANAGER" : "OWNER";
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (14 Dec 2026, tracker 1.55, review D3-01): an advance given against an approved request must be exactly
 * the approved amount. Before: any amount could be typed on the payment screen (₹4,000 approved, ₹6,000 given,
 * past the owner's ₹5,000 rule). Now: a different amount is refused; the person gives the approved amount or asks
 * for a new approval. No variance is allowed (none was agreed). Money in paise.
 */
export function advanceAgainstRequestProblem(givenPaise: bigint, approvedPaise: bigint | null): string | null {
  if (approvedPaise === null || approvedPaise <= 0n) return "That request has no approved amount. Ask for a new approval.";
  if (givenPaise !== approvedPaise) {
    const rs = (p: bigint) => `₹${(p / 100n).toLocaleString("en-IN")}${p % 100n ? `.${String(p % 100n).padStart(2, "0")}` : ""}`;
    return `This request was approved for ${rs(approvedPaise)}. Give exactly that amount, or ask for a new approval for ${rs(givenPaise)}. Nothing was given.`;
  }
  return null;
}

/** After the manager says yes: done, or (advance above Rs 5,000) on to the owner. */
export function afterManagerYes(kind: RequestKind, amountPaise: bigint | null): "APPROVED" | "OWNER" {
  return kind === "ADVANCE" && (amountPaise ?? 0n) > OWNER_ADVANCE_LIMIT_PAISE ? "OWNER" : "APPROVED";
}

/** The manager has not answered within 2 days (age counted by the database clock): the owner may decide instead. */
export function managerOverdue(ageHours: number): boolean {
  return ageHours >= MANAGER_WAIT_DAYS * 24;
}

export type Decider = { isOwner: boolean; employeeId: number | null };
export type OpenRequest = { status: RequestStatus; step: Step; managerEmployeeId: number | null; employeeId: number; ageHours: number };

/** May this person decide this request now? Nobody decides their own request. */
export function canDecide(r: OpenRequest, who: Decider): boolean {
  if (r.status !== "WAITING") return false;
  if (who.employeeId !== null && who.employeeId === r.employeeId) return false;
  if (r.step === "MANAGER" && who.employeeId !== null && who.employeeId === r.managerEmployeeId) return true;
  if (!who.isOwner) return false;
  return r.step === "OWNER" || r.managerEmployeeId === null || managerOverdue(r.ageHours);
}

/** The days a request covers (for leave and shift moves), oldest first. */
export function requestDays(from: string, to: string): string[] {
  const out: string[] = [];
  const d = new Date(`${from}T00:00:00Z`);
  for (let i = 0; i < MAX_REQUEST_DAYS && d.toISOString().slice(0, 10) <= to; i += 1) {
    out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

/** A manager cannot be the person themself, nor anyone who (directly or not) reports to them. */
export function managerLoop(employeeId: number, managerId: number | null, managerOf: Map<number, number | null>): boolean {
  let m = managerId;
  for (let i = 0; m !== null && i < 100; i += 1) {
    if (m === employeeId) return true;
    m = managerOf.get(m) ?? null;
  }
  return false;
}
