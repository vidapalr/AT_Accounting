import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { canAccess, canHandleQuality } from "@/lib/access";
import { canUseBranch, canUseDivision, scopeOf } from "@/lib/scope";
import { todayInIndia } from "@/lib/format";
import { box, field, muted, bigButton } from "@/lib/ui/styles";
import { Badge, Field, Notice, PageHeader, Section } from "@/components/ui";
import { isOverdue, KINDS, missingForPlan, STATUS, type Kind, type Status, issueStamp } from "@/lib/quality";
import { cancelIssueAction, checkIssueAction, markActionDoneAction, saveStepsAction } from "@/lib/quality-actions";

type Row = RowDataPacket & Record<string, string | number | null>;
type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ saved?: string; error?: string }> };

const step: React.CSSProperties = { ...box, marginBottom: 12 };
const h: React.CSSProperties = { margin: "0 0 8px", fontSize: 16 };

/** One complaint or problem, worked through in five steps (ISO 9001 clause 10.2). */
async function Content({ params, searchParams }: Props) {
  const user = await requireAccess("quality");
  const { id } = await params;
  const q = await searchParams;
  if (!/^[1-9]\d{0,17}$/.test(id)) notFound();
  const businessId = user.legal_business_id;
  const today = todayInIndia();
  const [rows] = await db.execute<Row[]>(
    `SELECT i.*, DATE_FORMAT(i.raised_on, '%Y-%m-%d') AS raised, DATE_FORMAT(i.action_due, '%Y-%m-%d') AS due,
            DATE_FORMAT(i.action_done_on, '%Y-%m-%d') AS done_on, DATE_FORMAT(i.closed_on, '%Y-%m-%d') AS closed,
            b.branch_name, d.name AS division_name, c.full_name AS customer_name, c.phone AS customer_phone, s.supplier_name,
            u.full_name AS owner_name, r.full_name AS raised_by
       FROM acct_quality_issues i
       LEFT JOIN acct_branches b ON b.id = i.branch_id AND b.legal_business_id = i.legal_business_id
       LEFT JOIN acct_divisions d ON d.id = i.division_id AND d.legal_business_id = i.legal_business_id
       LEFT JOIN acct_customers c ON c.id = i.customer_id AND c.legal_business_id = i.legal_business_id
       LEFT JOIN acct_suppliers s ON s.id = i.supplier_id AND s.legal_business_id = i.legal_business_id
       LEFT JOIN acct_app_users u ON u.id = i.action_owner_id
       LEFT JOIN acct_app_users r ON r.id = i.created_by
      WHERE i.legal_business_id = ? AND i.id = ?`,
    [businessId, id]
  );
  const r = rows[0];
  if (!r) notFound();
  const inPlace = r.branch_id !== null
    ? canUseBranch(user, r.division_id === null ? null : Number(r.division_id), Number(r.branch_id))
    : scopeOf(user).all || canUseDivision(user, r.division_id === null ? null : Number(r.division_id));
  if (!inPlace) notFound();

  const status = String(r.status) as Status;
  const done = status === "CLOSED" || status === "CANCELLED";
  const canWork = canHandleQuality(user.role) && canAccess(user, "quality", "EDIT") && !done;
  const [people] = await db.execute<Row[]>(
    `SELECT DISTINCT u.id, u.full_name FROM acct_user_access a JOIN acct_app_users u ON u.id = a.user_id
      WHERE a.legal_business_id = ? AND a.role <> 'INVESTOR' AND u.status = 'ACTIVE' ORDER BY u.full_name`,
    [businessId]
  );
  const issue = {
    status, whatHappened: String(r.what_happened), fixedNow: r.fixed_now as string | null, whyHappened: r.why_happened as string | null,
    actionPlan: r.action_plan as string | null, actionOwnerId: r.action_owner_id === null ? null : Number(r.action_owner_id),
    actionDue: r.due as string | null, actionDoneOn: r.done_on as string | null, checkResult: r.check_result as string | null,
  };
  const missing = missingForPlan(issue);
  const late = isOverdue({ status, actionDue: r.due as string | null }, today);
  // Author: Ravi Shanker Vidapalapati. Change (14 Dec 2026, tracker 1.55, review 12): every form also sends the
  // stamp of what was on screen, so a save after someone else's change is refused instead of overwriting it.
  const hidden = <><input type="hidden" name="issue_id" value={id} /><input type="hidden" name="seen" value={issueStamp(issue)} /></>;

  return (
    <main style={{ maxWidth: 820 }}>
      <PageHeader title={`${r.issue_no}: ${KINDS[String(r.kind) as Kind]}`} intro={`Recorded ${r.raised}${r.raised_by ? ` by ${r.raised_by}` : ""} · ${r.branch_name ?? r.division_name ?? "Whole group"}`} />
      <p><Link href="/quality">Back to the list</Link> · <Badge tone={status === "CLOSED" ? "ok" : status === "OPEN" ? "bad" : status === "CANCELLED" ? "plain" : "wait"}>{STATUS[status]}</Badge></p>
      {q.saved && <Notice tone="ok">{q.saved}</Notice>}
      {q.error && <Notice tone="error">Not done: {q.error}</Notice>}
      {late && <Notice tone="warn">The action was due on {String(r.due)} and is not done yet.</Notice>}
      {status === "CANCELLED" && <Notice tone="info">Cancelled: {String(r.cancel_reason ?? "")}</Notice>}

      <div style={step}>
        <h3 style={h}>1. What happened</h3>
        <p style={{ whiteSpace: "pre-wrap", margin: 0 }}>{String(r.what_happened)}</p>
        {(r.customer_name || r.supplier_name || r.reference) && (
          <p style={muted}>{[r.customer_name ? `Customer: ${r.customer_name} ${r.customer_phone ?? ""}` : null, r.supplier_name ? `Supplier: ${r.supplier_name}` : null, r.reference ? `Ref: ${r.reference}` : null].filter(Boolean).join(" · ")}</p>
        )}
      </div>

      {canWork ? (
        <form action={saveStepsAction}>
          {hidden}
          <div style={step}>
            <h3 style={h}>2. What we fixed right away</h3>
            <textarea name="fixed_now" rows={2} maxLength={2000} defaultValue={String(r.fixed_now ?? "")} placeholder="e.g. Gave a new saree; refunded ₹1,200" style={field} />
          </div>
          <div style={step}>
            <h3 style={h}>3. Why it happened</h3>
            <textarea name="why_happened" rows={3} maxLength={2000} defaultValue={String(r.why_happened ?? "")} placeholder="The real reason, not who is to blame. Ask why until you reach something you can change." style={field} />
          </div>
          <div style={step}>
            <h3 style={h}>4. What changes so it does not happen again</h3>
            <textarea name="action_plan" rows={3} maxLength={2000} defaultValue={String(r.action_plan ?? "")} placeholder="e.g. Test one piece of every new lot before it goes on the shelf" style={field} />
            <div style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", marginTop: 10 }}>
              <Field label="Who does it">
                <select name="action_owner_id" defaultValue={r.action_owner_id === null ? "" : String(r.action_owner_id)} style={field}>
                  <option value="">Choose</option>
                  {people.map((p) => <option key={String(p.id)} value={String(p.id)}>{String(p.full_name)}</option>)}
                </select>
              </Field>
              <Field label="By when"><input type="date" name="action_due" defaultValue={String(r.due ?? "")} style={field} /></Field>
            </div>
          </div>
          <button type="submit" className="btn-link btn-link-primary" style={bigButton}>Save steps 2 to 4</button>
          {status === "OPEN" && missing.length > 0 && <p style={muted}>Still needed to plan the action: {missing.join(", ")}.</p>}
        </form>
      ) : (
        <>
          <div style={step}><h3 style={h}>2. What we fixed right away</h3><p style={{ margin: 0, whiteSpace: "pre-wrap" }}>{String(r.fixed_now ?? "—")}</p></div>
          <div style={step}><h3 style={h}>3. Why it happened</h3><p style={{ margin: 0, whiteSpace: "pre-wrap" }}>{String(r.why_happened ?? "—")}</p></div>
          <div style={step}>
            <h3 style={h}>4. What changes so it does not happen again</h3>
            <p style={{ margin: 0, whiteSpace: "pre-wrap" }}>{String(r.action_plan ?? "—")}</p>
            <p style={muted}>{r.owner_name ? `${r.owner_name}` : "No one yet"}{r.due ? `, by ${r.due}` : ""}{r.done_on ? ` · done ${r.done_on}` : ""}</p>
          </div>
        </>
      )}

      {canWork && status === "ACTION_PLANNED" && (
        <form action={markActionDoneAction} style={{ ...step, marginTop: 12, display: "flex", gap: 10, alignItems: "end", flexWrap: "wrap" }}>
          {hidden}
          <Field label="The action was done on"><input type="date" name="done_on" defaultValue={today} max={today} style={field} /></Field>
          <button type="submit" className="btn-link btn-link-primary" style={bigButton}>Mark the action done</button>
        </form>
      )}

      <Section title="5. Did it work?">
        {status === "CLOSED" ? (
          <p style={{ whiteSpace: "pre-wrap" }}>{String(r.check_result ?? "")} <span style={muted}>(closed {String(r.closed ?? "")})</span></p>
        ) : canWork && status === "CHECKING" ? (
          <form action={checkIssueAction} style={{ display: "grid", gap: 10 }}>
            {hidden}
            <textarea name="check_result" rows={2} required minLength={5} maxLength={2000} placeholder="How you checked, e.g. No colour complaints in the 4 weeks since" style={field} />
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              <button type="submit" name="worked" value="yes" className="btn-link btn-link-primary" style={bigButton}>It worked: close it</button>
              <button type="submit" name="worked" value="no" className="btn-link" style={bigButton}>It did not work: plan a new action</button>
            </div>
          </form>
        ) : (
          <p style={muted}>After the action is done and some time has passed, check here whether the problem came back.</p>
        )}
      </Section>

      {canWork && (user.role === "GROUP_OWNER" || user.role === "ACCOUNTANT") && (
        <details style={{ marginTop: 20 }}>
          <summary style={{ cursor: "pointer", color: "#64748b" }}>Recorded by mistake?</summary>
          <form action={cancelIssueAction} style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
            {hidden}
            <input name="reason" required minLength={3} maxLength={300} placeholder="Why cancel" style={{ ...field, maxWidth: 320 }} />
            <button type="submit" className="btn-link">Cancel this problem</button>
          </form>
        </details>
      )}
      <p style={{ ...muted, marginTop: 16 }}>Every change is kept in the change history.</p>
    </main>
  );
}

export default function QualityIssuePage(props: Props) {
  return (
    <Suspense fallback={<p>Loading…</p>}>
      <Content {...props} />
    </Suspense>
  );
}
