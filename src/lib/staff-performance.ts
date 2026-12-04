/**
 * Staff performance and awards (tracker 1.25 phase D; owner decisions D4-D6, 2 Dec 2026). Pure, money in paise.
 *
 * Credit for a bill: the person who sold it, or half each with a helper (the odd paisa to the seller). A bill sold by
 * the owner counts for nobody, but a staff helper on it still gets their half. Returns take credit back from the same
 * people in the same shares, in the period the goods come back. Drafts, estimates and cancelled bills never count.
 * Net sales = bill value without delivery, late discounts and GST, less returns. Margin = net sales less item cost.
 * Cost = salary and the employer's PF/ESI from pay slips; a month with no pay slip yet uses the salary on record
 * (marked "estimated"; the current month only up to today). ROI = net sales / cost, shown beside margin / cost.
 */

export type PeriodKind = "MONTH" | "QUARTER" | "HALF" | "YEAR";
export type Period = { kind: PeriodKind; from: string; to: string; label: string; key: string };

const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);
const monthEnd = (y: number, m: number) => iso(y, m + 1, 0);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** The financial year (April to March) a date falls in: 2026-12-04 -> 2026 (FY 2026-27). */
export function fyOf(date: string): number {
  const y = Number(date.slice(0, 4)), m = Number(date.slice(5, 7));
  return m >= 4 ? y : y - 1;
}

/**
 * A period from its key: "M-2026-12" (month), "Q-2026-3" (3rd quarter of FY 2026-27 = Oct-Dec 2026),
 * "H-2026-1" (Apr-Sep 2026), "Y-2026" (Apr 2026 - Mar 2027). Null for a key that does not read.
 */
export function periodFromKey(key: string): Period | null {
  let m = key.match(/^M-(\d{4})-(\d{2})$/);
  if (m) {
    const y = Number(m[1]), mo = Number(m[2]);
    if (mo < 1 || mo > 12) return null;
    return { kind: "MONTH", from: iso(y, mo, 1), to: monthEnd(y, mo), label: `${MONTHS[mo - 1]} ${y}`, key };
  }
  m = key.match(/^Q-(\d{4})-([1-4])$/);
  if (m) {
    const fy = Number(m[1]), q = Number(m[2]);
    const startMonth = 4 + (q - 1) * 3; // 4, 7, 10, 13
    const y = fy + (startMonth > 12 ? 1 : 0), mo = ((startMonth - 1) % 12) + 1;
    const endY = fy + (startMonth + 2 > 12 ? 1 : 0), endMo = ((startMonth + 1) % 12) + 1;
    return { kind: "QUARTER", from: iso(y, mo, 1), to: monthEnd(endY, endMo), label: `Q${q} ${fy}-${String(fy + 1).slice(2)} (${MONTHS[mo - 1]}-${MONTHS[endMo - 1]})`, key };
  }
  m = key.match(/^H-(\d{4})-([12])$/);
  if (m) {
    const fy = Number(m[1]), h = Number(m[2]);
    return h === 1
      ? { kind: "HALF", from: iso(fy, 4, 1), to: monthEnd(fy, 9), label: `First half ${fy}-${String(fy + 1).slice(2)} (Apr-Sep)`, key }
      : { kind: "HALF", from: iso(fy, 10, 1), to: monthEnd(fy + 1, 3), label: `Second half ${fy}-${String(fy + 1).slice(2)} (Oct-Mar)`, key };
  }
  m = key.match(/^Y-(\d{4})$/);
  if (m) {
    const fy = Number(m[1]);
    return { kind: "YEAR", from: iso(fy, 4, 1), to: monthEnd(fy + 1, 3), label: `Year ${fy}-${String(fy + 1).slice(2)}`, key };
  }
  return null;
}

/** The period of a kind that contains a date. */
export function periodContaining(kind: PeriodKind, date: string): Period {
  const y = Number(date.slice(0, 4)), mo = Number(date.slice(5, 7)), fy = fyOf(date);
  const fyMonth = ((mo - 4 + 12) % 12) + 1; // April = 1
  const key = kind === "MONTH" ? `M-${y}-${String(mo).padStart(2, "0")}`
    : kind === "QUARTER" ? `Q-${fy}-${Math.ceil(fyMonth / 3)}`
    : kind === "HALF" ? `H-${fy}-${fyMonth <= 6 ? 1 : 2}`
    : `Y-${fy}`;
  return periodFromKey(key)!;
}

/** The period just before (same kind and length), for "Most improved". */
export function previousPeriod(p: Period): Period {
  const d = new Date(`${p.from}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return periodContaining(p.kind, d.toISOString().slice(0, 10));
}

/** The months (YYYY-MM) a period covers. */
export function monthsOf(p: Period): string[] {
  const out: string[] = [];
  let y = Number(p.from.slice(0, 4)), m = Number(p.from.slice(5, 7));
  while (`${y}-${String(m).padStart(2, "0")}` <= p.to.slice(0, 7)) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m += 1; if (m > 12) { m = 1; y += 1; }
  }
  return out;
}

export type Bill = { saleId: number; branchId: number; customerKey: string | null; sellerId: number | null; helperId: number | null; valuePaise: bigint; costPaise: bigint; costMissing: boolean };
export type Return = { saleId: number; valuePaise: bigint; costPaise: bigint };

/** Who gets what share of a bill: [[employeeId, numerator]] out of 2. */
export function creditShares(sellerId: number | null, helperId: number | null): Array<[number, 1n | 2n]> {
  if (sellerId !== null && helperId !== null && helperId !== sellerId) return [[sellerId, 1n], [helperId, 1n]];
  if (sellerId !== null) return [[sellerId, 2n]];
  if (helperId !== null) return [[helperId, 1n]]; // owner sold it: the helper keeps their half
  return [];
}

/** Half of an amount with the odd paisa going to the first person (the seller). */
function share(amount: bigint, part: 1n | 2n, first: boolean): bigint {
  if (part === 2n) return amount;
  const half = amount / 2n;
  return first ? amount - half : half;
}

export type Score = {
  employeeId: number; bills: number; netSales: bigint; margin: bigint; costMissing: boolean;
  customers: number; repeatCustomers: number;
};

/** Each person's credited sales, margin, bills and customers for the period. */
export function scoreStaff(bills: Bill[], returns: Return[], billById: Map<number, Bill>): Map<number, Score> {
  const out = new Map<number, Score>();
  const custCount = new Map<number, Map<string, number>>();
  const get = (id: number) => {
    let s = out.get(id);
    if (!s) { s = { employeeId: id, bills: 0, netSales: 0n, margin: 0n, costMissing: false, customers: 0, repeatCustomers: 0 }; out.set(id, s); }
    return s;
  };
  for (const b of bills) {
    creditShares(b.sellerId, b.helperId).forEach(([id, part], i) => {
      const s = get(id);
      s.bills += 1;
      s.netSales += share(b.valuePaise, part, i === 0);
      s.margin += share(b.valuePaise - b.costPaise, part, i === 0);
      s.costMissing ||= b.costMissing;
      if (b.customerKey) {
        const m = custCount.get(id) ?? new Map<string, number>();
        m.set(b.customerKey, (m.get(b.customerKey) ?? 0) + 1);
        custCount.set(id, m);
      }
    });
  }
  for (const r of returns) {
    const b = billById.get(r.saleId);
    if (!b) continue;
    creditShares(b.sellerId, b.helperId).forEach(([id, part], i) => {
      const s = get(id);
      s.netSales -= share(r.valuePaise, part, i === 0);
      s.margin -= share(r.valuePaise - r.costPaise, part, i === 0);
    });
  }
  for (const [id, m] of custCount) {
    const s = get(id);
    s.customers = m.size;
    s.repeatCustomers = [...m.values()].filter((n) => n >= 2).length;
  }
  return out;
}

/** Net sales per branch (every bill, the owner's too), less returns. */
export function branchSales(bills: Bill[], returns: Return[], billById: Map<number, Bill>): Map<number, { netSales: bigint; margin: bigint }> {
  const out = new Map<number, { netSales: bigint; margin: bigint }>();
  const add = (branchId: number, sales: bigint, margin: bigint) => {
    const v = out.get(branchId) ?? { netSales: 0n, margin: 0n };
    v.netSales += sales; v.margin += margin; out.set(branchId, v);
  };
  for (const b of bills) add(b.branchId, b.valuePaise, b.valuePaise - b.costPaise);
  for (const r of returns) { const b = billById.get(r.saleId); if (b) add(b.branchId, -r.valuePaise, -(r.valuePaise - r.costPaise)); }
  return out;
}

/** a / b as a number with 2 decimals, null when b is not positive (no cost yet means no ROI, not "infinite"). */
export function ratio(a: bigint, b: bigint): number | null {
  if (b <= 0n) return null;
  return Number((a * 100n) / b) / 100;
}

/** Growth from the previous period in percent; null when the previous period was too small to compare. */
export function growthPct(now: bigint, before: bigint, minBase: bigint): number | null {
  if (before < minBase || before <= 0n) return null;
  return Number(((now - before) * 10000n) / before) / 100;
}

export type Attendance = { present: number; half: number; absent: number; leave: number; recorded: number };

export type PersonRow = {
  employeeId: number; name: string; branchId: number | null; active: boolean;
  score: Score; cost: bigint; costEstimated: boolean; target: bigint | null; attendance: Attendance; previousNetSales: bigint;
};

export const AWARDS = [
  { key: "BEST_PERFORMER", title: "Best Performer", why: "Highest net sales" },
  { key: "TARGET_ACHIEVER", title: "Target Achiever", why: "Highest share of the sales target, at least 100%" },
  { key: "MARGIN_STAR", title: "Margin Star", why: "Highest margin earned" },
  { key: "MOST_IMPROVED", title: "Most Improved", why: "Biggest growth in net sales over the period before" },
  { key: "PERFECT_ATTENDANCE", title: "Perfect Attendance", why: "No absent day and no leave, attendance kept for the whole period" },
  { key: "CUSTOMER_FAVOURITE", title: "Customer Favourite", why: "Most customers who came back and bought again" },
  { key: "BEST_BRANCH", title: "Best Branch", why: "Highest net sales for every rupee of staff cost" },
] as const;
export type AwardKey = (typeof AWARDS)[number]["key"];

export type Winner = { key: AwardKey; names: string[]; ids: number[]; figure: string; note?: string };

/** Minimum sales in the period before for "Most improved" (a tiny base would make any growth look huge). */
export const MOST_IMPROVED_MIN_BASE = 1000000n; // Rs 10,000
/** Share of the period's days (up to today) that must have attendance kept for "Perfect attendance". */
export const ATTENDANCE_KEPT_SHARE = 0.8;

const rupee = (p: bigint) => `₹${(Number(p) / 100).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;

/** Everyone tied at the top of a measure (null measures and non-positive ones do not take part). */
function top<T>(rows: T[], measure: (r: T) => number | null): T[] {
  const scored = rows.map((r) => ({ r, v: measure(r) })).filter((x): x is { r: T; v: number } => x.v !== null && x.v > 0);
  if (scored.length === 0) return [];
  const best = Math.max(...scored.map((x) => x.v));
  return scored.filter((x) => x.v === best).map((x) => x.r);
}

/**
 * The award winners of a period. Ties share an award. An award nobody qualifies for says why instead.
 * `daysElapsed`: days of the period up to today (the whole period once it is over).
 */
export function awardWinners(people: PersonRow[], branches: Array<{ id: number; name: string; netSales: bigint; cost: bigint }>, daysElapsed: number): Winner[] {
  const staff = people.filter((p) => p.score.bills > 0 || p.attendance.recorded > 0);
  const named = (rows: PersonRow[]) => ({ names: rows.map((r) => r.name), ids: rows.map((r) => r.employeeId) });
  const out: Winner[] = [];

  const best = top(staff, (p) => Number(p.score.netSales));
  out.push(best.length ? { key: "BEST_PERFORMER", ...named(best), figure: `${rupee(best[0].score.netSales)} net sales` } : { key: "BEST_PERFORMER", names: [], ids: [], figure: "", note: "No staff sales in this period." });

  const achieved = (p: PersonRow) => (p.target && p.target > 0n ? Number((p.score.netSales * 10000n) / p.target) / 100 : null);
  const targetTop = top(staff.filter((p) => (achieved(p) ?? 0) >= 100), achieved);
  out.push(targetTop.length ? { key: "TARGET_ACHIEVER", ...named(targetTop), figure: `${achieved(targetTop[0])}% of target` }
    : { key: "TARGET_ACHIEVER", names: [], ids: [], figure: "", note: staff.some((p) => p.target) ? "Nobody reached 100% of their target." : "No targets were set for this period." });

  const marginTop = top(staff, (p) => Number(p.score.margin));
  out.push(marginTop.length ? { key: "MARGIN_STAR", ...named(marginTop), figure: `${rupee(marginTop[0].score.margin)} margin` } : { key: "MARGIN_STAR", names: [], ids: [], figure: "", note: "No margin earned by staff in this period." });

  const growth = (p: PersonRow) => { const g = growthPct(p.score.netSales, p.previousNetSales, MOST_IMPROVED_MIN_BASE); return g !== null && g > 0 ? g : null; };
  const improvedTop = top(staff, growth);
  out.push(improvedTop.length ? { key: "MOST_IMPROVED", ...named(improvedTop), figure: `${growth(improvedTop[0])}% more than the period before` }
    : { key: "MOST_IMPROVED", names: [], ids: [], figure: "", note: "Nobody grew from a base of at least ₹10,000 in the period before." });

  const needDays = Math.ceil(daysElapsed * ATTENDANCE_KEPT_SHARE);
  const perfect = people.filter((p) => p.active && p.attendance.absent === 0 && p.attendance.leave === 0 && p.attendance.half === 0 && p.attendance.recorded >= needDays && p.attendance.present > 0);
  out.push(perfect.length ? { key: "PERFECT_ATTENDANCE", ...named(perfect), figure: "No absence, no leave" } : { key: "PERFECT_ATTENDANCE", names: [], ids: [], figure: "", note: "Nobody had a full record without absence or leave." });

  const favTop = top(staff, (p) => p.score.repeatCustomers * 10000 + p.score.customers);
  out.push(favTop.length && favTop[0].score.repeatCustomers > 0 ? { key: "CUSTOMER_FAVOURITE", ...named(favTop), figure: `${favTop[0].score.repeatCustomers} customers came back` }
    : { key: "CUSTOMER_FAVOURITE", names: [], ids: [], figure: "", note: "No customer bought twice from the same staff member in this period." });

  const branchRoi = (b: { netSales: bigint; cost: bigint }) => ratio(b.netSales, b.cost);
  const branchTop = top(branches, branchRoi);
  out.push(branchTop.length ? { key: "BEST_BRANCH", names: branchTop.map((b) => b.name), ids: branchTop.map((b) => b.id), figure: `₹${branchRoi(branchTop[0])} of sales for every ₹1 of staff cost` }
    : { key: "BEST_BRANCH", names: [], ids: [], figure: "", note: "No branch had both sales and staff cost in this period." });
  return out;
}

/** The latest periods of a kind up to today, newest first (for the period chooser). */
export function recentPeriods(kind: PeriodKind, today: string, count: number): Period[] {
  const out: Period[] = [];
  let p = periodContaining(kind, today);
  for (let i = 0; i < count; i += 1) { out.push(p); p = previousPeriod(p); }
  return out;
}

/** Plain money for screens and slides: Rs 1,23,456 (no paise). */
export const rupeesShort = (p: bigint) => `₹${(Number(p) / 100).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
