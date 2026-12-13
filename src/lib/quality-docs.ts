/**
 * Document control (ISO 9001 clause 7.5), tracker 1.41 part 2: procedures, forms and price lists with numbered,
 * approved versions and a review date. Pure rules for the pages, actions and tests.
 */

export const DOC_KINDS = {
  PROCEDURE: "Procedure",
  FORM: "Form",
  WORK_INSTRUCTION: "Work instruction",
  POLICY: "Policy",
  PRICE_LIST: "Price list",
  OTHER: "Other",
} as const;
export type DocKind = keyof typeof DOC_KINDS;

export type VersionStatus = "DRAFT" | "CURRENT" | "REPLACED" | "REJECTED";
export const VERSION_STATUS: Record<VersionStatus, string> = { DRAFT: "Draft, waiting for approval", CURRENT: "Current", REPLACED: "Replaced", REJECTED: "Not approved" };

/**
 * Words for a version's state. A withdrawn paper keeps its last approved version for the record, but it is not
 * "current" or "in use" any more (review D1, document control).
 */
export function versionWord(status: VersionStatus, paperWithdrawn: boolean): string {
  return paperWithdrawn && status === "CURRENT" ? "Last in use (paper withdrawn)" : VERSION_STATUS[status];
}

/**
 * The owner pressed Approve or Not approved on the draft he was reading. It is only decided if that same draft
 * is still the one waiting (a draft rejected and rewritten meanwhile is a different version): approving must
 * never land on a version he has not read.
 */
export function sameDraft(readVersionId: number, waitingVersionId: number | null): boolean {
  return Number.isSafeInteger(readVersionId) && readVersionId > 0 && waitingVersionId === readVersionId;
}

/** The day a review is due: approved day plus the review period (months), clamped to the month's last day. */
export function reviewDue(approvedOn: string, months: number): string {
  const [y, m, d] = approvedOn.split("-").map(Number);
  const total = (m - 1) + months;
  const year = y + Math.floor(total / 12);
  const month = (total % 12) + 1;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${String(month).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

export type DocState = "NO_VERSION" | "DRAFT_ONLY" | "CURRENT" | "REVIEW_SOON" | "REVIEW_LATE" | "WITHDRAWN";

/**
 * A paper's state for the list: withdrawn; no version yet; only a draft; current (review due within 30 days =
 * soon, past = late).
 */
export function docState(d: { status: "ACTIVE" | "WITHDRAWN"; hasCurrent: boolean; hasDraft: boolean; reviewDue: string | null }, today: string, soonDays = 30): DocState {
  if (d.status === "WITHDRAWN") return "WITHDRAWN";
  if (!d.hasCurrent) return d.hasDraft ? "DRAFT_ONLY" : "NO_VERSION";
  if (d.reviewDue && d.reviewDue < today) return "REVIEW_LATE";
  if (d.reviewDue) {
    const days = (Date.parse(`${d.reviewDue}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000;
    if (days <= soonDays) return "REVIEW_SOON";
  }
  return "CURRENT";
}

/** A new version needs a change note and either text or a file. */
export function checkDraft(v: { body: string; documentId: number | null; changeNote: string }): string | null {
  if (v.changeNote.trim().length < 3) return "Write in one line what changed (for a first version: \"First version\").";
  if (v.body.trim().length < 10 && v.documentId === null) return "Write the text, or choose an uploaded file.";
  return null;
}

/**
 * Which version a person may open: everyone the current one; drafts and rejected ones the people who write them
 * (and the auditor); replaced ones the owner, accountant and auditor.
 */
export function canSeeVersion(role: string, status: VersionStatus): boolean {
  if (status === "CURRENT") return true;
  if (role === "GROUP_OWNER" || role === "ACCOUNTANT" || role === "AUDITOR") return true;
  return (status === "DRAFT" || status === "REJECTED") && role === "DIVISION_MANAGER";
}

/** Who may write drafts (owner, accountant, managers) and who approves (owner). */
export const canDraftDocs = (role: string) => role === "GROUP_OWNER" || role === "ACCOUNTANT" || role === "DIVISION_MANAGER";
export const canApproveDocs = (role: string) => role === "GROUP_OWNER";

/** Words and colour of each state in the list. */
export const DOC_STATE: Record<DocState, { label: string; tone: "ok" | "wait" | "bad" | "info" | "plain" }> = {
  CURRENT: { label: "In use", tone: "ok" },
  REVIEW_SOON: { label: "Review soon", tone: "wait" },
  REVIEW_LATE: { label: "Review overdue", tone: "bad" },
  DRAFT_ONLY: { label: "Draft, not approved yet", tone: "info" },
  NO_VERSION: { label: "No version", tone: "plain" },
  WITHDRAWN: { label: "Withdrawn", tone: "plain" },
};
