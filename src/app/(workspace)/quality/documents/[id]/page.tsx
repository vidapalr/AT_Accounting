import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { todayInIndia } from "@/lib/format";
import { cell, box, field, muted, bigButton } from "@/lib/ui/styles";
import { Badge, Field, Notice, PageHeader, Section } from "@/components/ui";
import PrintButton from "@/components/PrintButton";
import { canApproveDocs, canDraftDocs, canSeeVersion, DOC_KINDS, DOC_STATE, docState, versionWord, type DocKind, type VersionStatus } from "@/lib/quality-docs";
import { confirmReviewAction, decideVersionAction, newVersionAction, updateDocSettingsAction, withdrawDocAction } from "@/lib/quality-doc-actions";
import { loadDocumentChoices } from "@/lib/loan-paper-data";

type Row = RowDataPacket & Record<string, string | number | null>;
type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ saved?: string; error?: string; v?: string }> };

function Body({ v }: { v: Row }) {
  return (
    <>
      {v.body && <div style={{ whiteSpace: "pre-wrap", lineHeight: 1.6, padding: "8px 0" }}>{String(v.body)}</div>}
      {v.business_document_id && <p><a href={`/api/documents/${v.business_document_id}/preview`} target="_blank" rel="noreferrer">Open the file: {String(v.document_name ?? "document")}</a></p>}
    </>
  );
}

/** One procedure or form: the version in use, the draft waiting for approval, and every earlier version. */
async function Content({ params, searchParams }: Props) {
  const user = await requireAccess("quality");
  const { id } = await params;
  const q = await searchParams;
  if (!/^[1-9]\d{0,17}$/.test(id)) notFound();
  const businessId = user.legal_business_id;
  const today = todayInIndia();
  const [docs] = await db.execute<Row[]>(
    `SELECT d.*, u.full_name AS keeper FROM acct_quality_docs d LEFT JOIN acct_app_users u ON u.id = d.keeper_user_id WHERE d.legal_business_id = ? AND d.id = ?`,
    [businessId, id]
  );
  const d = docs[0];
  if (!d) notFound();
  const [versions] = await db.execute<Row[]>(
    `SELECT v.*, DATE_FORMAT(v.prepared_at, '%Y-%m-%d') AS prepared_on, DATE_FORMAT(v.decided_at, '%Y-%m-%d') AS decided_on,
            DATE_FORMAT(v.review_due, '%Y-%m-%d') AS due, p.full_name AS preparer, a.full_name AS decider, b.document_name
       FROM acct_quality_doc_versions v
       LEFT JOIN acct_app_users p ON p.id = v.prepared_by
       LEFT JOIN acct_app_users a ON a.id = v.decided_by
       LEFT JOIN acct_business_documents b ON b.id = v.business_document_id AND b.legal_business_id = v.legal_business_id
      WHERE v.legal_business_id = ? AND v.doc_id = ? ORDER BY v.version_no DESC`,
    [businessId, id]
  );
  const current = versions.find((v) => v.status === "CURRENT");
  const draft = versions.find((v) => v.status === "DRAFT");
  const seeable = versions.filter((v) => canSeeVersion(user.role, String(v.status) as VersionStatus));
  // Staff: a paper with no approved version is not theirs to read yet.
  if (!current && seeable.length === 0) notFound();
  const state = docState({ status: d.status === "WITHDRAWN" ? "WITHDRAWN" : "ACTIVE", hasCurrent: !!current, hasDraft: !!draft, reviewDue: current?.due ? String(current.due) : null }, today);
  const active = d.status === "ACTIVE";
  const canWrite = active && canDraftDocs(user.role) && canAccess(user, "quality", "EDIT");
  const isOwner = canApproveDocs(user.role);
  const opened = q.v ? seeable.find((v) => String(v.version_no) === q.v && v.status !== "CURRENT" && v.status !== "DRAFT") : undefined;
  const docsList = canWrite ? await loadDocumentChoices(businessId) : [];
  const [people] = isOwner
    ? await db.execute<Row[]>(
        `SELECT DISTINCT u.id, u.full_name FROM acct_user_access a JOIN acct_app_users u ON u.id = a.user_id
          WHERE a.legal_business_id = ? AND a.role <> 'INVESTOR' AND u.status = 'ACTIVE' ORDER BY u.full_name`, [businessId])
    : [[] as Row[]];
  const hidden = <input type="hidden" name="doc_id" value={id} />;

  return (
    <main style={{ maxWidth: 900 }}>
      <PageHeader
        title={`${d.doc_code}: ${d.title}`}
        intro={`${DOC_KINDS[String(d.kind) as DocKind]} · kept by ${d.keeper ?? "no one yet"} · review every ${d.review_months} months`}
        actions={<PrintButton label="Print" />}
      />
      <p className="no-print"><Link href="/quality/documents">Back to Procedures and forms</Link> · <Badge tone={DOC_STATE[state].tone}>{DOC_STATE[state].label}</Badge></p>
      {q.saved && <Notice tone="ok">{q.saved}</Notice>}
      {q.error && <Notice tone="error">Not done: {q.error}</Notice>}
      {d.status === "WITHDRAWN" && <Notice tone="info">Withdrawn: {String(d.withdraw_reason ?? "")}. Kept for the record; not in use.</Notice>}
      {state === "REVIEW_LATE" && <Notice tone="warn">The review was due on {String(current?.due)}. Read it again: if it is still right, confirm the review; if not, write a new version.</Notice>}

      {opened ? (
        <Section title={`Version ${opened.version_no} (${versionWord(String(opened.status) as VersionStatus, !active)})`}>
          <Notice tone="info">This is an old version kept for the record. <Link href={`/quality/documents/${id}`}>{active ? "Back to the version in use" : "Back to the paper"}</Link></Notice>
          <Body v={opened} />
        </Section>
      ) : current ? (
        <Section title={active ? `Version ${current.version_no}, in use` : `Version ${current.version_no}, last in use (paper withdrawn, not to be used)`}>
          <p style={muted}>Approved {String(current.decided_on)} by {String(current.decider ?? "")} · review by {String(current.due ?? "—")} · what changed: {String(current.change_note)}</p>
          <Body v={current} />
          {isOwner && active && (
            <form action={confirmReviewAction} className="no-print" style={{ marginTop: 8 }}>
              {hidden}
              <input type="hidden" name="version_id" value={String(current.id)} />
              <button type="submit" className="btn-link">Reviewed, still right: move the review date on</button>
            </form>
          )}
        </Section>
      ) : (
        <Notice tone="info">No version has been approved yet, so staff do not see this paper.</Notice>
      )}

      {draft && canSeeVersion(user.role, "DRAFT") && (
        <Section title={`Version ${draft.version_no}: draft waiting for approval`}>
          <p style={muted}>Written {String(draft.prepared_on)} by {String(draft.preparer ?? "")} · what changed: {String(draft.change_note)}</p>
          <div style={{ ...box, background: "#fffbeb" }}><Body v={draft} /></div>
          {isOwner && active && (
            <form action={decideVersionAction} className="no-print" style={{ display: "grid", gap: 8, marginTop: 10, maxWidth: 560 }}>
              {hidden}
              {/* The version read here: the decision is refused if another draft has taken its place. */}
              <input type="hidden" name="version_id" value={String(draft.id)} />
              <input name="decision_note" maxLength={300} placeholder="Note (needed if not approved)" style={field} />
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                <button type="submit" name="decision" value="approve" className="btn-link btn-link-primary" style={bigButton}>Approve: make it the version in use</button>
                <button type="submit" name="decision" value="reject" className="btn-link" style={bigButton}>Not approved</button>
              </div>
            </form>
          )}
        </Section>
      )}

      {canWrite && !draft && (
        <details className="no-print" style={{ ...box, marginTop: 16 }}>
          <summary style={{ cursor: "pointer", fontWeight: 700 }}>Write a new version</summary>
          <form action={newVersionAction} style={{ display: "grid", gap: 10, marginTop: 10 }}>
            {hidden}
            <Field label="What changed (one line)"><input name="change_note" required minLength={3} maxLength={300} placeholder="e.g. Closing time changed to 9:30 pm" style={field} /></Field>
            <Field label="The text"><textarea name="body" rows={10} maxLength={100000} defaultValue={String(current?.body ?? "")} style={field} /></Field>
            <Field label="Or an uploaded file">
              <select name="document_id" defaultValue={current?.business_document_id ? String(current.business_document_id) : ""} style={field}>
                <option value="">No file</option>
                {docsList.map((x) => <option key={x.id} value={x.id}>{x.name} ({x.uploaded})</option>)}
              </select>
            </Field>
            <button type="submit" className="btn-link btn-link-primary" style={bigButton}>Save as draft</button>
          </form>
        </details>
      )}

      {seeable.length > 0 && (
        <Section title="All versions">
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead><tr><th style={cell}>Version</th><th style={cell}>What changed</th><th style={cell}>Written</th><th style={cell}>Decided</th><th style={cell}>State</th></tr></thead>
            <tbody>
              {seeable.map((v) => (
                <tr key={String(v.id)}>
                  <td style={cell}>{v.status === "CURRENT" || v.status === "DRAFT" ? `v${v.version_no}` : <Link href={`/quality/documents/${id}?v=${v.version_no}`}>v{String(v.version_no)}</Link>}</td>
                  <td style={cell}>{String(v.change_note)}</td>
                  <td style={cell}>{String(v.prepared_on)}<div style={muted}>{String(v.preparer ?? "")}</div></td>
                  <td style={cell}>{v.decided_on ? <>{String(v.decided_on)}<div style={muted}>{String(v.decider ?? "")}{v.decision_note ? `: ${v.decision_note}` : ""}</div></> : "—"}</td>
                  <td style={cell}>{versionWord(String(v.status) as VersionStatus, !active)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
      )}

      {isOwner && active && (
        <details className="no-print" style={{ marginTop: 20 }}>
          <summary style={{ cursor: "pointer", color: "#64748b" }}>Who keeps it, review period, withdraw</summary>
          <form action={updateDocSettingsAction} style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "end", marginTop: 10 }}>
            {hidden}
            <Field label="Kept by">
              <select name="keeper_user_id" defaultValue={d.keeper_user_id === null ? "" : String(d.keeper_user_id)} style={field}>
                <option value="">No one</option>
                {people.map((p) => <option key={String(p.id)} value={String(p.id)}>{String(p.full_name)}</option>)}
              </select>
            </Field>
            <Field label="Review every (months)"><input name="review_months" type="number" min={1} max={60} defaultValue={Number(d.review_months)} style={{ ...field, width: 120 }} /></Field>
            <button type="submit" className="btn-link">Save</button>
          </form>
          <form action={withdrawDocAction} style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
            {hidden}
            <input name="reason" required minLength={3} maxLength={300} placeholder="Why it is no longer used" style={{ ...field, maxWidth: 320 }} />
            <button type="submit" className="btn-link">Withdraw this paper</button>
          </form>
        </details>
      )}
    </main>
  );
}

export default function QualityDocumentPage(props: Props) {
  return (
    <Suspense fallback={<p>Loading…</p>}>
      <Content {...props} />
    </Suspense>
  );
}
