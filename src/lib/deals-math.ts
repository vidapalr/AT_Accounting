export const OPEN_STAGES = ["ENQUIRY", "QUOTED", "NEGOTIATING"] as const;
export const STAGES = [...OPEN_STAGES, "WON", "LOST"] as const;
export type Stage = (typeof STAGES)[number];
export const STAGE_LABEL: Record<Stage, string> = {
  ENQUIRY: "Enquiry", QUOTED: "Quote given", NEGOTIATING: "Bargaining", WON: "Won", LOST: "Lost",
};

export function isStage(v: unknown): v is Stage {
  return (STAGES as readonly string[]).includes(String(v));
}

/** The next and previous open stage, for the arrow buttons. */
export function neighbour(stage: Stage, dir: 1 | -1): Stage | null {
  const i = (OPEN_STAGES as readonly string[]).indexOf(stage);
  if (i < 0) return null;
  return OPEN_STAGES[i + dir] ?? null;
}

export type DealLite = { stage: string; valuePaise: bigint };

/** Value and count per stage, for the column heads. */
export function stageTotals(deals: DealLite[]): Record<Stage, { count: number; valuePaise: bigint }> {
  const out = Object.fromEntries(STAGES.map((s) => [s, { count: 0, valuePaise: 0n }])) as Record<Stage, { count: number; valuePaise: bigint }>;
  for (const d of deals) if (isStage(d.stage)) { out[d.stage].count++; out[d.stage].valuePaise += d.valuePaise; }
  return out;
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (14 Dec 2026, tracker 1.55, review 10): totals from the database's own per-stage count and sum, so the
 * pipeline value, the number of deals and the win rate cover every deal, not only the 400 cards shown.
 * Before: the totals were added up from the first 400 rows (401 deals of ₹1,000 showed ₹4,00,000).
 */
export function totalsFromGroups(groups: Array<{ stage: string; count: number; valuePaise: bigint }>): Record<Stage, { count: number; valuePaise: bigint }> {
  const out = Object.fromEntries(STAGES.map((s) => [s, { count: 0, valuePaise: 0n }])) as Record<Stage, { count: number; valuePaise: bigint }>;
  for (const g of groups) if (isStage(g.stage)) { out[g.stage].count += g.count; out[g.stage].valuePaise += g.valuePaise; }
  return out;
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (14 Dec 2026, tracker 1.59 part 2, review 3.4 on D4-01): the "closed in the last 90 days" window, worked
 * out from India's business date by the app. Before: the database's CURDATE() (its own clock, UTC on most hosts),
 * so between midnight and 5:30 am IST the window was a day behind the date the deal was closed on; future-dated
 * closures were not left out. Now: from = today - 89 days, to = today (90 dates, today included); the query uses
 * closed_on BETWEEN from AND to. Pure (no clock): pass today.
 */
export function closedWindow(todayIso: string): { from: string; to: string } {
  const d = new Date(`${todayIso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 89);
  return { from: d.toISOString().slice(0, 10), to: todayIso };
}

/** Won share of closed deals, as a whole percent, or null when nothing is closed yet. */
export function winRate(won: number, lost: number): number | null {
  const closed = won + lost;
  return closed === 0 ? null : Math.round((won / closed) * 100);
}
