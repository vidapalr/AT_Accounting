/**
 * Author: Ravi Shanker Vidapalapati
 * Created (2 Jan 2027, owner 2 Jan 14:29 "we need to have seperate dashboards for each division ... for me also we
 * have to show all in one dashboard and for each division also we need to have seperate dashboard"): one division's
 * dashboard. The owner and the accountant pick any division (or the whole group) from "Show"; a division manager sees
 * only their own divisions (checked here on the server, whatever the link says).
 * - Income, spending and profit of the division for this month or this financial year (from the books).
 * - Its share of each bank account and cash drawer (the same figures as Reports > Bank balance by division).
 * - Spending by kind for the period (pie).
 * - Chit funds: each group's month, dues, collected, still to collect, fee or income, and money held for the chit
 *   holder. Construction: its contracts, workers and wages join here with its screens.
 */
import { Suspense } from "react";
import Link from "next/link";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { getActiveDivisionId, divisionTrade } from "@/lib/division-context";
import { dashboardChoices } from "@/lib/dashboard-picker";
import { getExpenseBreakdown, getProfitReport } from "@/lib/reports/report-data";
import { loadBankByDivision } from "@/lib/held-by-place-data";
import { splitByDivision } from "@/lib/bank-by-division";
import { loadChitGroup, loadChitGroups, type ChitGroup } from "@/lib/chit-data";
import { groupGlance, holderBalance } from "@/lib/chit";
import { asTrade, TRADE_LABELS } from "@/lib/trade-types";
import { inr, todayInIndia } from "@/lib/reports/money";
import { cell, muted } from "@/lib/ui/styles";
import { EmptyState, Notice, PageHeader, Section, StatTile } from "@/components/ui";
import PieChart from "@/components/PieChart";
import DashboardPicker from "@/components/DashboardPicker";
import type { RowDataPacket } from "mysql2";

type Props = { searchParams: Promise<{ d?: string; period?: string }> };

const right: React.CSSProperties = { ...cell, textAlign: "right", whiteSpace: "nowrap" };
const tiles: React.CSSProperties = { display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", margin: "12px 0" };

async function Content({ searchParams }: Props) {
  const user = await requireAccess("division_dashboard");
  const q = await searchParams;
  const businessId = user.legal_business_id;
  const showYear = q.period === "year";
  const { options, divisions } = await dashboardChoices(user, q.period);
  if (divisions.length === 0) return <main style={{ padding: 16 }}><Notice tone="warn">No division is set up for your login yet. Ask the owner (Set-up &gt; Users and access).</Notice></main>;
  const asked = Number(q.d);
  const active = await getActiveDivisionId(user).catch(() => divisions[0].id);
  const division = divisions.find((x) => x.id === asked) ?? divisions.find((x) => x.id === active) ?? divisions[0];
  const trade = asTrade(await divisionTrade(businessId, division.id));

  const today = todayInIndia();
  const [fy] = await db.execute<RowDataPacket[]>(
    `SELECT DATE_FORMAT(starts_on, '%Y-%m-%d') AS s FROM acct_financial_years WHERE legal_business_id = ? AND starts_on <= ? AND ends_on >= ? LIMIT 1`, [businessId, today, today]);
  const from = showYear ? String(fy[0]?.s ?? `${today.slice(0, 4)}-04-01`) : `${today.slice(0, 7)}-01`;
  const periodWords = showYear ? "this financial year" : "this month";

  const [scopes, bank, expenses] = await Promise.all([
    getProfitReport(db, businessId, from, today),
    loadBankByDivision(businessId, today, db),
    getExpenseBreakdown(db, businessId, from, today, division.id),
  ]);
  const f = scopes.find((s) => s.scope === "DIVISION" && s.divisionId === division.id)?.figures;
  const money = splitByDivision(bank.lines, bank.divisionNames)
    .map((a) => ({ account: a.accountName, held: a.parts.find((p) => p.divisionId === division.id)?.held ?? 0n }))
    .filter((a) => a.held !== 0n);
  const moneyTotal = money.reduce((t, a) => t + a.held, 0n);
  const running = expenses.filter((e) => !e.setup && e.amount > 0n);

  // Chit funds: each active group at a glance.
  let chits: React.ReactNode = null;
  if (trade === "CHITS") {
    const groups = await loadChitGroups(db, businessId, [division.id]);
    if (groups === "needs-159") chits = <Notice tone="warn">Chits need the database step 159.</Notice>;
    else {
      type GlanceRow = { g: ChitGroup; glance: ReturnType<typeof groupGlance>; holder: ReturnType<typeof holderBalance> | null };
      const rows: GlanceRow[] = [];
      for (const g of groups.filter((x) => x.status === "ACTIVE")) {
        const data = await loadChitGroup(db, businessId, g.id, [division.id]);
        if (!data || data.schedule.length !== data.group.months) continue;
        const glance = groupGlance({ startMonth: data.group.startMonth, months: data.group.months, schedule: data.schedule, tickets: data.members.filter((m) => m.status === "ACTIVE"), lifts: data.lifts, receipts: data.receipts }, today, from);
        rows.push({ g: data.group, glance, holder: data.group.runFor === "HOLDER" ? holderBalance(data.lifts, data.transfers, data.expenses) : null });
      }
      const sum = (fn: (r: (typeof rows)[number]) => bigint) => rows.reduce((t, r) => t + fn(r), 0n);
      chits = (
        <Section title="Chit groups" aside={<Link href="/chits">Open Chits</Link>}>
          {rows.length === 0 ? <EmptyState>No chit group with a complete schedule yet. <Link href="/chits">Start one</Link>.</EmptyState> : (
            <>
              <div style={tiles}>
                <StatTile label="Dues this month (all groups)" value={inr(sum((r) => r.glance.dues))} />
                <StatTile label="Collected" value={inr(sum((r) => r.glance.collected))} />
                <StatTile label="Still to collect" value={inr(sum((r) => r.glance.toCollect))} />
                <StatTile label="Held for chit holders" value={inr(sum((r) => r.holder?.left ?? 0n))} note="Still to transfer" />
              </div>
              <div style={{ overflowX: "auto" }}><table style={{ width: "100%", borderCollapse: "collapse", minWidth: 720 }}>
                <thead><tr><th style={cell}>Group</th><th style={cell}>Month</th><th style={right}>Dues</th><th style={right}>Collected</th><th style={right}>Still to collect</th><th style={right}>Our fee / income {periodWords}</th><th style={right}>Held for the holder</th></tr></thead>
                <tbody>{rows.map((r) => (
                  <tr key={r.g.id}>
                    <td style={cell}><Link href={`/chits/${r.g.id}`}>{r.g.name}</Link><div style={muted}>{r.g.groupNo}{r.g.runFor === "HOLDER" ? " · run for the chit holder" : ""}</div></td>
                    <td style={cell}>{r.glance.month} of {r.g.months}{r.glance.lifted ? " ✓ lifted" : ""}</td>
                    <td style={right}>{inr(r.glance.dues)}</td><td style={right}>{inr(r.glance.collected)}</td>
                    <td style={right}>{r.glance.toCollect > 0n ? <strong>{inr(r.glance.toCollect)}</strong> : "—"}</td>
                    <td style={right}>{inr(r.glance.earned)}</td><td style={right}>{r.holder ? inr(r.holder.left) : "—"}</td>
                  </tr>
                ))}</tbody>
              </table></div>
            </>
          )}
        </Section>
      );
    }
  }

  const base = `/dashboard/division?d=${division.id}`;
  return (
    <main style={{ padding: 16, maxWidth: 1100 }}>
      <DashboardPicker options={options} current={`${base}${showYear ? "&period=year" : ""}`} />
      <PageHeader title={`${division.name} dashboard`} intro={`${TRADE_LABELS[trade]} · ${periodWords}, from the books`} />
      <p style={{ margin: "0 0 8px" }}>
        {showYear ? <Link href={base}>Show this month</Link> : <Link href={`${base}&period=year`}>Show this financial year</Link>}
      </p>
      <div style={tiles}>
        <StatTile label={`Income ${periodWords}`} value={f ? inr(f.sales - f.discounts) : "—"} note={trade === "CHITS" ? "Chit fees and foreman income" : undefined} />
        <StatTile label="Gross profit" value={f ? inr(f.gross) : "—"} />
        <StatTile label="Spending" value={f ? inr(f.runningExpenses) : "—"} />
        <StatTile label="Net profit" value={f ? inr(f.net) : "—"} />
        <StatTile label="Money in bank and cash" value={inr(moneyTotal)} note="This division's share" />
      </div>
      {chits}
      {trade === "CONSTRUCTION" && <Notice tone="info">Contracts, sites, workers, wages and bills to clients will show here when the Construction screens are added (next).</Notice>}
      <Section title="Money in bank and cash (this division's share)">
        {money.length === 0 ? <EmptyState>No bank or cash entries for this division yet.</EmptyState> : (
          <table style={{ width: "100%", borderCollapse: "collapse", maxWidth: 560 }}>
            <tbody>
              {money.map((a) => <tr key={a.account}><td style={cell}>{a.account}</td><td style={{ ...right, color: a.held < 0n ? "#b91c1c" : undefined }}>{inr(a.held)}</td></tr>)}
              <tr><td style={{ ...cell, fontWeight: 700 }}>Total</td><td style={{ ...right, fontWeight: 700 }}>{inr(moneyTotal)}</td></tr>
            </tbody>
          </table>
        )}
        <p style={muted}>Red: this division has taken more out of that account than came in for it, so another division&rsquo;s money is covering it.</p>
      </Section>
      <Section title={`Spending by kind, ${periodWords}`}>
        <PieChart title="Where the money went" parts={running.map((e) => ({ label: e.name, value: Number(e.amount) / 100 }))} />
      </Section>
    </main>
  );
}

export default function DivisionDashboardPage(props: Props) {
  return (
    <Suspense fallback={<p>Loading dashboard…</p>}>
      <Content {...props} />
    </Suspense>
  );
}
