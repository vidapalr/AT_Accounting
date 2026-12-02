import { Suspense } from "react";
import Link from "next/link";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { Notice, PageHeader } from "@/components/ui";
import ConfirmButton from "@/components/ConfirmButton";
import SubmitButton from "@/components/SubmitButton";
import { box, cellTop as cell, fieldFull as field } from "@/lib/ui/styles";
import { dmy, todayInIndia } from "@/lib/format";
import { rosterMoves } from "@/lib/staff-posting-data";
import { addShiftMoveAction, removeShiftMoveAction } from "@/lib/staff-posting-actions";

type Props = { searchParams: Promise<{ from?: string; saved?: string; error?: string }> };

const monthLabel = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
const shiftMonth = (m: string, delta: number) => { const d = new Date(`${m}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + delta); return d.toISOString().slice(0, 7); };

async function RosterContent({ searchParams }: Props) {
  const user = await requireAccess("salary");
  const q = await searchParams;
  const today = todayInIndia();
  const month = /^\d{4}-\d{2}/.test(q.from ?? "") ? String(q.from).slice(0, 7) : today.slice(0, 7);
  const end = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
  const { ready, rows } = await rosterMoves(user.legal_business_id, `${month}-01`, end);
  const [people] = await db.execute<RowDataPacket[]>(
    `SELECT e.id, e.full_name, b.branch_name FROM acct_employees e LEFT JOIN acct_branches b ON b.id = e.branch_id AND b.legal_business_id = e.legal_business_id
      WHERE e.legal_business_id = ? AND e.status = 'ACTIVE' ORDER BY e.full_name`, [user.legal_business_id]);
  const [branches] = await db.execute<RowDataPacket[]>(
    `SELECT id, branch_name FROM acct_branches WHERE legal_business_id = ? AND status = 'ACTIVE' ORDER BY branch_name`, [user.legal_business_id]);

  return (
    <main style={{ padding: 16, maxWidth: 980 }}>
      <PageHeader
        title="Shift roster"
        intro="When someone works a day at another branch, mark it here. Their salary for that day is counted in that branch's profit when the month is paid."
        actions={<Link className="btn-link" href="/accounting/salaries">Staff records</Link>}
      />
      {q.saved && <Notice tone="ok">{q.saved.slice(0, 300)}</Notice>}
      {q.error && <Notice tone="error">{q.error.slice(0, 300)}</Notice>}
      {!ready && <Notice tone="warn">Not set up yet. Run the database file 110_staff_postings_and_shifts in phpMyAdmin.</Notice>}

      <section style={box}>
        <h2 style={{ marginTop: 0 }}>Mark days at another branch</h2>
        <form action={addShiftMoveAction} style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))" }}>
          <label>Person
            <select name="employee_id" required defaultValue="" style={field}>
              <option value="" disabled>Choose</option>
              {people.map((p) => <option key={String(p.id)} value={String(p.id)}>{String(p.full_name)} ({p.branch_name ? String(p.branch_name) : "Group office"})</option>)}
            </select>
          </label>
          <label>Worked at
            <select name="branch_id" required defaultValue="" style={field}>
              <option value="" disabled>Choose</option>
              {branches.map((b) => <option key={String(b.id)} value={String(b.id)}>{String(b.branch_name)}</option>)}
            </select>
          </label>
          <label>First day<input type="date" name="from" required defaultValue={today} style={field} /></label>
          <label>Last day (optional)<input type="date" name="to" style={field} /></label>
          <div style={{ alignSelf: "end" }}><SubmitButton label="Mark" /></div>
        </form>
        <p style={{ color: "#64748b", fontSize: 13, marginBottom: 0 }}>For a move for good (a new home branch), open the person and press Move instead.</p>
      </section>

      <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", margin: "16px 0 8px" }}>
        <Link className="btn-link" href={`?from=${shiftMonth(month, -1)}-01`}>← {monthLabel(shiftMonth(month, -1))}</Link>
        <strong style={{ fontSize: 18 }}>{monthLabel(month)}</strong>
        <Link className="btn-link" href={`?from=${shiftMonth(month, 1)}-01`}>{monthLabel(shiftMonth(month, 1))} →</Link>
      </div>
      <section style={{ ...box, padding: 0, overflowX: "auto" }}>
        {rows.length === 0 ? <p style={{ padding: 16 }}>No days marked at another branch in {monthLabel(month)}.</p> : (
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead><tr style={{ background: "#f8fafc" }}>{["Day", "Person", "Usually at", "Worked at", ""].map((h) => <th key={h} style={{ ...cell, fontSize: 13, color: "#475569" }}>{h}</th>)}</tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td style={cell}>{dmy(r.date)}</td>
                  <td style={cell}><Link href={`/accounting/salaries/${r.employeeId}`}>{r.name}</Link></td>
                  <td style={cell}>{r.home}</td>
                  <td style={cell}><strong>{r.branch}</strong></td>
                  <td style={cell}>
                    <form action={removeShiftMoveAction}>
                      <input type="hidden" name="move_id" value={r.id} />
                      <ConfirmButton label="Remove" question={`Take ${r.name} on ${dmy(r.date)} off the roster?`} />
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </main>
  );
}

export default function RosterPage(props: Props) {
  return (
    <Suspense fallback={<p>Loading…</p>}>
      <RosterContent {...props} />
    </Suspense>
  );
}
