import { Suspense } from "react";
import Link from "next/link";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { todayInIndia } from "@/lib/format";
import { cell, box, field, muted, bigButton } from "@/lib/ui/styles";
import { Badge, EmptyState, Field, Notice, PageHeader, Section, StatTile, Tabs } from "@/components/ui";
import { canDraftDocs, DOC_KINDS, DOC_STATE, docState, type DocKind, type DocState } from "@/lib/quality-docs";
import { createDocAction } from "@/lib/quality-doc-actions";
import { loadDocumentChoices } from "@/lib/loan-paper-data";

type Row = RowDataPacket & Record<string, string | number | null>;
type Props = { searchParams: Promise<{ tab?: string; saved?: string; error?: string }> };


/**
 * Quality > Procedures and forms (ISO 9001 clause 7.5): the controlled papers with their current approved version
 * and review date. Staff read the current version; owner, accountant and managers write drafts; the owner approves.
 */
async function Content({ searchParams }: Props) {
  const user = await requireAccess("quality");
  const q = await searchParams;
  const businessId = user.legal_business_id;
  const today = todayInIndia();
  const tab = q.tab === "withdrawn" ? "withdrawn" : "active";
  let ready = true;
  let rows: Row[] = [];
  try {
    [rows] = await db.execute<Row[]>(
      `SELECT d.id, d.doc_code, d.title, d.kind, d.status, u.full_name AS keeper,
              c.version_no AS current_no, DATE_FORMAT(c.decided_at, '%Y-%m-%d') AS approved_on, DATE_FORMAT(c.review_due, '%Y-%m-%d') AS review_due,
              (SELECT COUNT(*) FROM acct_quality_doc_versions x WHERE x.doc_id = d.id AND x.status = 'DRAFT') AS drafts
         FROM acct_quality_docs d
         LEFT JOIN acct_quality_doc_versions c ON c.doc_id = d.id AND c.status = 'CURRENT'
         LEFT JOIN acct_app_users u ON u.id = d.keeper_user_id
        WHERE d.legal_business_id = ? ORDER BY d.kind, d.doc_code`,
      [businessId]
    );
  } catch (e) {
    if ((e as { code?: string }).code !== "ER_NO_SUCH_TABLE") throw e;
    ready = false;
  }
  type Doc = Record<string, string | number | null> & { state: DocState };
  const withState: Doc[] = rows.map((r) => ({
    ...(r as Record<string, string | number | null>),
    state: docState({ status: r.status === "WITHDRAWN" ? "WITHDRAWN" : "ACTIVE", hasCurrent: r.current_no !== null, hasDraft: Number(r.drafts) > 0, reviewDue: r.review_due === null ? null : String(r.review_due) }, today),
  }));
  const canSeeDrafts = canDraftDocs(user.role) || user.role === "AUDITOR";
  const visible = withState.filter((r) => (tab === "withdrawn" ? r.state === "WITHDRAWN" : r.state !== "WITHDRAWN"))
    // Staff see only papers that have an approved version.
    .filter((r) => canSeeDrafts || r.current_no !== null);
  const active = withState.filter((r) => r.state !== "WITHDRAWN");
  const canWrite = canDraftDocs(user.role) && canAccess(user, "quality", "EDIT") && ready;
  const [people] = canWrite
    ? await db.execute<Row[]>(
        `SELECT DISTINCT u.id, u.full_name FROM acct_user_access a JOIN acct_app_users u ON u.id = a.user_id
          WHERE a.legal_business_id = ? AND a.role <> 'INVESTOR' AND u.status = 'ACTIVE' ORDER BY u.full_name`, [businessId])
    : [[] as Row[]];
  const docs = canWrite ? await loadDocumentChoices(businessId) : [];

  return (
    <main style={{ maxWidth: 1100 }}>
      <PageHeader
        title="Procedures and forms"
        intro="The papers everyone works by: procedures, forms, work instructions, policies and price lists. Each has one approved version in use; old versions are kept. Staff always see the version in use."
      />
      {q.saved && <Notice tone="ok">{q.saved}</Notice>}
      {q.error && <Notice tone="error">Not done: {q.error}</Notice>}
      {!ready && <Notice tone="warn">Run database file 134_quality_documents.sql in phpMyAdmin first.</Notice>}

      {canSeeDrafts && (
        <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", margin: "12px 0" }}>
          <StatTile label="In use" value={String(active.filter((r) => r.current_no !== null).length)} />
          <StatTile label="Waiting for approval" value={String(active.filter((r) => Number(r.drafts) > 0).length)} />
          <StatTile label="Review overdue" value={String(active.filter((r) => r.state === "REVIEW_LATE").length)} />
        </div>
      )}

      {canWrite && (
        <details open={rows.length === 0} style={{ ...box, marginBottom: 16 }}>
          <summary style={{ cursor: "pointer", fontWeight: 700, fontSize: 17 }}>+ New procedure or form</summary>
          <form action={createDocAction} style={{ display: "grid", gap: 12, marginTop: 12, maxWidth: 680 }}>
            <Field label="Name"><input name="title" required minLength={3} maxLength={150} placeholder="e.g. Opening and closing the shop" style={field} /></Field>
            <Field label="Kind">
              <select name="kind" defaultValue="PROCEDURE" style={field}>
                {(Object.keys(DOC_KINDS) as DocKind[]).map((k) => <option key={k} value={k}>{DOC_KINDS[k]}</option>)}
              </select>
            </Field>
            <Field label="The text (or choose a file below)">
              <textarea name="body" rows={8} maxLength={100000} placeholder={"1. Open the shutter at 10:00.\n2. Count the opening cash...\n"} style={field} />
            </Field>
            <Field label="Or an uploaded file (Business documents)">
              <select name="document_id" defaultValue="" style={field}>
                <option value="">No file</option>
                {docs.map((d) => <option key={d.id} value={d.id}>{d.name} ({d.uploaded})</option>)}
              </select>
            </Field>
            <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}>
              <Field label="Who keeps it up to date">
                <select name="keeper_user_id" defaultValue={String(user.id)} style={field}>
                  {people.map((p) => <option key={String(p.id)} value={String(p.id)}>{String(p.full_name)}</option>)}
                </select>
              </Field>
              <Field label="Review every (months)"><input name="review_months" type="number" min={1} max={60} defaultValue={12} style={field} /></Field>
            </div>
            <button type="submit" className="btn-link btn-link-primary" style={bigButton}>Save as draft</button>
          </form>
        </details>
      )}

      <Tabs base="/quality/documents?x=1" current={tab} tabs={[{ key: "active", label: "In the list", count: active.length }, { key: "withdrawn", label: "Withdrawn" }]} />
      <Section>
        {visible.length === 0 ? (
          <EmptyState>{tab === "active" ? "No procedures or forms yet." : "Nothing withdrawn."}</EmptyState>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 760 }}>
              <thead><tr><th style={cell}>Code</th><th style={cell}>Name</th><th style={cell}>Kind</th><th style={cell}>{tab === "withdrawn" ? "Last version" : "Version in use"}</th><th style={cell}>Review by</th><th style={cell}>Kept by</th><th style={cell}>State</th></tr></thead>
              <tbody>
                {visible.map((r) => (
                  <tr key={String(r.id)}>
                    <td style={cell}><Link href={`/quality/documents/${r.id}`}>{String(r.doc_code)}</Link></td>
                    <td style={cell}><Link href={`/quality/documents/${r.id}`}>{String(r.title)}</Link></td>
                    <td style={cell}>{DOC_KINDS[String(r.kind) as DocKind]}</td>
                    <td style={cell}>{r.current_no === null ? "—" : `v${r.current_no}`}{r.approved_on ? <div style={muted}>approved {String(r.approved_on)}</div> : null}</td>
                    <td style={{ ...cell, color: r.state === "REVIEW_LATE" ? "#b91c1c" : undefined }}>{String(r.review_due ?? "—")}</td>
                    <td style={cell}>{String(r.keeper ?? "—")}</td>
                    <td style={cell}>
                      <Badge tone={DOC_STATE[r.state].tone}>{DOC_STATE[r.state].label}</Badge>
                      {canSeeDrafts && Number(r.drafts) > 0 && r.state !== "DRAFT_ONLY" && <div style={muted}>new draft waiting</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </main>
  );
}

export default function QualityDocumentsPage(props: Props) {
  return (
    <Suspense fallback={<p>Loading…</p>}>
      <Content {...props} />
    </Suspense>
  );
}
