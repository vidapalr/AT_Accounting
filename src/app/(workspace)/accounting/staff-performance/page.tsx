import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";

import { requireAccess } from "@/lib/auth";
import { Badge, Notice, PageHeader } from "@/components/ui";
import { box, cell, muted } from "@/lib/ui/styles";
import { todayInIndia } from "@/lib/format";
import { AWARDS, periodContaining, periodFromKey, ratio, recentPeriods, rupeesShort, type PeriodKind } from "@/lib/staff-performance";
import { performanceReport } from "@/lib/staff-performance-data";

type Props = { searchParams: Promise<{ period?: string }> };

const KINDS: Array<{ kind: PeriodKind; label: string; count: number }> = [
  { kind: "MONTH", label: "Month", count: 12 }, { kind: "QUARTER", label: "Quarter", count: 6 },
  { kind: "HALF", label: "Half year", count: 4 }, { kind: "YEAR", label: "Year", count: 3 },
];
const x = (v: number | null) => (v === null ? "—" : `${v.toFixed(2)}×`);
const pct = (a: bigint, b: bigint | null) => (b && b > 0n ? `${(Number((a * 10000n) / b) / 100).toFixed(0)}%` : "—");

async function Content({ searchParams }: Props) {
  await connection();
  const user = await requireAccess("salary");
  const q = await searchParams;
  const today = todayInIndia();
  const period = periodFromKey(q.period ?? "") ?? periodContaining("QUARTER", today);
  const r = await performanceReport(user.legal_business_id, period, today);
  const branchName = new Map(r.branches.map((b) => [b.id, b.name]));
  const people = [...r.people].sort((a, b) => Number(b.score.netSales - a.score.netSales));
  const running = today <= period.to;

  return (
    <main style={{ padding: 16, maxWidth: 1200 }}>
      <PageHeader
        title="Performance and awards"
        intro="Sales credited to each person (half each when a helper is on the bill), less returns, against what they cost. ROI = net sales for every ₹1 of salary and employer PF/ESI."
        actions={<>
          <Link className="btn-link" href="/accounting/staff-performance/targets">Set targets</Link>
          <Link className="btn-link btn-link-primary" href={`/accounting/staff-performance/awards?period=${period.key}`}>Award slides</Link>
        </>}
      />
      <section style={{ ...box, display: "grid", gap: 8 }}>
        {KINDS.map((k) => (
          <div key={k.kind} style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
            <strong style={{ width: 90 }}>{k.label}</strong>
            {recentPeriods(k.kind, today, k.count).map((p) => (
              <Link key={p.key} href={`?period=${p.key}`} className={`btn-link btn-link-small${p.key === period.key ? " btn-link-primary" : ""}`}>{p.label.replace(/ \(.*\)$/, "")}</Link>
            ))}
          </div>
        ))}
      </section>
      <h2 style={{ marginBottom: 4 }}>{period.label}{running ? " (still running)" : ""}</h2>
      <p style={{ ...muted, marginTop: 0 }}>Bills sold by the owner: {rupeesShort(r.ownerSales)} (they count for the branch, not for any staff member).</p>
      {!r.targetsReady && <Notice tone="warn">Targets and helpers are not set up yet. Run the database file 113_helper_and_targets in phpMyAdmin.</Notice>}

      <section style={box}>
        <h2 style={{ marginTop: 0 }}>Award winners{running ? " so far" : ""}</h2>
        <div style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fit, minmax(250px, 1fr))" }}>
          {r.winners.map((w) => {
            const a = AWARDS.find((x) => x.key === w.key)!;
            return (
              <div key={w.key} style={{ border: "1px solid #e2e8f0", borderRadius: 10, padding: 12 }}>
                <div style={{ fontSize: 13, color: "#64748b" }}>{a.title}</div>
                {w.names.length ? <><strong style={{ fontSize: 18 }}>{w.names.join(" & ")}</strong><div style={muted}>{w.figure}</div></> : <div style={muted}>{w.note}</div>}
              </div>
            );
          })}
        </div>
      </section>

      <section style={{ ...box, overflowX: "auto" }}>
        <h2 style={{ marginTop: 0 }}>Staff</h2>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead><tr>{["Name", "Branch", "Bills", "Net sales", "Margin", "Cost", "ROI", "Margin / cost", "Target", "Achieved", "Present", "Absent", "Leave", "Repeat customers"].map((h) => <th key={h} style={cell}>{h}</th>)}</tr></thead>
          <tbody>
            {people.map((p) => (
              <tr key={p.employeeId}>
                <td style={cell}><Link href={`/accounting/salaries/${p.employeeId}`}>{p.name}</Link>{!p.active && <> <Badge>Left</Badge></>}</td>
                <td style={cell}>{p.branchId === null ? "Group office" : branchName.get(p.branchId) ?? ""}</td>
                <td style={cell}>{p.score.bills}</td>
                <td style={cell}>{rupeesShort(p.score.netSales)}</td>
                <td style={cell}>{rupeesShort(p.score.margin)}{p.score.costMissing ? " *" : ""}</td>
                <td style={cell}>{rupeesShort(p.cost)}{p.costEstimated ? " ~" : ""}</td>
                <td style={cell}><strong>{x(ratio(p.score.netSales, p.cost))}</strong></td>
                <td style={cell}>{x(ratio(p.score.margin, p.cost))}</td>
                <td style={cell}>{p.target ? rupeesShort(p.target) : "—"}</td>
                <td style={cell}>{pct(p.score.netSales, p.target)}</td>
                <td style={cell}>{p.attendance.present}{p.attendance.half ? ` + ${p.attendance.half} half` : ""}</td>
                <td style={cell}>{p.attendance.absent}</td>
                <td style={cell}>{p.attendance.leave}</td>
                <td style={cell}>{p.score.repeatCustomers} of {p.score.customers}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p style={{ ...muted, fontSize: 13 }}>* some items on their bills have no cost recorded, so the margin is higher than real. ~ some months have no pay slip yet, so the cost uses the salary on record (this month only up to today). ROI shows — when there is no cost yet.</p>
      </section>

      <section style={{ ...box, overflowX: "auto" }}>
        <h2 style={{ marginTop: 0 }}>Branches</h2>
        {r.branches.length === 0 ? <p style={muted}>No branch sales or staff cost in this period.</p> : (
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead><tr>{["Branch", "Net sales", "Margin", "Staff cost", "ROI", "Margin / cost"].map((h) => <th key={h} style={cell}>{h}</th>)}</tr></thead>
            <tbody>
              {r.branches.map((b) => (
                <tr key={b.id}>
                  <td style={cell}>{b.name}</td><td style={cell}>{rupeesShort(b.netSales)}</td><td style={cell}>{rupeesShort(b.margin)}</td>
                  <td style={cell}>{rupeesShort(b.cost)}</td><td style={cell}><strong>{x(ratio(b.netSales, b.cost))}</strong></td><td style={cell}>{x(ratio(b.margin, b.cost))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p style={{ ...muted, fontSize: 13 }}>Branch staff cost is the salary booked to the branch from paid pay slips (split by days when someone worked at two branches).</p>
      </section>
    </main>
  );
}

export default function PerformancePage(props: Props) {
  return <Suspense fallback={<p>Loading…</p>}><Content {...props} /></Suspense>;
}
