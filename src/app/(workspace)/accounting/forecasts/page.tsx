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
              {/* Change (1 Jan 2027, review D35-04), Ravi Shanker Vidapalapati: says the one cut-off date used. */}
              From today for 30 days, using complete days up to {f.lastDay} (today&rsquo;s sales so far are not counted yet).
              {" "}How they did on the last 4 weeks (lower is better): weekday pattern {pct(s.accuracy.method)}, baseline {pct(s.accuracy.baseline)}.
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
              <StatTile label="Average change per day" value={inr(f.money.averageDailyChange)} note={`Over the ${f.money.daysOfHistory} complete days to ${f.money.lastDay}, opening balances left out`} />
              {/* Change (1 Jan 2027, review D35-04), Ravi Shanker Vidapalapati: Before: zero change (even with no money)
                * read "Growing · More money comes in than goes out". Now: growing, steady, or the days left. */}
              <StatTile label="Days left at this pace"
                value={f.money.state === "GROWING" ? "Growing" : f.money.state === "STEADY" ? "Steady" : String(f.money.days)}
                note={f.money.state === "GROWING" ? "More money came in than went out" : f.money.state === "STEADY" ? "As much came in as went out" : f.money.held <= 0n ? "No money in cash and bank now" : "If nothing changes"} />
            </div>
            {f.money.state === "FALLING" && f.money.days !== null && f.money.days < 30 && (
              <Notice tone="warn">{f.money.days === 0 ? "There is no money in cash and bank now, and more goes out than comes in." : "At the recent pace the money runs out in under 30 days."} Check <Link href="/accounting/due-to-pay">Due to pay</Link> and dues to collect.</Notice>
            )}
            {f.money.state === "STEADY" && f.money.held <= 0n && (
              <Notice tone="warn">No money in cash and bank now, and nothing coming in. Check <Link href="/accounting/due-to-pay">Due to pay</Link> and dues to collect.</Notice>
            )}
            <p style={muted}>An estimate from the past pace, not the books: bills still to pay and money still to collect are not in it (see Due to pay and the customer dues).</p>
          </>
        )}
      </Section>

      <Section title="Items that will run out within 30 days">
        <p style={muted}>From units sold in the last 30 complete days (sales less returns) and stock in your places now (nothing dated later counts). {f.sellingItems} items sold in that time.</p>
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
