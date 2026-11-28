/**
 * Morning briefing extras (pure): is yesterday unusual against the usual day? Used by the morning digest.
 */
export function unusualDay(yesterday: number, recentDays: number[]): string | null {
  const days = recentDays.filter((n) => Number.isFinite(n));
  if (days.length < 7) return null;
  const avg = days.reduce((s, n) => s + n, 0) / days.length;
  if (avg <= 0) return null;
  const ratio = yesterday / avg;
  const pct = Math.round(Math.abs(ratio - 1) * 100);
  if (ratio <= 0.5) return `Sales were ${pct}% below a usual day.`;
  if (ratio >= 1.5) return `Sales were ${pct}% above a usual day.`;
  return null;
}
