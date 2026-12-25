import { Suspense } from "react";
import { requesterScopeSql } from "@/lib/scope";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { isMissingTable } from "@/lib/db-errors";
import SubmitButton from "@/components/SubmitButton";
import {
  KIND_LABEL, DEFAULT_DESIGN, canCancel, canCheck, canCloseChecked, canFinalApprove, canPostAgain, canReject, waitingWords,
  type RequestKind, type RequestStatus,
} from "@/lib/approval-rules";
import { loadApprovalDesign } from "@/lib/approval-design";
import {
  approveRequestAction, cancelRequestAction, checkRequestAction, closeCheckedRequestAction, postAgainRequestAction, rejectRequestAction,
} from "@/lib/approval-request-actions";

type Props = { searchParams: Promise<{ result?: string; page?: string }> };
type Row = RowDataPacket & Record<string, unknown>;

const rupees = (p: bigint) => `₹${(p / 100n).toLocaleString("en-IN")}.${String(p % 100n).padStart(2, "0")}`;
const MESSAGES: Record<string, [string, boolean]> = {
  checked: ["Checked and passed on for final approval.", true],
  approved: ["Approved, and the entry has been posted.", true],
  failed: ["Approved, but the entry could not be posted. See the reason below.", false],
  rejected: ["Rejected.", true],
  cancelled: ["Withdrawn.", true],
  "reason-needed": ["Please type a reason to reject.", false],
  "not-allowed": ["That is no longer possible (someone else may have acted, or it is your own request).", false],
  // Review D35-03 (25 Dec 2026), Ravi Shanker Vidapalapati: the rule or the person's access changed after the page opened.
  "owner-only": ["The approval rule changed: this kind now needs the owner's approval. Nothing was changed. Please open the request again.", false],
  "step-failed": ["It could not be saved just now, so nothing was changed. Please try again.", false],
  "access-changed": ["Your access was changed after this page was opened, so nothing was changed. Please open the page again.", false],
  invalid: ["Something was wrong with that request.", false],
  // Tracker 1.59 part 4 (review 4.3), Ravi Shanker Vidapalapati: a late posting attempt shows the request's latest state.
  "already-posted": ["This was already posted by a later attempt. Nothing was posted twice.", true],
  superseded: ["This posting was replaced by a later attempt. See the request's latest status below.", false],
  // Tracker 1.60 (review 09 D9-01), Ravi Shanker Vidapalapati: held requests and the owner's close.
  held: ["Approved, but the saved record does not match. It is held as \u201cNeeds checking\u201d and will not be posted again.", false],
  "closed-checked": ["Closed after checking. Nothing was posted.", true],
  "note-needed": ["Please type what you found before closing.", false],
  "close-failed": ["It could not be closed (nothing was changed). Please try again.", false],
  // Tracker 1.60 (review D11-01): posting cut off (database unreachable, or the connection lost while saving).
  // Tracker 4.1 (23 Dec 2026): the owner's approval design could not be read, so nothing was approved or rejected.
  "design-unread": ["The approval rules could not be read just now, so nothing was changed. Please try again in a minute.", false],
  "posting-interrupted": ["Approved, but posting did not finish (the connection was lost). Nothing is booked twice: after five minutes use \u201cPost it now\u201d on this request.", false],
};
const box: React.CSSProperties = { border: "1px solid #e2e8f0", borderRadius: 10, padding: 16, margin: "12px 0", background: "#fff" };
const big: React.CSSProperties = { fontSize: 16, padding: "12px 22px" };

async function Content({ searchParams }: Props) {
  const user = await requireAccess("approval_requests");
  const { result = "", page = "1" } = await searchParams;
  const pageNo = /^[1-9]\d{0,4}$/.test(page) ? Number(page) : 1;

  // A branch login sees its own requests and those of people who work at its branches.
  const theirs = requesterScopeSql(user, "r.requested_by");
  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (14 Dec 2026, tracker 1.59 part 5, review 4.2 / D2-06): open requests are their own list, 100 per page with
   * Next / Previous, "being posted" first, then waiting for final approval, then waiting for a check (oldest first in
   * each); finished requests are a separate list of the latest 100. Before (part 4): one list of 200 with open ones
   * first, so beyond 200 open requests some could not be reached.
   */
  const OPEN_PAGE = 100;
  // Tracker 1.60 (review 09 D9-01): "Needs checking" is open (it waits for the owner) and shown first.
  const OPEN = "('WAITING_CHECK', 'WAITING_FINAL', 'POSTING', 'NEEDS_CHECK')";
  const cols = `r.*, DATE_FORMAT(CONVERT_TZ(r.created_at, '+00:00', '+05:30'), '%d %b %Y, %H:%i') AS at,
              TIMESTAMPDIFF(MINUTE, r.final_at, UTC_TIMESTAMP()) AS since_final,
              q.full_name AS requester, c.full_name AS checker, f.full_name AS finaler,
              (SELECT JSON_UNQUOTE(JSON_EXTRACT(e.details_json, '$.note')) FROM acct_audit_events e
                WHERE e.legal_business_id = r.legal_business_id AND e.subject_type = 'APPROVAL_REQUEST' AND e.subject_id = r.id
                  AND e.action = 'APPROVAL_CHECKED_CLOSED' ORDER BY e.id DESC LIMIT 1) AS closed_note,
              (SELECT u.full_name FROM acct_audit_events e JOIN acct_app_users u ON u.id = e.actor_user_id
                WHERE e.legal_business_id = r.legal_business_id AND e.subject_type = 'APPROVAL_REQUEST' AND e.subject_id = r.id
                  AND e.action = 'APPROVAL_CHECKED_CLOSED' ORDER BY e.id DESC LIMIT 1) AS closed_by
         FROM acct_approval_requests r
         LEFT JOIN acct_app_users q ON q.id = r.requested_by
         LEFT JOIN acct_app_users c ON c.id = r.checked_by
         LEFT JOIN acct_app_users f ON f.id = r.final_by`;
  let openRows: Row[] = [];
  let doneRows: Row[] = [];
  let openCount = 0;
  try {
    [openRows] = await db.execute<Row[]>(
      `SELECT ${cols} WHERE r.legal_business_id = ?${theirs.sql} AND r.status IN ${OPEN}
        ORDER BY FIELD(r.status, 'NEEDS_CHECK', 'POSTING', 'WAITING_FINAL', 'WAITING_CHECK'), r.id
        LIMIT ${OPEN_PAGE} OFFSET ${(pageNo - 1) * OPEN_PAGE}`, [user.legal_business_id, ...theirs.params]);
    const [[n]] = await db.execute<Row[]>(
      `SELECT COUNT(*) AS n FROM acct_approval_requests r WHERE r.legal_business_id = ?${theirs.sql} AND r.status IN ${OPEN}`,
      [user.legal_business_id, ...theirs.params]);
    openCount = Number(n.n);
    [doneRows] = await db.execute<Row[]>(
      `SELECT ${cols} WHERE r.legal_business_id = ?${theirs.sql} AND r.status NOT IN ${OPEN} ORDER BY r.id DESC LIMIT 100`,
      [user.legal_business_id, ...theirs.params]);
  } catch (e) {
    if (isMissingTable(e)) return <p role="alert" style={{ color: "#b91c1c" }}>Approvals are not set up yet. Run database step 081 (migrations/081_approval_requests.sql).</p>;
    throw e;
  }
  const pages = Math.max(1, Math.ceil(openCount / OPEN_PAGE));
  const firstNo = (pageNo - 1) * OPEN_PAGE + 1;

  const view = (r: Row) => ({ status: String(r.status) as RequestStatus, requestedBy: Number(r.requested_by) });
  // 4.1 (23 Dec 2026, Ravi Shanker Vidapalapati): buttons and words follow each kind's approval design (the server
  // checks it again on approve and reject).
  const designs = await loadApprovalDesign(db, user.legal_business_id);
  const design = (r: Row) => designs[String(r.kind) as RequestKind] ?? DEFAULT_DESIGN;
  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (14 Dec 2026, tracker 1.54, review 04): a request left "Approved, being posted" for some minutes (the app
   * stopped while posting) is shown under "Waiting for you" with a "Post it now" button. Before: there was no such
   * state; it looked "Approved and posted" with nothing posted.
   */
  const stuck = (r: Row) => canPostAgain(user.role, user.id, { ...view(r), minutesSinceApproval: Number(r.since_final ?? 0) });
  const mine = (r: Row) => canCheck(user.role, user.id, view(r)) || canFinalApprove(user.role, user.id, view(r), design(r)) || stuck(r) || canCloseChecked(user.role, view(r));
  const toAct = openRows.filter(mine);
  const others = [...openRows.filter((r) => !mine(r)), ...doneRows];
  const msg = MESSAGES[result];

  const card = (r: Row) => {
    const v = view(r);
    return (
      <div key={String(r.id)} style={box}>
        <strong>{KIND_LABEL[String(r.kind) as RequestKind] ?? String(r.kind)} · {rupees(BigInt(String(r.amount)))}</strong>
        <div style={{ color: "#475569", margin: "4px 0" }}>{String(r.summary)}</div>
        <div style={{ color: "#64748b", fontSize: 14 }}>
          Asked by {String(r.requester ?? "?")} on {String(r.at)}
          {r.checker ? ` · checked by ${String(r.checker)}` : ""}
          {r.finaler && v.status !== "WAITING_FINAL" ? ` · ${v.status === "REJECTED" ? "rejected" : v.status === "CANCELLED" ? "withdrawn" : "approved"} by ${String(r.finaler)}` : ""}
          {v.status === "APPROVED" && r.result_note ? ` · ${String(r.result_note)}` : ""}
        </div>
        <div style={{ margin: "6px 0", color: v.status === "APPROVED" ? "#166534" : v.status === "FAILED" || v.status === "REJECTED" || v.status === "NEEDS_CHECK" ? "#b91c1c" : "#92400e" }}>
          {waitingWords(v.status, design(r))}
          {r.reject_reason ? `: ${String(r.reject_reason)}` : ""}
          {(v.status === "FAILED" || v.status === "NEEDS_CHECK" || v.status === "CHECKED") && r.result_note ? `: ${String(r.result_note)}` : ""}
        </div>
        {/* Tracker 1.60 (review D10-01), Ravi Shanker Vidapalapati: the reason stays; the owner's note is shown under it. */}
        {v.status === "CHECKED" && r.closed_note && (
          <div style={{ color: "#334155", margin: "0 0 6px" }}>Owner&rsquo;s note{r.closed_by ? ` (${String(r.closed_by)})` : ""}: {String(r.closed_note)}</div>
        )}
        {stuck(r) && (
          <p style={{ color: "#92400e", margin: "4px 0 8px" }}>
            The app stopped while posting this. Press &ldquo;Post it now&rdquo;: if the entry was already made, it is found and linked, never made twice.
          </p>
        )}
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-start" }}>
          {canCheck(user.role, user.id, v) && (
            <form action={checkRequestAction}><input type="hidden" name="id" value={String(r.id)} /><SubmitButton label="Checked, pass on" /></form>
          )}
          {canFinalApprove(user.role, user.id, v, design(r)) && (
            <form action={approveRequestAction}><input type="hidden" name="id" value={String(r.id)} /><SubmitButton label="Approve and post" question="Approve this and post the entry now?" /></form>
          )}
          {stuck(r) && (
            <form action={postAgainRequestAction}><input type="hidden" name="id" value={String(r.id)} /><SubmitButton label="Post it now" /></form>
          )}
          {canCloseChecked(user.role, v) && (
            <form action={closeCheckedRequestAction} style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <input type="hidden" name="id" value={String(r.id)} />
              <input name="note" required placeholder="What you found in the books" maxLength={300} style={{ padding: 12, border: "1px solid #cbd5e1", borderRadius: 8, fontSize: 16, minWidth: 240 }} />
              <SubmitButton label="Checked, close it" question="Close this request? Nothing will be posted." />
            </form>
          )}
          {canReject(user.role, user.id, v, design(r)) && (
            <form action={rejectRequestAction} style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <input type="hidden" name="id" value={String(r.id)} />
              <input name="reason" placeholder="Reason" maxLength={300} style={{ padding: 12, border: "1px solid #cbd5e1", borderRadius: 8, fontSize: 16 }} />
              <button type="submit" className="btn-link" style={{ ...big, cursor: "pointer" }}>Reject</button>
            </form>
          )}
          {canCancel(user.id, v) && (
            <form action={cancelRequestAction}><input type="hidden" name="id" value={String(r.id)} /><button type="submit" className="btn-link" style={{ ...big, cursor: "pointer" }}>Withdraw</button></form>
          )}
        </div>
      </div>
    );
  };

  return (
    <>
      {msg && <p role="status" style={{ color: msg[1] ? "#166534" : "#b91c1c" }}>{msg[0]}</p>}
      <p style={{ color: "#475569" }}>
        {/*
          * Author: Ravi Shanker Vidapalapati
          * Change (15 Dec 2026, tracker 1.60, review 09 P2): a page left empty because others finished requests says so
          * and links to the last page. Before: it read "Showing 101 to 100".
          */}
        {openCount === 0 ? "No open requests." : openRows.length === 0
          ? <>This page is now empty (others may have finished some requests). <a className="btn-link" href={`/accounting/approvals?page=${pages}`}>Go to page {pages}</a></>
          : `Open requests: ${openCount}. Showing ${firstNo} to ${firstNo + openRows.length - 1}; needing a check of the books first, then being posted, then waiting for final approval, then waiting for a check.`}
      </p>
      {pages > 1 && (
        <p style={{ display: "flex", gap: 12 }}>
          {pageNo > 1 && <a className="btn-link" href={`/accounting/approvals?page=${pageNo - 1}`}>← Previous {OPEN_PAGE}</a>}
          <span>Page {pageNo} of {pages}</span>
          {pageNo < pages && <a className="btn-link" href={`/accounting/approvals?page=${pageNo + 1}`}>Next {OPEN_PAGE} →</a>}
        </p>
      )}
      <h2>Waiting for you on this page ({toAct.length})</h2>
      {toAct.length === 0 ? <p style={{ color: "#64748b" }}>Nothing is waiting for you.</p> : toAct.map(card)}
      <h2>Everything else (open ones on this page, then the latest 100 finished)</h2>
      {others.length === 0 ? <p style={{ color: "#64748b" }}>No other requests yet.</p> : others.map(card)}
    </>
  );
}

export default function ApprovalsPage(props: Props) {
  return (
    <main style={{ maxWidth: 820, margin: "0 auto", padding: 24 }}>
      <h1>Approvals</h1>
      <p style={{ color: "#475569" }}>
        An entry above its limit is not posted. By default the accountant checks a cashier&apos;s request, then the division manager or the owner approves it for good, and it posts by itself; the owner can change the steps for each kind under Group rules. The owner can approve at any step. Nobody approves their own request.
      </p>
      <Suspense fallback={<p>Loading...</p>}><Content {...props} /></Suspense>
    </main>
  );
}
