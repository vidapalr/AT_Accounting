/**
 * Approval rules: pure functions, no database. Money in paise (bigint).
 *
 * The chain: a cashier asks, the accountant checks and passes it on, then the division
 * manager or the owner approves for good. The owner may also approve straight away.
 * Nobody approves their own request.
 */
export type ApprovalKind = "EXPENSE" | "SUPPLIER_PAYMENT";
export const APPROVAL_KINDS: ApprovalKind[] = ["EXPENSE", "SUPPLIER_PAYMENT"];
export type RequestKind = ApprovalKind | "SHOP_SPENDING";
export const KIND_LABEL: Record<RequestKind, string> = {
  SHOP_SPENDING: "Shop spending (cash from the drawer)",
  EXPENSE: "Expense",
  SUPPLIER_PAYMENT: "Payment to a supplier",
};
/** Which kinds can be sent for approval and posted by themselves today. */
export const LIVE_KINDS: ApprovalKind[] = ["EXPENSE", "SUPPLIER_PAYMENT"];

/*
 * Author: Ravi Shanker Vidapalapati
 * Change (14 Dec 2026, tracker 1.54, review 04): new state POSTING ("approved, being posted").
 * Before: a request was marked APPROVED first and posted afterwards; an interruption in between left it "Approved
 * and posted" with nothing posted. Now: POSTING until the entry is made, then APPROVED with the entry's number (or
 * FAILED). A request left in POSTING can be posted again safely (its fixed reference stops a second entry).
 */
/*
 * Author: Ravi Shanker Vidapalapati
 * Change (15 Dec 2026, tracker 1.60, review 09 D9-01): two new states. NEEDS_CHECK: the saved record did not match
 * (missing, void, another company or another amount), so the request is held for the owner and never posted again.
 * CHECKED: the owner looked at the books and closed it with a note. Before: such a request became APPROVED.
 */
export type RequestStatus = "WAITING_CHECK" | "WAITING_FINAL" | "POSTING" | "APPROVED" | "REJECTED" | "CANCELLED" | "FAILED" | "NEEDS_CHECK" | "CHECKED";

export const limitKey = (kind: ApprovalKind) => `approval_limit_${kind}`;

/** Limit in paise, or null when no limit is set (then nothing needs approval). */
export function parseLimit(value: string | null | undefined): bigint | null {
  if (value === null || value === undefined || value.trim() === "") return null;
  return /^\d{1,15}$/.test(value.trim()) ? BigInt(value.trim()) : null;
}

/** "5000" or "5000.50" (rupees) to paise, or null when blank. Throws on anything else. */
export function rupeesToLimit(text: string): bigint | null {
  const t = text.trim().replace(/,/g, "");
  if (t === "") return null;
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(t)) throw new Error("Enter a rupee amount like 5000");
  const [w, f = ""] = t.split(".");
  return BigInt(w) * 100n + BigInt(f.padEnd(2, "0"));
}

/** The owner never needs approval. Everyone else does when the amount is above the limit. */
export function needsApproval(role: string, limit: bigint | null, amount: bigint): boolean {
  if (role === "GROUP_OWNER") return false;
  if (limit === null) return false;
  return amount > limit;
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Change (14 Dec 2026, tracker 1.54, review 03): the one spending limit for shop spending, used by the screen,
 * the assistant and approvals alike.
 * Before: the screen worked the limit out itself, and a shop-spending draft approved from the assistant had no
 * limit at all. Now: everyone calls this. Cashier: the smaller of the fixed cashier limit and the owner's expense
 * limit. Manager: no limit (owner, 5 Dec 2026). Accountant and others: the owner's expense limit (none set = none).
 * Why: one rule, so no screen can be used to get round it.
 */
export function shopSpendingLimit(role: string, expenseLimit: bigint | null, cashierFixed: bigint): bigint | null {
  if (role === "CASHIER") return expenseLimit !== null && expenseLimit < cashierFixed ? expenseLimit : cashierFixed;
  if (role === "DIVISION_MANAGER") return null;
  return expenseLimit;
}

/*
 * Author: Ravi Shanker Vidapalapati
 * Change (23 Dec 2026, tracker 4.1 approval designer): the owner chooses, for each kind (expense, supplier payment,
 * shop spending), how many steps an approval has and who gives the final approval. Before: fixed for every kind
 * (a cashier's request checked by the accountant, then the division manager or the owner). Now: the same by
 * default; "one step" sends even a cashier's request straight to the final approver; "owner only" means the division
 * manager can no longer give the final approval (or reject) for that kind. The steps are fixed when a request is
 * sent; who may approve is checked at the moment of approving, so tightening it applies to requests already waiting.
 * A stored value that cannot be read gives the stricter choice (two steps, owner only), never the looser one.
 */
export type ApprovalDesign = { steps: 1 | 2; finalBy: "MANAGER_OR_OWNER" | "OWNER_ONLY" };
export const DEFAULT_DESIGN: ApprovalDesign = { steps: 2, finalBy: "MANAGER_OR_OWNER" };
export const DESIGN_KINDS: RequestKind[] = ["EXPENSE", "SUPPLIER_PAYMENT", "SHOP_SPENDING"];
export const designKey = (kind: RequestKind, part: "steps" | "final") => `approval_${part}_${kind}`;

export function parseDesign(steps: string | null | undefined, finalBy: string | null | undefined): ApprovalDesign {
  const st = steps === undefined || steps === null || steps === "" ? 2 : steps === "1" ? 1 : 2;
  const fb = finalBy === undefined || finalBy === null || finalBy === "" || finalBy === "MANAGER_OR_OWNER" ? "MANAGER_OR_OWNER" : "OWNER_ONLY";
  return { steps: st, finalBy: fb };
}

/** Where a new request starts. With two steps, a cashier's request is checked by the accountant first. */
export function firstStatus(requesterRole: string, design: ApprovalDesign = DEFAULT_DESIGN): RequestStatus {
  return requesterRole === "CASHIER" && design.steps === 2 ? "WAITING_CHECK" : "WAITING_FINAL";
}

export type RequestView = { status: RequestStatus; requestedBy: number };

/** The accountant checks and passes it on. Not their own request. */
export function canCheck(role: string, userId: number, r: RequestView): boolean {
  return role === "ACCOUNTANT" && r.status === "WAITING_CHECK" && r.requestedBy !== userId;
}

/** Final approval: the division manager (after the check, unless the kind is owner only) or the owner (at any waiting
 * step). Not their own request. 4.1 (23 Dec 2026): takes the kind's design. */
export function canFinalApprove(role: string, userId: number, r: RequestView, design: ApprovalDesign = DEFAULT_DESIGN): boolean {
  if (r.requestedBy === userId) return false;
  if (role === "GROUP_OWNER") return r.status === "WAITING_CHECK" || r.status === "WAITING_FINAL";
  if (role === "DIVISION_MANAGER") return design.finalBy === "MANAGER_OR_OWNER" && r.status === "WAITING_FINAL";
  return false;
}

/** Anyone who could act may also reject. */
export function canReject(role: string, userId: number, r: RequestView, design: ApprovalDesign = DEFAULT_DESIGN): boolean {
  return canCheck(role, userId, r) || canFinalApprove(role, userId, r, design);
}

/** Plain words for the waiting step, by the kind's design. */
export function waitingWords(status: RequestStatus, design: ApprovalDesign): string {
  if (status === "WAITING_FINAL") return design.finalBy === "OWNER_ONLY" ? "Waiting for the owner" : STATUS_WORDS.WAITING_FINAL;
  return STATUS_WORDS[status];
}

/** The person who asked can withdraw it while it still waits. */
export function canCancel(userId: number, r: RequestView): boolean {
  return r.requestedBy === userId && (r.status === "WAITING_CHECK" || r.status === "WAITING_FINAL");
}

export const STATUS_WORDS: Record<RequestStatus, string> = {
  WAITING_CHECK: "Waiting for the accountant",
  WAITING_FINAL: "Waiting for the division manager or owner",
  POSTING: "Approved, being posted",
  APPROVED: "Approved and posted",
  REJECTED: "Rejected",
  CANCELLED: "Withdrawn",
  FAILED: "Approved but could not be posted",
  NEEDS_CHECK: "Needs checking: the saved record does not match",
  CHECKED: "Checked by the owner and closed",
};

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (15 Dec 2026, tracker 1.60, review 09 D9-01): only the owner may close a request held as NEEDS_CHECK,
 * after checking the books (it is never posted again from here).
 */
export function canCloseChecked(role: string, r: RequestView): boolean {
  return r.status === "NEEDS_CHECK" && role === "GROUP_OWNER";
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (14 Dec 2026, tracker 1.54, review 04): when "Post it now" may be offered for a request left in POSTING.
 * Only after a few minutes (a save still running is not interrupted), and only to someone who could approve it.
 */
export const STUCK_AFTER_MINUTES = 5;
export function canPostAgain(role: string, userId: number, r: RequestView & { minutesSinceApproval: number }): boolean {
  if (r.status !== "POSTING" || r.minutesSinceApproval < STUCK_AFTER_MINUTES) return false;
  if (r.requestedBy === userId) return false;
  return role === "GROUP_OWNER" || role === "DIVISION_MANAGER";
}
