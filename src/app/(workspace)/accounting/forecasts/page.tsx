/**
 * Author: Ravi Shanker Vidapalapati
 * Created (23 Dec 2026, tracker 4.7): Forecasts page. Sales for the next 30 days, how long the money lasts at the
 * recent pace, and items that will run out within 30 days. Each sales forecast shows a plain baseline next to it and
 * how both did on the last 4 weeks, so the owner can judge whether to trust it. Reports permission.
 */
import { Suspense } from "react";
import Link from "next/link";

import { requireAccess } from "@/lib/auth";
import { todayInIndia, inr } from "@/lib/reports/money";
import { loadForecasts } from "@/lib/forecast-data";
import { PageHeader, Section, StatTile, Notice, EmptyState } from "@/components/ui";
import { cell, muted } from "@/lib/ui/styles";

const right: React.CSSProperties = { ...cell, textAlign: "right" };
const pct = (n: number | null) => (n === null ? "—" : `${n}% off`);

async function ForecastsContent() {
  const user = await requireAccess("reports");
  const today = todayInIndia();
  const f = await loadForecasts(user, today);
  const s = f.sales;
  const better = s.accuracy.method !== null && s.accuracy.baseline !== null
    ? (s.accuracy.method <= s.accuracy.baseline ? "weekday" : "baseline") : null;

  return (
    <main style={{ padding: 24, maxWidth: 1000 }}>
      <PageHeader
        title="Forecasts"
        intro="A rough look ahead from your own books. These are estimates from the recent pattern, not promises; festivals, offers and new stock change them."
      />

      <Section title="Sales in the next 30 days">
        {s.next30 === null && s.baseline30 === null ? (
          <EmptyState>Not enough sales history yet. Forecasts start once there are 4 weeks of posted sales.</EmptyState>
        ) : (
          <>
            <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
              <StatTile label="By weekday pattern" value={s.next30 === null ? "—" : inr(s.next30)}
                note="Each day = average of the same weekday in the last 8 weeks" />
              <StatTile label="Plain baseline" value={s.baseline30 === null ? "—" : inr(s.baseline30)}
                note="Last 28 days' daily average × 30" />
            </div>
            <p style={muted}>
              How they did on the last 4 weeks (lower is better): weekday pattern {pct(s.accuracy.method)}, baseline {pct(s.accuracy.baseline)}.
              {better === "weekday" && " The weekday pattern was closer."}
              {better === "baseline" && " The plain baseline was closer, so trust the weekday figure less."}
              {better === null && " Not enough history to test yet."}
            </p>
          </>
        )}
      </Section>

      <Section title="How long the money lasts">
        {f.money.averageDailyChange === null ? (
          <EmptyState>Not enough history yet: the books need at least 14 days of posted entries.</EmptyState>
        ) : (
          <>
            <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
              <StatTile label="Cash and bank now" value={inr(f.money.held)} note="Your own banks and drawers (not investor banks)" />
              <StatTile label="Average change per day" value={inr(f.money.averageDailyChange)} note={`Over the last ${f.money.daysOfHistory} days, opening balances left out`} />
              <StatTile label="Days left at this pace" value={f.money.growing ? "Growing" : String(f.money.days)}
                note={f.money.growing ? "More money comes in than goes out" : "If nothing changes"} />
            </div>
            {!f.money.growing && f.money.days !== null && f.money.days < 30 && (
              <Notice tone="warn">At the recent pace the money runs out in under 30 days. Check <Link href="/accounting/due-to-pay">Due to pay</Link> and dues to collect.</Notice>
            )}
          </>
        )}
      </Section>

      <Section title="Items that will run out within 30 days">
        <p style={muted}>From units sold in the last 30 days (sales less returns) and stock in your places now. {f.sellingItems} items sold in that time.</p>
        {f.runningOut.length === 0 ? (
          <EmptyState>Nothing is set to run out in the next 30 days at the recent pace.</EmptyState>
        ) : (
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead><tr><th style={cell}>Item</th><th style={right}>In stock</th><th style={right}>Sold per day</th><th style={right}>Days left</th></tr></thead>
            <tbody>
              {f.runningOut.map((i) => (
                <tr key={i.variantId}>
                  <td style={cell}>{i.name}</td>
                  <td style={right}>{i.onHand}</td>
                  <td style={right}>{i.perDay}</td>
                  <td style={right}>{i.daysLeft === 0 ? "None left" : i.daysLeft}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p style={muted}><Link href="/accounting/low-stock">Running low list</Link> shows reorder suggestions.</p>
      </Section>
    </main>
  );
}

export default function ForecastsPage() {
  return <Suspense fallback={<main style={{ padding: 24 }}>Loading...</main>}><ForecastsContent /></Suspense>;
}
