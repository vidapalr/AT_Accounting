/**
 * One set of sales figures, used the same way by Insights, the reports, downloads and the assistant (review BI-01).
 * Pure: no database. Amounts are paise (bigint).
 *
 *   Billed           every posted bill dated in the period, as printed (with GST and delivery)
 *   Returns          goods taken back in the period, as refunded (with GST), whatever the bill's date
 *   Net billed       Billed - Returns
 *   Net sales        from the books: sales - discounts - returns, without GST (what Profit uses)
 *   Cost of goods    from the books: cost of what was sold, damaged or lost
 *   Gross margin     Net sales - Cost of goods
 *   Cash collected   money actually received for bills in the period (cash, UPI, bank, card), less refunds paid
 *   Not in books yet bills of the period whose journal is not posted, so Net sales does not include them
 */

export type MetricInput = {
  billed: bigint;
  bills: number;
  returns: bigint;
  booksSales: bigint;
  booksDiscounts: bigint;
  cogs: bigint;
  received: bigint;
  refunded: bigint;
  notInBooks: number;
  notInBooksAmount: bigint;
};

export type MetricSet = MetricInput & {
  netBilled: bigint;
  netSales: bigint;
  grossMargin: bigint;
  /** Gross margin as a percentage of net sales, one decimal; null when there are no net sales. */
  marginPct: number | null;
  cashCollected: bigint;
  averageBill: bigint;
};

export function metricSet(m: MetricInput): MetricSet {
  const netSales = m.booksSales - m.booksDiscounts;
  const grossMargin = netSales - m.cogs;
  return {
    ...m,
    netBilled: m.billed - m.returns,
    netSales,
    grossMargin,
    marginPct: netSales > 0n ? Number((grossMargin * 1000n) / netSales) / 10 : null,
    cashCollected: m.received - m.refunded,
    averageBill: m.bills > 0 ? m.billed / BigInt(m.bills) : 0n,
  };
}

/** Plain names and one-line meanings, shown next to each figure so everyone reads them the same way. */
export const METRIC_WORDS = {
  billed: { name: "Billed", meaning: "Posted bills dated in the period, as printed (with GST)." },
  returns: { name: "Returns", meaning: "Goods taken back in the period, as refunded (with GST)." },
  netBilled: { name: "Net billed", meaning: "Billed less returns." },
  netSales: { name: "Net sales (books)", meaning: "From the books, without GST, after discounts and returns. Profit uses this." },
  cogs: { name: "Cost of goods", meaning: "From the books: what the goods sold cost, plus damaged and lost stock." },
  grossMargin: { name: "Gross margin", meaning: "Net sales less cost of goods." },
  cashCollected: { name: "Cash collected", meaning: "Money received in the period (cash, UPI, bank, card) less refunds paid." },
  notInBooks: { name: "Not in the books yet", meaning: "Bills of the period whose accounting entry is not posted." },
} as const;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const parts = (d: string) => ({ y: Number(d.slice(0, 4)), m: Number(d.slice(5, 7)), d: Number(d.slice(8, 10)) });

/** "1 – 30 Nov 2026", "25 Oct – 23 Nov 2026", "1 Dec 2025 – 30 Nov 2026", or one day "30 Nov 2026". */
export function periodLabel(from: string, to: string): string {
  const a = parts(from);
  const b = parts(to);
  const end = `${b.d} ${MONTHS[b.m - 1]} ${b.y}`;
  if (from === to) return end;
  if (a.y !== b.y) return `${a.d} ${MONTHS[a.m - 1]} ${a.y} – ${end}`;
  if (a.m !== b.m) return `${a.d} ${MONTHS[a.m - 1]} – ${end}`;
  return `${a.d} – ${end}`;
}

/** The period of the same length just before [from, to] (for "compared with"). Dates are YYYY-MM-DD. */
export function previousPeriod(from: string, to: string): { from: string; to: string } {
  const f = Date.UTC(parts(from).y, parts(from).m - 1, parts(from).d);
  const t = Date.UTC(parts(to).y, parts(to).m - 1, parts(to).d);
  const len = Math.round((t - f) / 86400000) + 1;
  const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  return { from: iso(f - len * 86400000), to: iso(f - 86400000) };
}

/** Percentage change, whole number; null when there is nothing to compare with. */
export function changePct(now: bigint, before: bigint): number | null {
  if (before <= 0n) return null;
  return Math.round(Number(((now - before) * 1000n) / before) / 10);
}

export type StockAlertRow = { variantId: number; locationId: number; onhand: number; sold: number; days: number };
export type StockAlert = StockAlertRow & { lastsDays: number | null; reason: "OUT" | "LOW" | "RUNNING_OUT" };

/**
 * Stock alerts for each place separately (one place's stock does not hide another's empty shelf). A row is an
 * item at a place that sold there in the period or still has stock there. Out: nothing left (0 or less) but it sold
 * there in the period.
 * Low: at or under the limit. Running out: lasts about 14 days or fewer at the period's pace.
 */
export function stockAlerts(rows: StockAlertRow[], limit: number, withinDays = 14): StockAlert[] {
  const out: StockAlert[] = [];
  for (const r of rows) {
    const perDay = r.days > 0 ? r.sold / r.days : 0;
    const lastsDays = perDay > 0 ? Math.max(0, r.onhand) / perDay : null;
    const reason = r.onhand <= 0 ? "OUT" : r.onhand <= limit ? "LOW" : lastsDays !== null && lastsDays <= withinDays ? "RUNNING_OUT" : null;
    if (reason && (r.sold > 0 || r.onhand > 0)) out.push({ ...r, lastsDays, reason });
  }
  const rank = { OUT: 0, LOW: 1, RUNNING_OUT: 2 } as const;
  return out.sort((a, b) => rank[a.reason] - rank[b.reason] || (a.lastsDays ?? 1e9) - (b.lastsDays ?? 1e9) || b.sold - a.sold);
}
