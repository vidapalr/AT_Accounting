/**
 * Author: Ravi Shanker Vidapalapati
 * Created (2 Jan 2027, owner 2 Jan 14:29): My money > "One statement" (every account and card in one list between two
 * dates, with the total at the start and end) and "Spending analysis" (pie charts of spending and money in by kind,
 * bar charts month by month, and the same figures in tables). Rules in my-money-statement.ts; the figures come from
 * the same loader as every other My money tab, so they agree with the accounts' own statements.
 */
import Link from "next/link";

import PieChart from "@/components/PieChart";
import BarChart from "@/components/BarChart";
import { EmptyState, Notice, Section, StatTile } from "@/components/ui";
import { cellTopCompact as cell, muted } from "@/lib/ui/styles";
import { inr } from "@/lib/reports/money";
import { byKind, byMonth, combinedStatement, STATEMENT_KIND_WORDS } from "@/lib/my-money-statement";
import type { PersonalMoney } from "@/lib/personal-money-data";

const right: React.CSSProperties = { ...cell, textAlign: "right", whiteSpace: "nowrap" };
const tiles: React.CSSProperties = { display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", margin: "12px 0" };
const pretty = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
const monthWord = (ym: string) => new Date(`${ym}-01T00:00:00Z`).toLocaleDateString("en-IN", { month: "short", year: "2-digit", timeZone: "UTC" });
const rupees = (p: bigint) => Number(p) / 100;
const isDay = (v: string | undefined) => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));

/** The period: the dates typed (from not after to, to not after today), else this month. */
export function statementPeriod(q: { from?: string; to?: string }, today: string): { from: string; to: string } {
  const to = isDay(q.to) && (q.to as string) <= today ? (q.to as string) : today;
  const from = isDay(q.from) && (q.from as string) <= to ? (q.from as string) : `${to.slice(0, 7)}-01`;
  return { from, to };
}

function PeriodForm({ tab, from, to, today }: { tab: string; from: string; to: string; today: string }) {
  const quick = (label: string, f: string, t: string) => <Link href={`/accounting/my-money?tab=${tab}&from=${f}&to=${t}`} style={{ marginRight: 12 }}>{label}</Link>;
  const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7));
  const fyStart = `${m >= 4 ? y : y - 1}-04-01`;
  const lastMonthEnd = new Date(Date.UTC(y, m - 1, 0)).toISOString().slice(0, 10);
  return (
    <form method="get" action="/accounting/my-money" style={{ display: "flex", gap: 12, alignItems: "end", flexWrap: "wrap", margin: "8px 0" }}>
      <input type="hidden" name="tab" value={tab} />
      <label style={{ display: "grid", gap: 4 }}><span style={{ fontWeight: 600 }}>From</span><input type="date" name="from" defaultValue={from} max={today} /></label>
      <label style={{ display: "grid", gap: 4 }}><span style={{ fontWeight: 600 }}>To</span><input type="date" name="to" defaultValue={to} max={today} /></label>
      <button type="submit" className="btn-link btn-link-primary">Show</button>
      <span>{quick("This month", `${today.slice(0, 7)}-01`, today)}{quick("Last month", `${lastMonthEnd.slice(0, 7)}-01`, lastMonthEnd)}{quick("This tax year", fyStart, today)}</span>
    </form>
  );
}

export function OneStatement({ data, from, to, today }: { data: PersonalMoney; from: string; to: string; today: string }) {
  const st = combinedStatement(data.accounts, data.statements, data.entries, from, to);
  return (
    <>
      <PeriodForm tab="statement" from={from} to={to} today={today} />
      <div style={tiles}>
        <StatTile label={`All accounts on ${pretty(from)} (start)`} value={inr(st.start)} note="Cards owed count as minus" />
        <StatTile label="Money in" value={inr(st.moneyIn)} />
        <StatTile label="Money out" value={inr(st.moneyOut)} />
        <StatTile label={`All accounts on ${pretty(to)}`} value={inr(st.end)} />
      </div>
      {st.gap !== 0n && <Notice tone="warn">The start, money in and money out do not add up to the end by {inr(st.gap)}. Open each account on Accounts and cards to find the line, or tell me.</Notice>}
      <Section title="By kind">
        {st.byKind.length === 0 ? <EmptyState>Nothing recorded between these dates.</EmptyState> : (
          <table style={{ width: "100%", borderCollapse: "collapse", maxWidth: 620 }}>
            <thead><tr><th style={cell}>Kind</th><th style={right}>Money in</th><th style={right}>Money out</th></tr></thead>
            <tbody>{st.byKind.map((k) => <tr key={k.kind}><td style={cell}>{STATEMENT_KIND_WORDS[k.kind]}</td><td style={right}>{k.moneyIn ? inr(k.moneyIn) : "—"}</td><td style={right}>{k.moneyOut ? inr(k.moneyOut) : "—"}</td></tr>)}</tbody>
          </table>
        )}
        <p style={muted}>&ldquo;Between my accounts&rdquo; shows twice (out of one, into the other), so it is not income or spending. A card payment from a bank is one of those.</p>
      </Section>
      <Section title={`Every entry, ${pretty(from)} to ${pretty(to)}`}>
        {st.lines.length === 0 ? <EmptyState>Nothing recorded between these dates.</EmptyState> : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 720 }}>
              <thead><tr><th style={cell}>Date</th><th style={cell}>Account</th><th style={cell}>What</th><th style={cell}>Kind</th><th style={right}>Money in</th><th style={right}>Money out</th></tr></thead>
              <tbody>
                {st.lines.map((l, i) => (
                  <tr key={`${l.accountId}-${i}`}>
                    <td style={cell}>{pretty(l.date)}</td><td style={cell}>{l.account}</td><td style={cell}>{l.label}</td>
                    <td style={cell}>{STATEMENT_KIND_WORDS[l.kind]}</td>
                    <td style={right}>{l.moneyIn ? inr(l.moneyIn) : ""}</td><td style={right}>{l.moneyOut ? inr(l.moneyOut) : ""}</td>
                  </tr>
                ))}
                <tr><td style={cell} colSpan={4}><strong>Total</strong></td><td style={{ ...right, fontWeight: 700 }}>{inr(st.moneyIn)}</td><td style={{ ...right, fontWeight: 700 }}>{inr(st.moneyOut)}</td></tr>
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </>
  );
}

export function SpendingAnalysis({ data, from, to, today }: { data: PersonalMoney; from: string; to: string; today: string }) {
  const k = byKind(data.entries, from, to);
  const months = byMonth(data.entries, to.slice(0, 7), 12);
  const share = (a: bigint, t: bigint) => (t === 0n ? "—" : `${((Number(a) * 100) / Number(t)).toFixed(1)}%`);
  const table = (rows: Array<{ label: string; amount: bigint }>, total: bigint) => (
    <table style={{ width: "100%", borderCollapse: "collapse", maxWidth: 520 }}>
      <tbody>
        {rows.map((r) => <tr key={r.label}><td style={cell}>{r.label}</td><td style={right}>{inr(r.amount)}</td><td style={right}>{share(r.amount, total)}</td></tr>)}
        <tr><td style={{ ...cell, fontWeight: 700 }}>Total</td><td style={{ ...right, fontWeight: 700 }}>{inr(total)}</td><td style={right} /></tr>
      </tbody>
    </table>
  );
  return (
    <>
      <PeriodForm tab="analysis" from={from} to={to} today={today} />
      <div style={tiles}>
        <StatTile label="Spent" value={inr(k.spentTotal)} note={`${pretty(from)} to ${pretty(to)}`} />
        <StatTile label="Money in" value={inr(k.incomeTotal)} />
        <StatTile label="Left over" value={inr(k.incomeTotal - k.spentTotal)} note={k.incomeTotal < k.spentTotal ? "Spent more than came in" : undefined} />
      </div>
      <Section title="Spending by kind">
        <div style={{ display: "grid", gap: 24, gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", alignItems: "start" }}>
          <PieChart title="Where the money went" parts={k.spent.map((r) => ({ label: r.label, value: rupees(r.amount) }))} />
          {k.spent.length === 0 ? <p style={muted}>No spending recorded between these dates.</p> : table(k.spent, k.spentTotal)}
        </div>
      </Section>
      <Section title="Money in by kind">
        <div style={{ display: "grid", gap: 24, gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", alignItems: "start" }}>
          <PieChart title="Where the money came from" parts={k.income.map((r) => ({ label: r.label, value: rupees(r.amount) }))} />
          {k.income.length === 0 ? <p style={muted}>No money in recorded between these dates.</p> : table(k.income, k.incomeTotal)}
        </div>
      </Section>
      <Section title={`Month by month (12 months to ${monthWord(to.slice(0, 7))})`}>
        <div style={{ display: "grid", gap: 24, gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))" }}>
          <BarChart title="Spent each month (₹)" points={months.map((m) => ({ label: monthWord(m.month), value: rupees(m.spent) }))} color="#dc2626" />
          <BarChart title="Money in each month (₹)" points={months.map((m) => ({ label: monthWord(m.month), value: rupees(m.income) }))} color="#16a34a" />
        </div>
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 480, marginTop: 12 }}>
            <thead><tr><th style={cell}>Month</th><th style={right}>Spent</th><th style={right}>Money in</th><th style={right}>Left over</th></tr></thead>
            <tbody>{months.map((m) => <tr key={m.month}><td style={cell}>{monthWord(m.month)}</td><td style={right}>{inr(m.spent)}</td><td style={right}>{inr(m.income)}</td><td style={right}>{inr(m.income - m.spent)}</td></tr>)}</tbody>
          </table>
        </div>
        <p style={muted}>Spending is what you entered as Spent (by its kind) and the interest part of EMIs. Card bills, loan repayments, money moved between your accounts and money put into the business are not spending: the purchase itself was counted when you spent it.</p>
      </Section>
    </>
  );
}
