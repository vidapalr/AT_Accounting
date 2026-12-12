import { Suspense } from "react";
import Link from "next/link";

import { requireGroupOwner } from "@/lib/auth";
import { todayInIndia } from "@/lib/format";
import { cell, box, field, muted } from "@/lib/ui/styles";
import { Badge, Notice, PageHeader, Section, StatTile } from "@/components/ui";
import PrintButton from "@/components/PrintButton";
import { checklist, summary, type PaperRow, type PaperState } from "@/lib/loan-papers";
import { loadDocumentChoices, loadPaperLines } from "@/lib/loan-paper-data";
import { addPaperLineAction, removePaperLineAction } from "@/lib/loan-paper-actions";

type Props = { searchParams: Promise<{ saved?: string; error?: string }> };

const STATE: Record<PaperState, { label: string; tone: "ok" | "wait" | "bad" | "info" | "plain" }> = {
  READY: { label: "Ready", tone: "ok" },
  MADE_HERE: { label: "Made in the app", tone: "ok" },
  EXPIRING: { label: "Ready, ends soon", tone: "wait" },
  PART: { label: "Some missing", tone: "wait" },
  MISSING: { label: "Missing", tone: "bad" },
  EXPIRED: { label: "Expired", tone: "bad" },
  NOT_NEEDED: { label: "Not needed", tone: "plain" },
};

function AddForm({ row, docs }: { row: PaperRow; docs: { id: number; name: string; uploaded: string }[] }) {
  const custom = row.key.startsWith("CUSTOM:");
  return (
    <details className="no-print" style={{ marginTop: 6 }}>
      <summary style={{ cursor: "pointer", color: "#1d4ed8" }}>{row.have > 0 ? "Add another" : "Add the paper"}</summary>
      <form action={addPaperLineAction} style={{ display: "grid", gap: 8, marginTop: 8, maxWidth: 520 }}>
        <input type="hidden" name="paper_key" value={custom ? "CUSTOM" : row.key} />
        {custom && <input type="hidden" name="custom_name" value={row.name} />}
        <select name="document_id" defaultValue="" style={field} aria-label={`Document for ${row.name}`}>
          <option value="">Choose the uploaded document</option>
          {docs.map((d) => <option key={d.id} value={d.id}>{d.name} ({d.uploaded})</option>)}
        </select>
        <input name="period_label" maxLength={60} placeholder={row.need > 1 ? "Which year, e.g. FY 2025-26" : "Covers, e.g. Main Road shop or Apr to Nov 2026"} style={field} />
        {(row.expires || custom) && <label style={muted}>Ends on <input type="date" name="expires_on" style={{ ...field, width: "auto" }} /></label>}
        <input name="note" maxLength={300} placeholder="Note (optional)" style={field} />
        <label style={{ display: "flex", gap: 6, alignItems: "center" }}><input type="checkbox" name="not_needed" value="1" /> The bank does not need this from us</label>
        <button type="submit" className="btn-link btn-link-primary">Save</button>
      </form>
    </details>
  );
}

/**
 * Documents > Papers for the bank (tracker 1.46): the papers a bank asks for a loan or overdraft, what is ready,
 * missing or ending soon. Files are uploaded once on Business documents and linked here; papers the app makes
 * (project report, stock statement, monthly pack) open where they are made.
 */
async function Content({ searchParams }: Props) {
  const user = await requireGroupOwner();
  const q = await searchParams;
  const businessId = user.legal_business_id;
  const today = todayInIndia();
  const [{ ready, lines }, docs] = await Promise.all([loadPaperLines(businessId), loadDocumentChoices(businessId)]);
  const rows = checklist(lines, today);
  const s = summary(rows);
  const groups = [...new Set(rows.map((r) => r.group))];

  return (
    <main style={{ maxWidth: 1100 }}>
      <PageHeader
        title="Papers for the bank"
        intro="What the bank asks for a loan or an overdraft. Upload each file once on Business documents, then add it here with the year it covers and the day it ends. The page shows what is ready, missing or ending soon."
        actions={<PrintButton label="Print the list" />}
      />
      {q.saved && <Notice tone="ok">{q.saved}</Notice>}
      {q.error && <Notice tone="error">Not done: {q.error}</Notice>}
      {!ready && <Notice tone="warn">Run database file 132_loan_papers.sql in phpMyAdmin first.</Notice>}

      <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", margin: "12px 0" }}>
        <StatTile label="Ready" value={`${s.ready} of ${s.total}`} />
        <StatTile label="Missing" value={String(s.missing)} />
        <StatTile label="Ending within 30 days" value={String(s.expiring)} />
        <StatTile label="Expired" value={String(s.expired)} />
      </div>
      <p className="no-print"><Link href="/documents">Upload a file on Business documents</Link></p>

      {groups.map((g) => (
        <Section key={g} title={g}>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 720 }} data-no-filters>
              <thead><tr><th style={cell}>Paper</th><th style={cell}>State</th><th style={cell}>Files</th></tr></thead>
              <tbody>
                {rows.filter((r) => r.group === g).map((r) => (
                  <tr key={r.key} id={`p-${r.key.startsWith("CUSTOM:") ? "CUSTOM" : r.key}`}>
                    <td style={{ ...cell, width: "34%" }}>
                      <strong>{r.name}</strong>
                      {(r.hint || r.need > 1) && <div style={muted}>{r.hint}{r.need > 1 ? ` (${r.have} of ${r.need})` : ""}</div>}
                    </td>
                    <td style={cell}><Badge tone={STATE[r.state].tone}>{STATE[r.state].label}</Badge></td>
                    <td style={cell}>
                      {r.madeHere && <div><Link href={r.madeHere.href}>Open {r.madeHere.label}</Link></div>}
                      {r.lines.map((l) => (
                        <div key={l.id} style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", padding: "2px 0" }}>
                          {l.documentId ? <a href={`/api/documents/${l.documentId}/preview`} target="_blank" rel="noreferrer">{l.documentName}</a> : <span style={muted}>{l.documentName ?? "No file"}</span>}
                          {l.periodLabel && <span style={muted}>{l.periodLabel}</span>}
                          {l.expiresOn && (
                            <span style={{ color: l.daysLeft !== null && l.daysLeft < 0 ? "#b91c1c" : l.daysLeft !== null && l.daysLeft <= 30 ? "#92400e" : "#64748b" }}>
                              {l.daysLeft !== null && l.daysLeft < 0 ? `ended ${l.expiresOn}` : `ends ${l.expiresOn}${l.daysLeft !== null && l.daysLeft <= 30 ? ` (${l.daysLeft} days)` : ""}`}
                            </span>
                          )}
                          <form action={removePaperLineAction} className="no-print">
                            <input type="hidden" name="line_id" value={l.id} />
                            <button type="submit" className="btn-link" style={{ padding: "2px 8px" }} aria-label={`Take ${l.documentName ?? "line"} off`}>Take off</button>
                          </form>
                        </div>
                      ))}
                      {r.state === "NOT_NEEDED" && <span style={muted}>Marked not needed</span>}
                      {ready && r.state !== "NOT_NEEDED" && <AddForm row={r} docs={docs} />}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      ))}

      {ready && (
        <div style={{ ...box, marginTop: 16 }} className="no-print">
          <strong>The bank asked for another paper?</strong>
          <form action={addPaperLineAction} style={{ display: "grid", gap: 8, marginTop: 8, maxWidth: 520 }}>
            <input type="hidden" name="paper_key" value="CUSTOM" />
            <input name="custom_name" required minLength={3} maxLength={150} placeholder="Name of the paper, e.g. Sanction letter of the old loan" style={field} />
            <select name="document_id" defaultValue="" style={field} aria-label="Document">
              <option value="">Choose the uploaded document</option>
              {docs.map((d) => <option key={d.id} value={d.id}>{d.name} ({d.uploaded})</option>)}
            </select>
            <input name="period_label" maxLength={60} placeholder="Covers (optional)" style={field} />
            <label style={muted}>Ends on (optional) <input type="date" name="expires_on" style={{ ...field, width: "auto" }} /></label>
            <button type="submit" className="btn-link btn-link-primary">Add</button>
          </form>
        </div>
      )}
    </main>
  );
}

export default function BankPapersPage(props: Props) {
  return (
    <Suspense fallback={<p>Loading…</p>}>
      <Content {...props} />
    </Suspense>
  );
}
