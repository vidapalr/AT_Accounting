import { Suspense } from "react";
import Link from "next/link";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { scopeOf, scopeSql } from "@/lib/scope";
import { todayInIndia } from "@/lib/format";
import { cell, box, field, muted, bigButton } from "@/lib/ui/styles";
import { Badge, EmptyState, Field, Notice, PageHeader, Section, StatTile, Tabs } from "@/components/ui";
import { isOverdue, KINDS, qualitySummary, STATUS, type Kind, type Status } from "@/lib/quality";
import { recordIssueAction } from "@/lib/quality-actions";

type Row = RowDataPacket & Record<string, string | number | null>;
type Props = { searchParams: Promise<{ tab?: string; saved?: string; error?: string }> };

const TONE: Record<Status, "ok" | "wait" | "bad" | "info" | "plain"> = { OPEN: "bad", ACTION_PLANNED: "wait", CHECKING: "info", CLOSED: "ok", CANCELLED: "plain" };

/**
 * Quality > Complaints and problems (ISO 9001 clause 10.2): the register. Anyone with Quality records a problem
 * from a phone; owner, accountant and managers work it through on the problem's own page.
 */
async function Content({ searchParams }: Props) {
  const user = await requireAccess("quality");
  const q = await searchParams;
  const businessId = user.legal_business_id;
  const today = todayInIndia();
  const tab = q.tab === "closed" ? "closed" : q.tab === "all" ? "all" : "open";
  const scope = scopeSql(user, "i.division_id", "i.branch_id");

  let ready = true;
  let rows: Row[] = [];
  try {
    [rows] = await db.execute<Row[]>(
      `SELECT i.id, i.issue_no, i.kind, DATE_FORMAT(i.raised_on, '%Y-%m-%d') AS raised_on, i.what_happened, i.status,
              DATE_FORMAT(i.action_due, '%Y-%m-%d') AS action_due, DATE_FORMAT(i.closed_on, '%Y-%m-%d') AS closed_on,
              b.branch_name, d.name AS division_name, c.full_name AS customer_name, s.supplier_name, u.full_name AS owner_name
         FROM acct_quality_issues i
         LEFT JOIN acct_branches b ON b.id = i.branch_id AND b.legal_business_id = i.legal_business_id
         LEFT JOIN acct_divisions d ON d.id = i.division_id AND d.legal_business_id = i.legal_business_id
         LEFT JOIN acct_customers c ON c.id = i.customer_id AND c.legal_business_id = i.legal_business_id
         LEFT JOIN acct_suppliers s ON s.id = i.supplier_id AND s.legal_business_id = i.legal_business_id
         LEFT JOIN acct_app_users u ON u.id = i.action_owner_id
        WHERE i.legal_business_id = ?${scope.sql}
        ORDER BY FIELD(i.status, 'OPEN', 'ACTION_PLANNED', 'CHECKING', 'CLOSED', 'CANCELLED'), i.action_due IS NULL, i.action_due, i.id DESC`,
      [businessId, ...scope.params]
    );
  } catch (e) {
    if ((e as { code?: string }).code !== "ER_NO_SUCH_TABLE") throw e;
    ready = false;
  }
  const sum = qualitySummary(rows.map((r) => ({ status: String(r.status) as Status, actionDue: r.action_due === null ? null : String(r.action_due), closedOn: r.closed_on === null ? null : String(r.closed_on) })), today);
  const shown = rows.filter((r) =>
    tab === "all" ? true : tab === "closed" ? r.status === "CLOSED" || r.status === "CANCELLED" : r.status !== "CLOSED" && r.status !== "CANCELLED"
  );

  // Places for the form: whole group (owner-wide logins), divisions and shops in the login's scope.
  const placeScope = scopeSql(user, "b.division_id", "b.id");
  const [branches] = await db.execute<Row[]>(
    `SELECT b.id, b.branch_name, b.division_id FROM acct_branches b WHERE b.legal_business_id = ? AND b.status = 'ACTIVE'${placeScope.sql} ORDER BY b.branch_name`,
    [businessId, ...placeScope.params]
  );
  const [divisions] = scopeOf(user).all ? await db.execute<Row[]>(`SELECT id, name FROM acct_divisions WHERE legal_business_id = ? ORDER BY name`, [businessId]) : [[] as Row[]];
  const [suppliers] = await db.execute<Row[]>(`SELECT id, supplier_name FROM acct_suppliers WHERE legal_business_id = ? AND status = 'ACTIVE' ORDER BY supplier_name`, [businessId]);
  const canRecord = canAccess(user, "quality", "EDIT") && ready;

  return (
    <main style={{ maxWidth: 1100 }}>
      <PageHeader
        title="Complaints and problems"
        intro="Customer complaints, supplier problems and our own mistakes, in one list. Write what happened; then fix it, find why it happened and change something so it does not happen again."
      />
      {q.saved && <Notice tone="ok">{q.saved}</Notice>}
      {q.error && <Notice tone="error">Not done: {q.error}</Notice>}
      {!ready && <Notice tone="warn">Run database file 133_quality_issues.sql in phpMyAdmin first.</Notice>}

      <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", margin: "12px 0" }}>
        <StatTile label="Open" value={String(sum.open)} />
        <StatTile label="Overdue" value={String(sum.overdue)} />
        <StatTile label="Checking" value={String(sum.checking)} />
        <StatTile label="Closed this year" value={String(sum.closedThisYear)} />
      </div>

      {canRecord && (
        <details open={rows.length === 0} style={{ ...box, marginBottom: 16 }}>
          <summary style={{ cursor: "pointer", fontWeight: 700, fontSize: 17 }}>+ Record a complaint or problem</summary>
          <form action={recordIssueAction} style={{ display: "grid", gap: 12, marginTop: 12, maxWidth: 560 }}>
            <Field label="What kind">
              <select name="kind" required defaultValue="CUSTOMER_COMPLAINT" style={field}>
                {(Object.keys(KINDS) as Kind[]).map((k) => <option key={k} value={k}>{KINDS[k]}</option>)}
              </select>
            </Field>
            <Field label="What happened">
              <textarea name="what_happened" required minLength={5} rows={3} maxLength={2000} placeholder="e.g. Customer says the saree colour ran after the first wash" style={field} />
            </Field>
            <Field label="Where">
              <select name="place" defaultValue={branches.length === 1 ? `B:${branches[0].id}` : ""} style={field}>
                {scopeOf(user).all && <option value="">Whole group</option>}
                {divisions.map((d) => <option key={`D${d.id}`} value={`D:${d.id}`}>{String(d.name)} (division)</option>)}
                {branches.map((b) => <option key={`B${b.id}`} value={`B:${b.id}`}>{String(b.branch_name)}</option>)}
              </select>
            </Field>
            <Field label="Customer's phone (optional)"><input name="customer_phone" inputMode="tel" maxLength={15} style={field} /></Field>
            <Field label="Supplier (optional)">
              <select name="supplier_id" defaultValue="" style={field}>
                <option value="">None</option>
                {suppliers.map((s) => <option key={String(s.id)} value={String(s.id)}>{String(s.supplier_name)}</option>)}
              </select>
            </Field>
            <Field label="Bill number or anything to find it by (optional)"><input name="reference" maxLength={80} style={field} /></Field>
            <Field label="What did you do right away? (optional)"><textarea name="fixed_now" rows={2} maxLength={2000} placeholder="e.g. Gave a new saree / refunded" style={field} /></Field>
            <button type="submit" className="btn-link btn-link-primary" style={bigButton}>Save</button>
          </form>
        </details>
      )}

      <Tabs base="/quality?x=1" current={tab} tabs={[
        { key: "open", label: "Open", count: sum.open + sum.checking },
        { key: "closed", label: "Closed" },
        { key: "all", label: "All" },
      ]} />
      <Section>
        {shown.length === 0 ? (
          <EmptyState>{tab === "open" ? "Nothing open. Good." : "Nothing here yet."}</EmptyState>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 820 }}>
              <thead><tr><th style={cell}>No.</th><th style={cell}>Day</th><th style={cell}>Kind</th><th style={cell}>What happened</th><th style={cell}>Where</th><th style={cell}>Who acts, by when</th><th style={cell}>State</th></tr></thead>
              <tbody>
                {shown.map((r) => {
                  const late = isOverdue({ status: String(r.status) as Status, actionDue: r.action_due === null ? null : String(r.action_due) }, today);
                  return (
                    <tr key={String(r.id)}>
                      <td style={cell}><Link href={`/quality/${r.id}`}>{String(r.issue_no)}</Link></td>
                      <td style={cell}>{String(r.raised_on)}</td>
                      <td style={cell}>{KINDS[String(r.kind) as Kind]}</td>
                      <td style={cell}>
                        {String(r.what_happened).slice(0, 90)}{String(r.what_happened).length > 90 ? "…" : ""}
                        {(r.customer_name || r.supplier_name) && <div style={muted}>{String(r.customer_name ?? r.supplier_name)}</div>}
                      </td>
                      <td style={cell}>{String(r.branch_name ?? r.division_name ?? "Group")}</td>
                      <td style={{ ...cell, color: late ? "#b91c1c" : undefined }}>
                        {r.owner_name ? String(r.owner_name) : "—"}{r.action_due ? `, ${r.action_due}` : ""}{late ? " (late)" : ""}
                      </td>
                      <td style={cell}><Badge tone={TONE[String(r.status) as Status]}>{STATUS[String(r.status) as Status]}</Badge></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </main>
  );
}

export default function QualityPage(props: Props) {
  return (
    <Suspense fallback={<p>Loading…</p>}>
      <Content {...props} />
    </Suspense>
  );
}
