import { Suspense } from "react";
import Link from "next/link";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { getBrand } from "@/lib/brand";
import { todayInIndia } from "@/lib/format";
import { normalizePhone, whatsappLink } from "@/lib/whatsapp/core";
import { chartOrder, managerOfSeat, STAFFING_WORDS, type Seat, type Staffing } from "@/lib/reporting-core";
import { approveRevisionAction, closeSeatAction, importRegisterAction, saveSeatAction } from "@/lib/reporting-actions";
import { Badge, EmptyState, Field, Notice, PageHeader, Section, StatTile } from "@/components/ui";
import ConfirmButton from "@/components/ConfirmButton";
import { bigButton, cell, fieldFull, formGrid } from "@/lib/ui/styles";

type Props = { searchParams: Promise<{ saved?: string; error?: string; edit?: string; add?: string; view?: string }> };
type Row = RowDataPacket & Record<string, string | number | null>;
type SeatRow = Seat & {
  unit: string; holderName: string | null; actingName: string | null; holderPhone: string | null; functionalTo: number | null;
  functionalNote: string | null; responsibility: string | null; actingBy: string | null; actingOn: string | null; unitValue: string;
};

const TONE: Record<Staffing, "ok" | "wait" | "info" | "plain"> = { CONFIRMED: "ok", VACANT: "wait", PLANNED: "info", TO_CONFIRM: "plain" };

/**
 * Staff > Reporting structure (owner, 8 Dec 2026; ISO 9001:2015 clause 5.3): the register of seats, the chart, the
 * changes waiting for approval, the approved revisions, and a WhatsApp message per person telling them their role.
 */
async function Content({ searchParams }: Props) {
  const user = await requireAccess("salary");
  const businessId = user.legal_business_id;
  const q = await searchParams;
  const canEdit = canAccess(user, "salary", "EDIT");
  const brand = await getBrand(businessId);
  const today = todayInIndia();

  let rows: Row[] = [];
  try {
    [rows] = await db.execute<Row[]>(
      `SELECT p.*, DATE_FORMAT(p.acting_approved_on, '%Y-%m-%d') AS acting_on,
              h.full_name AS holder_name, h.phone AS holder_phone, h.status AS holder_status, a.full_name AS acting_name, a.status AS acting_status
         FROM acct_positions p
         LEFT JOIN acct_employees h ON h.id = p.holder_employee_id AND h.legal_business_id = p.legal_business_id
         LEFT JOIN acct_employees a ON a.id = p.acting_employee_id AND a.legal_business_id = p.legal_business_id
        WHERE p.legal_business_id = ? AND p.status = 'ACTIVE'`,
      [businessId]
    );
  } catch (e) {
    if ((e as { code?: string }).code !== "ER_NO_SUCH_TABLE") throw e;
    return (
      <main style={{ maxWidth: 1100 }}>
        <PageHeader title="Reporting structure" />
        <Notice tone="warn">Run database file <strong>126_reporting_structure.sql</strong> in phpMyAdmin to keep the reporting structure.</Notice>
      </main>
    );
  }
  const seats: SeatRow[] = rows.map((r) => {
    const left = r.holder_status === "LEFT";
    return {
      id: Number(r.id), code: String(r.position_code), title: String(r.title),
      reportsTo: r.reports_to_position_id === null ? null : Number(r.reports_to_position_id),
      holder: r.holder_employee_id === null || left ? null : Number(r.holder_employee_id),
      acting: r.acting_employee_id === null || r.acting_status === "LEFT" ? null : Number(r.acting_employee_id),
      staffing: String(r.staffing) as Staffing, order: Number(r.sort_order) || Number(r.id),
      unit: String(r.unit_name), holderName: left ? null : (r.holder_name as string | null), holderPhone: r.holder_phone as string | null,
      actingName: r.acting_status === "LEFT" ? null : (r.acting_name as string | null),
      functionalTo: r.functional_to_position_id === null ? null : Number(r.functional_to_position_id),
      functionalNote: r.functional_note as string | null, responsibility: r.responsibility as string | null,
      actingBy: r.acting_approved_by as string | null, actingOn: r.acting_on as string | null,
      unitValue: r.unit_kind === "GROUP" ? "GROUP" : r.unit_kind === "BRANCH" && r.branch_id ? `B:${r.branch_id}` : r.unit_kind === "DIVISION" && r.division_id ? `D:${r.division_id}` : "OTHER",
    };
  });
  const leftHolders = rows.filter((r) => r.holder_status === "LEFT").map((r) => `${r.position_code} (${r.holder_name})`);
  const byId = new Map(seats.map((s) => [s.id, s]));
  const chart = chartOrder(seats);
  const editing = q.edit ? byId.get(Number(q.edit)) : undefined;
  const showForm = canEdit && (editing || q.add === "1");

  const [staff] = await db.execute<Row[]>(
    `SELECT id, full_name, job_title FROM acct_employees WHERE legal_business_id = ? AND status <> 'LEFT' ORDER BY full_name`, [businessId]);
  const [divisions] = await db.execute<Row[]>(`SELECT id, name FROM acct_divisions WHERE legal_business_id = ? AND status = 'ACTIVE' ORDER BY name`, [businessId]);
  const [branches] = await db.execute<Row[]>(
    `SELECT b.id, b.branch_name, d.name AS division FROM acct_branches b JOIN acct_divisions d ON d.id = b.division_id
      WHERE b.legal_business_id = ? AND b.status = 'ACTIVE' ORDER BY d.name, b.branch_name`, [businessId]).catch(() => [[] as Row[]]);
  const [open] = await db.execute<Row[]>(
    `SELECT c.what, DATE_FORMAT(c.changed_at + INTERVAL 330 MINUTE, '%d %b %Y %H:%i') AS at, u.full_name AS who
       FROM acct_position_changes c LEFT JOIN acct_app_users u ON u.id = c.changed_by
      WHERE c.legal_business_id = ? AND c.revision_id IS NULL ORDER BY c.id DESC LIMIT 200`, [businessId]);
  const [revisions] = await db.execute<Row[]>(
    `SELECT r.id, r.revision_no, r.summary, r.approved_by_name, DATE_FORMAT(r.approved_on, '%d %b %Y') AS approved_on,
            DATE_FORMAT(r.effective_from, '%d %b %Y') AS effective_from,
            (SELECT COUNT(*) FROM acct_position_changes c WHERE c.revision_id = r.id) AS changes
       FROM acct_position_revisions r WHERE r.legal_business_id = ? ORDER BY r.revision_no DESC LIMIT 50`, [businessId]);
  const last = revisions[0];

  // Descendants of the seat being edited cannot be its manager (that would make a loop).
  const below = new Set<number>();
  if (editing) {
    const kids = (id: number) => seats.filter((s) => s.reportsTo === id).forEach((s) => { if (!below.has(s.id)) { below.add(s.id); kids(s.id); } });
    kids(editing.id);
  }
  const seatName = (s: SeatRow | undefined) => (s ? `${s.code} ${s.title}` : "—");
  // "CFO • operating budgets" with seat G03 CFO reads "G03 CFO for operating budgets"; without a seat the note as typed.
  const functionalWords = (f: SeatRow | undefined, note: string | null) => {
    const [who, what] = (note ?? "").split("•").map((x) => x.trim());
    if (f) return `${seatName(f)}${what ? ` for ${what}` : who && who.toLowerCase() !== f.title.toLowerCase() ? ` for ${who}` : ""}`;
    return what ? `${who} for ${what}` : who;
  };
  const personOf = (s: SeatRow | undefined) => (s ? s.holderName ?? (s.actingName ? `${s.actingName} (acting)` : null) : null);
  const filled = seats.filter((s) => s.holder !== null).length;
  const empty = seats.filter((s) => s.holder === null).length;
  const covered = seats.filter((s) => s.holder === null && s.acting !== null).length;

  const roleMessage = (s: SeatRow) => {
    const up = s.reportsTo !== null ? byId.get(s.reportsTo) : undefined;
    const mgrId = managerOfSeat(seats, s.id, s.holder);
    const mgr = seats.find((x) => x.holder === mgrId || (x.holder === null && x.acting === mgrId));
    const lines = [
      `Hello ${s.holderName}, your role at ${brand.groupName}${last ? ` (reporting structure revision ${last.revision_no}, in effect from ${last.effective_from})` : ""}:`,
      `Position: ${s.title} (${s.code}), ${s.unit}.`,
      up ? `You report to: ${up.title}${personOf(mgr) ? `, ${personOf(mgr)}` : ""}.` : "You report to nobody above you in the group.",
      s.functionalNote || s.functionalTo ? `Also reporting to: ${functionalWords(s.functionalTo !== null ? byId.get(s.functionalTo) : undefined, s.functionalNote)}.` : "",
      s.responsibility ? `Your responsibility and authority: ${s.responsibility}` : "",
      "Please reply OK to confirm you have read and understood this.",
    ];
    return lines.filter(Boolean).join("\n");
  };
  const toTell = seats.filter((s) => s.holder !== null && normalizePhone(String(s.holderPhone ?? "")));

  return (
    <main style={{ maxWidth: 1100 }}>
      <PageHeader
        title="Reporting structure"
        intro="Who reports to whom, who holds each seat, and what each seat is responsible for. A person's manager for leave and advance requests comes from here. Changes are approved in numbered revisions (ISO 9001 clause 5.3)."
        actions={canEdit ? <Link className="btn-link btn-link-primary" style={bigButton} href="/accounting/reporting?add=1#seat-form">Add a seat</Link> : undefined}
      />
      {q.saved && <Notice tone="ok">{q.saved.slice(0, 400)}</Notice>}
      {q.error && <Notice tone="error">{q.error.slice(0, 400)}</Notice>}
      {leftHolders.length > 0 && (
        <Notice tone="warn">These seats are held by someone who has left, so they count as empty: {leftHolders.join(", ")}. Open each seat and mark it Vacant or choose the new person.</Notice>
      )}

      <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", margin: "12px 0" }}>
        <StatTile label="Seats" value={String(seats.length)} />
        <StatTile label="Filled" value={String(filled)} />
        <StatTile label="Empty" value={String(empty)} note={covered ? `${covered} covered by an acting person` : "None covered"} />
        <StatTile label="Approved revision" value={last ? `Rev ${last.revision_no}` : "None yet"}
          note={last ? `By ${last.approved_by_name}, from ${last.effective_from}` : "Record the first approval below"} />
      </div>
      {open.length > 0 && (
        <Notice tone="warn">{open.length} change{open.length === 1 ? " is" : "s are"} not yet approved. <a href="#approve">Record the approval</a> when they are agreed.</Notice>
      )}

      {showForm && (
        <Section title={editing ? `Change seat ${editing.code}` : "Add a seat"}>
          <div id="seat-form" />
          <form action={saveSeatAction} style={formGrid}>
            {editing && <input type="hidden" name="id" value={String(editing.id)} />}
            <Field label="Unit">
              <select name="unit" defaultValue={editing?.unitValue ?? "GROUP"} style={fieldFull}>
                <option value="GROUP">Group (whole company)</option>
                {divisions.map((d) => <option key={`d${d.id}`} value={`D:${d.id}`}>Division: {d.name}</option>)}
                {branches.map((b) => <option key={`b${b.id}`} value={`B:${b.id}`}>Branch: {b.branch_name} ({b.division})</option>)}
                <option value="OTHER">Other (type the name)</option>
              </select>
            </Field>
            <Field label="Other unit name" hint="Only when Other is chosen, e.g. Software Development">
              <input name="unit_other" defaultValue={editing?.unitValue === "OTHER" ? editing.unit : ""} maxLength={120} style={fieldFull} />
            </Field>
            <Field label="Job title of the seat"><input name="title" required maxLength={150} defaultValue={editing?.title ?? ""} placeholder="e.g. Branch Manager – Kapra" style={fieldFull} /></Field>
            <Field label="Reports to">
              <select name="reports_to" defaultValue={editing?.reportsTo ? String(editing.reportsTo) : ""} style={fieldFull}>
                <option value="">Nobody (top of the group)</option>
                {chart.filter((n) => n.seat.id !== editing?.id && !below.has(n.seat.id)).map((n) => (
                  <option key={n.seat.id} value={n.seat.id}>{"· ".repeat(n.depth)}{n.seat.code} {n.seat.title}</option>
                ))}
              </select>
            </Field>
            <Field label="Held by">
              <select name="holder" defaultValue={editing?.holder ? String(editing.holder) : ""} style={fieldFull}>
                <option value="">Nobody yet</option>
                {staff.map((s) => <option key={String(s.id)} value={String(s.id)}>{s.full_name}{s.job_title ? `, ${s.job_title}` : ""}</option>)}
              </select>
            </Field>
            <Field label="Staffing status">
              <select name="staffing" defaultValue={editing?.staffing ?? "TO_CONFIRM"} style={fieldFull}>
                {(Object.keys(STAFFING_WORDS) as Staffing[]).map((k) => <option key={k} value={k}>{STAFFING_WORDS[k]}</option>)}
              </select>
            </Field>
            <Field label="Acting person (only for an empty seat)">
              <select name="acting" defaultValue={editing?.acting ? String(editing.acting) : ""} style={fieldFull}>
                <option value="">Nobody</option>
                {staff.map((s) => <option key={String(s.id)} value={String(s.id)}>{s.full_name}</option>)}
              </select>
            </Field>
            <Field label="Cover approved by"><input name="acting_approved_by" maxLength={150} defaultValue={editing?.actingBy ?? ""} style={fieldFull} /></Field>
            <Field label="Cover approved on"><input type="date" name="acting_approved_on" max={today} defaultValue={editing?.actingOn ?? ""} style={fieldFull} /></Field>
            <Field label="Functional reporting to (optional)">
              <select name="functional_to" defaultValue={editing?.functionalTo ? String(editing.functionalTo) : ""} style={fieldFull}>
                <option value="">None</option>
                {chart.filter((n) => n.seat.id !== editing?.id).map((n) => <option key={n.seat.id} value={n.seat.id}>{n.seat.code} {n.seat.title}</option>)}
              </select>
            </Field>
            <Field label="Functional reporting, for what"><input name="functional_note" maxLength={200} defaultValue={editing?.functionalNote ?? ""} placeholder="e.g. CFO • operating budgets" style={fieldFull} /></Field>
            <label style={{ gridColumn: "1 / -1" }}>Responsibility and authority
              <textarea name="responsibility" rows={3} maxLength={2000} defaultValue={editing?.responsibility ?? ""} placeholder="What this seat decides, approves and is answerable for" style={fieldFull} />
            </label>
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
              <button type="submit" className="btn-link btn-link-primary" style={bigButton}>{editing ? "Save seat" : "Add seat"}</button>
              <Link className="btn-link" href="/accounting/reporting">Cancel</Link>
            </div>
          </form>
          {editing && (
            <form action={closeSeatAction} style={{ marginTop: 12 }}>
              <input type="hidden" name="id" value={String(editing.id)} />
              <ConfirmButton label="Close this seat" question={`Close seat ${editing.code} ${editing.title}? It leaves the chart; its history is kept.`} />
            </form>
          )}
        </Section>
      )}

      <Section title="Chart" aside={<span style={{ color: "#64748b" }}>Indented seats report to the seat above them.</span>}>
        {chart.length === 0 ? (
          <EmptyState>No seats yet. Add the first seat (for example Proprietor), or load your register sheet below.</EmptyState>
        ) : (
          <div style={{ display: "grid", gap: 6 }}>
            {chart.map(({ seat: s, depth }) => {
              const f = s.functionalTo !== null ? byId.get(s.functionalTo) : undefined;
              return (
                <div key={s.id} style={{ marginLeft: Math.min(depth, 8) * 22, border: "1px solid #e2e8f0", borderLeft: `4px solid ${s.holder ? "#16a34a" : s.acting ? "#d97706" : "#cbd5e1"}`, borderRadius: 8, padding: "8px 12px", background: "#fff", display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
                  <span style={{ color: "#64748b", minWidth: 42 }}>{s.code}</span>
                  <strong style={{ flex: "1 1 220px" }}>{s.title}</strong>
                  <span style={{ color: "#475569", flex: "1 1 140px" }}>{s.unit}</span>
                  <span style={{ flex: "1 1 200px" }}>
                    {s.holderName ?? (s.actingName ? <>Acting: {s.actingName}</> : <span style={{ color: "#94a3b8" }}>Nobody yet</span>)}
                  </span>
                  <Badge tone={TONE[s.staffing]}>{STAFFING_WORDS[s.staffing]}</Badge>
                  {canEdit && <Link className="btn-link" href={`/accounting/reporting?edit=${s.id}#seat-form`}>Change</Link>}
                  {(f || s.functionalNote || s.responsibility) && (
                    <div style={{ flexBasis: "100%", color: "#475569", fontSize: 14 }}>
                      {(f || s.functionalNote) && <div>Also reports to {functionalWords(f, s.functionalNote)}</div>}
                      {s.responsibility && <div>{s.responsibility}</div>}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Section>

      {canEdit && (
        <Section title="Changes waiting for approval">
          <div id="approve" />
          {open.length === 0 ? <p style={{ color: "#64748b", margin: 0 }}>Nothing has changed since {last ? `revision ${last.revision_no}` : "the start"}.</p> : (
            <>
              <table style={{ borderCollapse: "collapse", width: "100%" }}>
                <thead><tr>{["Change", "By", "When"].map((h) => <th key={h} style={{ ...cell, textAlign: "left" }}>{h}</th>)}</tr></thead>
                <tbody>{open.map((c, i) => <tr key={i}><td style={cell}>{c.what}</td><td style={cell}>{c.who ?? "—"}</td><td style={cell}>{c.at}</td></tr>)}</tbody>
              </table>
              <form action={approveRevisionAction} style={{ ...formGrid, marginTop: 12 }}>
                <Field label="Approved by"><input name="approved_by" required maxLength={150} defaultValue={user.role === "GROUP_OWNER" ? user.full_name : ""} style={fieldFull} /></Field>
                <Field label="Approved on"><input type="date" name="approved_on" required max={today} defaultValue={today} style={fieldFull} /></Field>
                <Field label="In effect from"><input type="date" name="effective_from" required defaultValue={today} style={fieldFull} /></Field>
                <Field label="Summary (optional)"><input name="summary" maxLength={500} placeholder="e.g. New Kapra branch seats" style={fieldFull} /></Field>
                <div><button type="submit" className="btn-link btn-link-primary" style={bigButton}>Record approval as revision {Number(last?.revision_no ?? 0) + 1}</button></div>
              </form>
            </>
          )}
        </Section>
      )}

      {toTell.length > 0 && (
        <Section title="Tell each person their role">
          <p style={{ color: "#64748b", marginTop: 0 }}>After a revision, send each person their position, manager and responsibilities. Their reply &ldquo;OK&rdquo; is your record that they understood.</p>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {toTell.map((s) => (
              <a key={s.id} className="btn-link" target="_blank" rel="noreferrer" href={whatsappLink(normalizePhone(String(s.holderPhone))!, roleMessage(s))}>
                {s.holderName} · {s.code}
              </a>
            ))}
          </div>
        </Section>
      )}

      <Section title="Approved revisions">
        {revisions.length === 0 ? <p style={{ color: "#64748b", margin: 0 }}>No revision approved yet.</p> : (
          <table style={{ borderCollapse: "collapse", width: "100%" }}>
            <thead><tr>{["Revision", "Summary", "Approved by", "Approved on", "In effect from", "Changes"].map((h) => <th key={h} style={{ ...cell, textAlign: "left" }}>{h}</th>)}</tr></thead>
            <tbody>
              {revisions.map((r) => (
                <tr key={String(r.id)}>
                  <td style={cell}>Rev {r.revision_no}</td><td style={cell}>{r.summary}</td><td style={cell}>{r.approved_by_name}</td>
                  <td style={cell}>{r.approved_on}</td><td style={cell}>{r.effective_from}</td><td style={cell}>{r.changes}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      <Section title="Register sheet (Excel)">
        <p style={{ color: "#64748b", marginTop: 0 }}>
          Download the register in the same columns as your template (Position ID, Unit, Position, Reports to ID, Employee name, Staffing status,
          Acting employee, Cover approved by / date, Functional reporting, Responsibility and authority). Fill it and load it back: seats are matched by Position ID;
          rows without an ID get one made. Names are matched to Staff records; an empty name keeps the person already chosen here.
        </p>
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
          <a className="btn-link" href="/api/reporting/register">Download the register (.xlsx)</a>
          {canEdit && (
            <form action={importRegisterAction} style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <input type="file" name="file" accept=".xlsx" required />
              <ConfirmButton label="Load the sheet" question="Load this sheet? Seats with the same Position ID are updated; new ones are added. The changes then wait for approval." className="btn-link btn-link-primary" />
            </form>
          )}
        </div>
      </Section>
    </main>
  );
}

export default function Page(props: Props) {
  return <Suspense fallback={<p>Loading…</p>}><Content {...props} /></Suspense>;
}
