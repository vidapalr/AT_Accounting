import { Suspense } from "react";
import { connection } from "next/server";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { Notice, PageHeader } from "@/components/ui";
import SubmitButton from "@/components/SubmitButton";
import { box, cell } from "@/lib/ui/styles";
import { todayInIndia } from "@/lib/format";
import { isMissingTable } from "@/lib/db-errors";
import { copyTargetsAction, saveTargetsAction } from "@/lib/staff-target-actions";

type Props = { searchParams: Promise<{ month?: string; saved?: string; error?: string }> };
const label = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
const shift = (m: string, n: number) => { const d = new Date(`${m}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 7); };

async function Content({ searchParams }: Props) {
  await connection();
  const user = await requireAccess("salary");
  const q = await searchParams;
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(q.month ?? "") ? String(q.month) : todayInIndia().slice(0, 7);
  const [staff] = await db.execute<RowDataPacket[]>(
    `SELECT e.id, e.full_name, e.job_title, b.branch_name FROM acct_employees e LEFT JOIN acct_branches b ON b.id = e.branch_id AND b.legal_business_id = e.legal_business_id
      WHERE e.legal_business_id = ? AND e.status <> 'LEFT' ORDER BY b.branch_name, e.full_name`, [user.legal_business_id]);
  let ready = true;
  const targets = new Map<number, string>();
  try {
    const [rows] = await db.execute<RowDataPacket[]>(`SELECT employee_id, sales_target FROM acct_staff_targets WHERE legal_business_id = ? AND target_month = ?`, [user.legal_business_id, month]);
    for (const r of rows) targets.set(Number(r.employee_id), String(Number(r.sales_target)));
  } catch (e) {
    if (!isMissingTable(e)) throw e;
    ready = false;
  }
  return (
    <main style={{ padding: 16, maxWidth: 820 }}>
      <PageHeader title={`Sales targets: ${label(month)}`} back={{ href: "/accounting/staff-performance", label: "Performance and awards" }}
        intro="How much each person should sell in the month (net of returns). Quarter, half year and year targets add up the months. Leave a box empty for no target." />
      {q.saved && <Notice tone="ok">{q.saved.slice(0, 200)}</Notice>}
      {q.error && <Notice tone="error">{q.error.slice(0, 200)}</Notice>}
      {!ready && <Notice tone="warn">Not set up yet. Run the database file 113_helper_and_targets in phpMyAdmin.</Notice>}
      <div style={{ display: "flex", gap: 8, margin: "8px 0 12px", flexWrap: "wrap" }}>
        <a className="btn-link" href={`?month=${shift(month, -1)}`}>← {label(shift(month, -1))}</a>
        <a className="btn-link" href={`?month=${shift(month, 1)}`}>{label(shift(month, 1))} →</a>
        <form action={copyTargetsAction}><input type="hidden" name="month" value={month} /><button type="submit" className="btn-link" style={{ cursor: "pointer" }}>Copy last month&apos;s targets</button></form>
      </div>
      <form action={saveTargetsAction} style={box}>
        <input type="hidden" name="month" value={month} />
        <table style={{ width: "100%", borderCollapse: "collapse" }} data-no-filters>
          <thead><tr>{["Name", "Branch", "Target (₹)"].map((h) => <th key={h} style={cell}>{h}</th>)}</tr></thead>
          <tbody>
            {staff.map((s) => (
              <tr key={String(s.id)}>
                <td style={cell}>{String(s.full_name)}{s.job_title ? <span style={{ color: "#64748b" }}> · {String(s.job_title)}</span> : null}</td>
                <td style={cell}>{s.branch_name ? String(s.branch_name) : "Group office"}</td>
                <td style={cell}><input name={`t_${s.id}`} inputMode="numeric" defaultValue={targets.get(Number(s.id)) ?? ""} placeholder="No target" style={{ padding: 8, width: 140 }} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        <div style={{ marginTop: 12 }}><SubmitButton label="Save targets" /></div>
      </form>
    </main>
  );
}

export default function TargetsPage(props: Props) {
  return <Suspense fallback={<p>Loading…</p>}><Content {...props} /></Suspense>;
}
