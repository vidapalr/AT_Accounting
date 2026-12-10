/**
 * Monthly bank pack (tracker 1.45, owner 9 Dec 2026): what the bank asks for every month once the overdraft (OD)
 * runs: sales, purchases, stock at cost, profit, balance sheet and the drawing power. Pure: no database, so the
 * page, the Excel copy, the email and the tests all use the same rules.
 *
 * Drawing power (the usual bank stock statement):
 *   paid stock      = stock at cost − money owed to suppliers (never below zero)
 *   from stock      = paid stock × (100 − stock margin %)
 *   good debts      = money customers owe, less what is older than the bank's day limit (usually 90 days)
 *   from debts      = good debts × (100 − debtors margin %)
 *   drawing power   = from stock + from debts
 *   can draw        = the smaller of drawing power and the OD limit
 * Stock is always at cost (owner decision 9 Dec 2026): a raised figure is never used here.
 */

export type BankTerms = {
  /** OD limit sanctioned, in paise; null when not set yet. */
  limitPaise: bigint | null;
  stockMarginPct: number;
  debtorMarginPct: number;
  /** Debts older than this many days do not count. 0 = debts do not count at all. */
  debtorDays: number;
};

/** Settings that hold the bank's terms (Reports > Monthly bank pack > Bank terms). */
export const TERM_KEYS = ["bank_od_limit", "bank_stock_margin_pct", "bank_debtor_margin_pct", "bank_debtor_days"];

/** 250000000n -> "2500000"; 12345n -> "123.45" (plain, for saving and for a form field). */
export function paiseToText(p: bigint): string {
  const r = p / 100n;
  const c = p % 100n;
  return c === 0n ? String(r) : `${r}.${String(c < 0n ? -c : c).padStart(2, "0")}`;
}

export const DEFAULT_TERMS: BankTerms = { limitPaise: null, stockMarginPct: 25, debtorMarginPct: 40, debtorDays: 90 };

export type MonthFigures = {
  month: string; // YYYY-MM
  from: string;
  to: string;
  /** True when the month is not over yet: figures are up to today. */
  partial: boolean;
  sales: bigint; // net sales (after discounts and returns)
  returns: bigint;
  purchases: bigint; // goods received at cost
  purchaseBills: number;
  costOfGoods: bigint;
  gross: bigint;
  runningExpenses: bigint;
  operating: bigint;
  setupCosts: bigint;
  net: bigint;
  openingStock: bigint; // at cost, end of the month before
  closingStock: bigint; // at cost, end of this month (from stock movements)
  stockInBooks: bigint; // stock account in the books at the end of the month
  minusItems: number; // items below zero (left out of stock)
  debtors: bigint; // money customers owe (books)
  debtorsOld: bigint; // part older than the day limit (worked out from bills)
  creditors: bigint; // money owed to suppliers (books)
  loans: bigint;
  cash: bigint; // cash and bank in the books
  totalAssets: bigint;
  totalLiabilitiesAndCapital: bigint;
  /** Balance sheet lines: name and amount, already signed for showing. */
  assets: { name: string; amount: bigint }[];
  liabilities: { name: string; amount: bigint }[];
  capital: { name: string; amount: bigint }[];
  profitToDate: bigint;
};

export type DrawingPower = {
  paidStock: bigint;
  fromStock: bigint;
  goodDebts: bigint;
  fromDebts: bigint;
  drawingPower: bigint;
  canDraw: bigint | null; // null when no limit set
  used: bigint | null;
  headroom: bigint | null; // canDraw − used
};

const pct = (amount: bigint, keepPct: number) => {
  // keepPct with up to 2 decimals, rounded down to the paisa (the bank's side of safe).
  const bp = BigInt(Math.round(keepPct * 100));
  return amount <= 0n ? 0n : (amount * bp) / 10000n;
};

export function drawingPower(f: Pick<MonthFigures, "closingStock" | "creditors" | "debtors" | "debtorsOld">, t: BankTerms, usedPaise: bigint | null): DrawingPower {
  const paidStock = f.closingStock - (f.creditors > 0n ? f.creditors : 0n);
  const paid = paidStock > 0n ? paidStock : 0n;
  const fromStock = pct(paid, 100 - t.stockMarginPct);
  const debts = f.debtors > 0n ? f.debtors : 0n;
  const old = f.debtorsOld > debts ? debts : f.debtorsOld > 0n ? f.debtorsOld : 0n;
  const goodDebts = t.debtorDays > 0 ? debts - old : 0n;
  const fromDebts = pct(goodDebts, 100 - t.debtorMarginPct);
  const dp = fromStock + fromDebts;
  const canDraw = t.limitPaise === null ? null : t.limitPaise < dp ? t.limitPaise : dp;
  return {
    paidStock: paid, fromStock, goodDebts, fromDebts, drawingPower: dp, canDraw,
    used: usedPaise, headroom: canDraw === null || usedPaise === null ? null : canDraw - usedPaise,
  };
}

/** Reads the bank's terms from settings text; anything not a sensible number falls back to the usual figure. */
export function readTerms(s: Record<string, string | undefined>): BankTerms {
  const num = (v: string | undefined, def: number, max: number) => {
    const n = Number(String(v ?? "").trim());
    return String(v ?? "").trim() !== "" && Number.isFinite(n) && n >= 0 && n <= max ? n : def;
  };
  return {
    limitPaise: rupeesToPaise(s.bank_od_limit ?? ""),
    stockMarginPct: num(s.bank_stock_margin_pct, DEFAULT_TERMS.stockMarginPct, 100),
    debtorMarginPct: num(s.bank_debtor_margin_pct, DEFAULT_TERMS.debtorMarginPct, 100),
    debtorDays: Math.floor(num(s.bank_debtor_days, DEFAULT_TERMS.debtorDays, 3650)),
  };
}

/** "12,50,000" or "1250000.50" -> paise; empty or not a number -> null. */
export function rupeesToPaise(raw: string): bigint | null {
  const s = String(raw ?? "").replace(/[₹,\s]/g, "");
  if (!/^\d{1,13}(\.\d{1,2})?$/.test(s)) return null;
  const [r, p = ""] = s.split(".");
  return BigInt(r) * 100n + BigInt((p + "00").slice(0, 2));
}

/**
 * What is still unpaid on bills older than `days` at the end of `day`. Payments go to the oldest bills first
 * (as customers are told), so old bills are cleared before new ones.
 */
export function unpaidOlderThan(bills: { date: string; amount: bigint }[], paid: bigint, day: string, days: number): bigint {
  if (days <= 0) return 0n;
  const cut = new Date(Date.parse(`${day}T00:00:00Z`) - days * 86400000).toISOString().slice(0, 10);
  let credit = paid > 0n ? paid : 0n;
  let old = 0n;
  for (const b of [...bills].sort((x, y) => x.date.localeCompare(y.date))) {
    const used = credit >= b.amount ? b.amount : credit;
    credit -= used;
    if (b.date < cut) old += b.amount - used;
  }
  return old;
}

/** "2026-11" -> first and last day; null when not a real month. */
export function monthRange(month: string): { from: string; to: string } | null {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  if (y < 2000 || mo < 1 || mo > 12) return null;
  const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, "0")}` };
}

/** The month before "2026-01" is "2025-12". */
export function previousMonth(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}

/** The month the pack opens on: the last full month (on 10 Dec, November). */
export function defaultMonth(today: string): string {
  return previousMonth(today.slice(0, 7));
}

export type PackFlag = { level: "error" | "warn" | "note"; text: string };

/**
 * Checks before the pack goes to the bank. Errors: the books do not balance, or the month is in the future (no pack
 * is made). Warnings show both numbers. Notes say what to know (month not over, nothing sold).
 */
export function packChecks(f: MonthFigures, dp: DrawingPower, t: BankTerms, today: string, fmt: (p: bigint) => string): PackFlag[] {
  const out: PackFlag[] = [];
  if (f.from > today) out.push({ level: "error", text: "This month has not started yet. Choose a month that is over." });
  if (f.totalAssets !== f.totalLiabilitiesAndCapital) {
    out.push({ level: "error", text: `The balance sheet does not balance (assets ${fmt(f.totalAssets)}, liabilities and capital ${fmt(f.totalLiabilitiesAndCapital)}). Ask your accountant before sending.` });
  }
  if (f.partial) out.push({ level: "note", text: `This month is not over yet: figures are up to ${today}. Banks usually want the pack after the month ends.` });
  const gap = f.closingStock - f.stockInBooks;
  const abs = gap < 0n ? -gap : gap;
  if (abs > 100_00n) {
    out.push({ level: "warn", text: `Stock from the stock records is ${fmt(f.closingStock)} but the stock account in the books is ${fmt(f.stockInBooks)} (difference ${fmt(abs)}). The pack uses the stock records; check opening stock and stock adjustments.` });
  }
  if (f.minusItems > 0) out.push({ level: "warn", text: `${f.minusItems} item(s) show below zero in stock and are left out of the stock value. Count them and correct before sending.` });
  if (f.sales === 0n) out.push({ level: "note", text: "No sales in this month." });
  if (t.limitPaise === null) out.push({ level: "note", text: "The OD limit is not filled in, so 'can draw' is not shown. Type it under Bank terms." });
  if (dp.used !== null && dp.canDraw !== null && dp.used > dp.canDraw) {
    out.push({ level: "warn", text: `OD used ${fmt(dp.used)} is more than you can draw (${fmt(dp.canDraw)}). The bank may ask you to bring it down by ${fmt(dp.used - dp.canDraw)}.` });
  }
  if (dp.used !== null && t.limitPaise !== null && dp.used > t.limitPaise) {
    out.push({ level: "warn", text: `OD used ${fmt(dp.used)} is more than the limit ${fmt(t.limitPaise)}. Check the figure from the bank statement.` });
  }
  if (f.debtorsOld > 0n && t.debtorDays > 0) out.push({ level: "note", text: `${fmt(f.debtorsOld)} owed by customers is older than ${t.debtorDays} days and does not count for drawing power.` });
  return out;
}

/** Short text for WhatsApp tap-to-send (no item lists). */
export function packText(p: { brandName: string; monthLabel: string; version: number | null; f: MonthFigures; dp: DrawingPower }, fmt: (x: bigint) => string): string {
  const { f, dp } = p;
  const lines = [
    `${p.brandName}: monthly statement for ${p.monthLabel}${p.version ? ` (version ${p.version})` : ""}`,
    `Sales: ${fmt(f.sales)}`,
    `Purchases (at cost): ${fmt(f.purchases)}`,
    `Closing stock (at cost): ${fmt(f.closingStock)}`,
    `Money customers owe: ${fmt(f.debtors)}`,
    `Money owed to suppliers: ${fmt(f.creditors)}`,
    `Gross profit: ${fmt(f.gross)}`,
    `Operating profit: ${fmt(f.operating)}`,
    `Net profit: ${fmt(f.net)}`,
    `Drawing power: ${fmt(dp.drawingPower)}`,
  ];
  if (dp.canDraw !== null) lines.push(`Can draw (within limit): ${fmt(dp.canDraw)}`);
  if (dp.used !== null) lines.push(`OD used at month end: ${fmt(dp.used)}`);
  if (f.partial) lines.push("(Month not over: figures up to today.)");
  return lines.join("\n");
}

/** JSON-safe copy (bigint as text) for saving a version, and back. */
export function packToJson(v: { f: MonthFigures; terms: BankTerms; used: bigint | null }): string {
  return JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? `${x}n` : x));
}

export function packFromJson(raw: string): { f: MonthFigures; terms: BankTerms; used: bigint | null } | null {
  try {
    const v = JSON.parse(raw, (_k, x) => (typeof x === "string" && /^-?\d+n$/.test(x) ? BigInt(x.slice(0, -1)) : x));
    return v && v.f && v.terms ? v : null;
  } catch {
    return null;
  }
}
