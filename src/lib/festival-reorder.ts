/**
 * Author: Ravi Shanker Vidapalapati
 * Created (23 Dec 2026, tracker 4.5): festival-aware reorder suggestions. Pure (no database), so every number can be
 * checked by hand and the page can show the assumptions behind each suggestion.
 *
 * For a festival coming up, the "same festival last year" is the owner's entry with the same name that started 300 to
 * 400 days earlier (festivals move with the calendar). With no such entry, the same dates one year back are used and
 * the page says so. For each item:
 *   - pace now: units sold (less returns) in the last 30 days / 30;
 *   - last year: units sold per day during the festival, and per day in the 30 days before it;
 *   - lift = festival pace / pace before (how much busier the festival was), shown to the owner;
 *   - festival pace this year = pace now × lift; when either pace last year or now is missing, last year's festival
 *     pace is used as it is (said on the row);
 *   - needed = pace now × days until the festival + festival pace × festival days; suggest = needed − in stock,
 *     rounded up; nothing when stock already covers it. Items that did not sell in last year's festival get nothing
 *     (no history is not a reason to buy).
 */

export type Festival = { id: number; name: string; startsOn: string; endsOn: string };

export function addDays(iso: string, n: number): string {
  const t = new Date(`${iso}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);

/** Problems with a festival the owner is saving (empty = fine). */
export function festivalProblems(f: { name: string; startsOn: string; endsOn: string }, today: string): string[] {
  const out: string[] = [];
  const real = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;
  if (!f.name.trim()) out.push("Give the festival a name.");
  if (f.name.trim().length > 80) out.push("Keep the name under 80 letters.");
  if (!real(f.startsOn) || !real(f.endsOn)) out.push("Give a real start and end date.");
  else {
    if (f.endsOn < f.startsOn) out.push("The end date is before the start date.");
    else if (daysBetween(f.startsOn, f.endsOn) > 60) out.push("A festival or season can be at most 61 days long.");
    if (f.startsOn < addDays(today, -800) || f.startsOn > addDays(today, 800)) out.push("Dates must be within about two years of today.");
  }
  return out;
}

/** Last year's window for a festival: the same name 300–400 days earlier, else the same dates one year back. */
export function lastYearWindow(f: Festival, all: Festival[]): { startsOn: string; endsOn: string; fromList: boolean } {
  const key = f.name.trim().toLowerCase();
  const match = all
    .filter((o) => o.id !== f.id && o.name.trim().toLowerCase() === key)
    .map((o) => ({ o, gap: daysBetween(o.startsOn, f.startsOn) }))
    .filter((x) => x.gap >= 300 && x.gap <= 400)
    .sort((a, b) => Math.abs(a.gap - 365) - Math.abs(b.gap - 365))[0];
  if (match) return { startsOn: match.o.startsOn, endsOn: match.o.endsOn, fromList: true };
  const back = (d: string) => `${Number(d.slice(0, 4)) - 1}${d.slice(4) === "-02-29" ? "-02-28" : d.slice(4)}`;
  return { startsOn: back(f.startsOn), endsOn: back(f.endsOn), fromList: false };
}

export type ItemHistory = {
  variantId: number; name: string; onHand: number;
  soldLast30: number;          // now, last 30 days
  soldInFestival: number;      // last year, during the festival window
  soldBeforeFestival: number;  // last year, 30 days before the window
};

export type Suggestion = ItemHistory & {
  paceNow: number; festivalPaceLastYear: number; paceBeforeLastYear: number;
  lift: number | null; festivalPace: number; needed: number; suggest: number; basis: string;
};

const r2 = (n: number) => Math.round(n * 100) / 100;

export function festivalSuggestions(items: ItemHistory[], festivalDays: number, daysUntil: number): Suggestion[] {
  const out: Suggestion[] = [];
  for (const it of items) {
    if (it.soldInFestival <= 0 || festivalDays <= 0) continue;
    const paceNow = Math.max(0, it.soldLast30) / 30;
    const festLast = it.soldInFestival / festivalDays;
    const beforeLast = Math.max(0, it.soldBeforeFestival) / 30;
    const lift = beforeLast > 0 ? festLast / beforeLast : null;
    const useLift = lift !== null && paceNow > 0;
    const festivalPace = useLift ? paceNow * (lift as number) : festLast;
    const until = Math.max(0, daysUntil);
    const needed = paceNow * until + festivalPace * festivalDays;
    const suggest = Math.max(0, Math.ceil(needed - Math.max(0, it.onHand) - 1e-9));
    const basis = useLift
      ? `Sells ${r2(paceNow)} a day now; last year the festival sold ${r2(lift as number)} times the month before.`
      : lift === null
        ? `Did not sell in the month before last year's festival; using last year's festival pace of ${r2(festLast)} a day.`
        : `Not selling now; using last year's festival pace of ${r2(festLast)} a day.`;
    out.push({ ...it, paceNow: r2(paceNow), festivalPaceLastYear: r2(festLast), paceBeforeLastYear: r2(beforeLast),
      lift: lift === null ? null : r2(lift), festivalPace: r2(festivalPace), needed: Math.ceil(needed - 1e-9), suggest, basis });
  }
  return out.filter((s) => s.suggest > 0).sort((a, b) => b.suggest - a.suggest || a.name.localeCompare(b.name));
}
