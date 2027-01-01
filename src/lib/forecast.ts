/**
 * Author: Ravi Shanker Vidapalapati
 * Created (23 Dec 2026, tracker 4.7, owner 23 Dec 15:54 "complete all other tasks"): forecasts of sales, how long the
 * money lasts, and items running out. Pure (no database) and simple on purpose, so the owner can see why a figure is
 * what it is, and every forecast is compared with a plain baseline and with how both did on the last 4 weeks.
 *
 * - Sales: each future day is the average of the same weekday over the last 8 weeks (Sundays like Sundays). Baseline:
 *   the plain daily average of the last 28 days. Accuracy: both methods forecast the last 28 days from the days before
 *   them; the error is the total gap divided by the total actual sales (0% is perfect).
 * - Money: the average daily change of cash and bank over the last 90 complete days (fewer when the books are younger);
 *   when it falls, the days left are the money now divided by the average fall; growing or steady has no end date.
 * - Items: units sold in the last 30 complete days give a daily rate; days left = units on hand now / daily rate.
 * - Every figure stops at one date (yesterday, the last complete day; stock on hand at today): nothing dated later
 *   counts (review D35-04).
 * Money in paise (bigint); missing history is said, never taken as zero sales.
 */

export type DayValue = { date: string; value: bigint };

export function addDays(iso: string, days: number): string {
  const t = new Date(`${iso}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + days);
  return t.toISOString().slice(0, 10);
}

/** Same-weekday average over the 8 weeks before `from`, for `days` days from `from`. Null when less than 4 weeks of
 * history are there for that weekday (not enough to say). */
export function weekdayForecast(history: DayValue[], from: string, days: number): Array<{ date: string; value: bigint | null }> {
  const byDate = new Map(history.map((h) => [h.date, h.value]));
  const out: Array<{ date: string; value: bigint | null }> = [];
  for (let i = 0; i < days; i++) {
    const date = addDays(from, i);
    const samples: bigint[] = [];
    for (let w = 1; w <= 8; w++) {
      // the same weekday, w weeks before the forecast's first week (never a day inside the forecast)
      const back = addDays(date, -7 * (w + Math.floor(i / 7)));
      if (back < from && byDate.has(back)) samples.push(byDate.get(back) as bigint);
    }
    out.push({ date, value: samples.length >= 4 ? samples.reduce((a, b) => a + b, 0n) / BigInt(samples.length) : null });
  }
  return out;
}

/** Plain daily average of the 28 days before `from`; null with fewer than 28 days of history. */
export function baselineDaily(history: DayValue[], from: string): bigint | null {
  const window = history.filter((h) => h.date < from && h.date >= addDays(from, -28));
  return window.length < 28 ? null : window.reduce((a, b) => a + b.value, 0n) / 28n;
}

/** Error of a forecast against what happened: total gap / total actual, as a percentage with one decimal; null when
 * nothing was sold (a percentage of nothing means nothing) or a day had no forecast. */
export function errorPercent(actual: bigint[], forecast: Array<bigint | null>): number | null {
  if (forecast.some((f) => f === null)) return null;
  const total = actual.reduce((a, b) => a + b, 0n);
  if (total <= 0n) return null;
  const gap = actual.reduce((a, v, i) => a + (v > (forecast[i] as bigint) ? v - (forecast[i] as bigint) : (forecast[i] as bigint) - v), 0n);
  return Number((gap * 1000n) / total) / 10;
}

export type SalesForecast = {
  next30: bigint | null; baseline30: bigint | null;
  daily: Array<{ date: string; value: bigint | null }>;
  /** How each method did on the last 28 days (lower is better); null when not enough history. */
  accuracy: { method: number | null; baseline: number | null };
};

/** `lastDay` is the last complete day of history (D35-04: yesterday on the page); the forecast starts the day after. */
export function salesForecast(history: DayValue[], lastDay: string): SalesForecast {
  const tomorrow = addDays(lastDay, 1);
  const daily = weekdayForecast(history, tomorrow, 30);
  const base = baselineDaily(history, tomorrow);
  const next30 = daily.some((d) => d.value === null) ? null : daily.reduce((a, d) => a + (d.value as bigint), 0n);
  // Backtest: stand 28 days back and forecast the 28 days that then happened.
  const testFrom = addDays(lastDay, -27);
  const actual = Array.from({ length: 28 }, (_, i) => history.find((h) => h.date === addDays(testFrom, i))?.value ?? 0n);
  const before = history.filter((h) => h.date < testFrom);
  const tested = weekdayForecast(before, testFrom, 28).map((d) => d.value);
  const testBase = baselineDaily(before, testFrom);
  return {
    next30, baseline30: base === null ? null : base * 30n, daily,
    accuracy: { method: errorPercent(actual, tested), baseline: testBase === null ? null : errorPercent(actual, actual.map(() => testBase)) },
  };
}

/**
 * Change (1 Jan 2027, review D35-04), Ravi Shanker Vidapalapati. Before: an average change of zero or more was
 * "growing", so no money and no movement read "more comes in than goes out"; the pace included today (a day not yet
 * over). Now: four states, and the pace is over complete days only (up to `lastDay`, yesterday on the page):
 * GROWING (the average is above zero), STEADY (exactly zero: no change either way), FALLING (below zero, with the days
 * left; 0 when there is no money now), and no pace (under 14 days of books: not enough to say, never zero).
 */
export type RunwayState = "GROWING" | "STEADY" | "FALLING";
export type Runway = { held: bigint; averageDailyChange: bigint | null; days: number | null; state: RunwayState | null; daysOfHistory: number; lastDay: string };

/** How long the money lasts at the recent pace. `changes` are each day's net change of cash and bank (opening
 * balances left out); `historyDays` is how many complete days the books go back to `lastDay` (at most 90 are used).
 * With under 14 days there is not enough to say (null pace), rather than a pace that pretends missing days were quiet. */
export function moneyRunway(held: bigint, changes: DayValue[], lastDay: string, historyDays = 90): Runway {
  const daysOfHistory = Math.min(90, Math.max(0, Math.floor(historyDays)));
  if (daysOfHistory < 14) return { held, averageDailyChange: null, days: null, state: null, daysOfHistory, lastDay };
  const from = addDays(lastDay, -(daysOfHistory - 1));
  const window = changes.filter((c) => c.date >= from && c.date <= lastDay);
  const avg = window.reduce((a, c) => a + c.value, 0n) / BigInt(daysOfHistory);
  if (avg > 0n) return { held, averageDailyChange: avg, days: null, state: "GROWING", daysOfHistory, lastDay };
  if (avg === 0n) return { held, averageDailyChange: avg, days: null, state: "STEADY", daysOfHistory, lastDay };
  return { held, averageDailyChange: avg, days: held <= 0n ? 0 : Number(held / -avg), state: "FALLING", daysOfHistory, lastDay };
}

export type ItemCover = { variantId: number; name: string; onHand: number; soldLast30: number; perDay: number; daysLeft: number | null };

/** Days of stock left for each item at the last 30 days' pace; items not selling have no end date (null). Sorted with
 * the soonest to run out first. */
export function itemsCover(items: Array<{ variantId: number; name: string; onHand: number; soldLast30: number }>): ItemCover[] {
  return items.map((it) => {
    const perDay = it.soldLast30 > 0 ? it.soldLast30 / 30 : 0;
    const daysLeft = perDay > 0 ? Math.max(0, Math.floor(it.onHand / perDay)) : null;
    return { ...it, perDay: Math.round(perDay * 100) / 100, daysLeft };
  }).sort((a, b) => (a.daysLeft ?? Infinity) - (b.daysLeft ?? Infinity) || a.name.localeCompare(b.name));
}
