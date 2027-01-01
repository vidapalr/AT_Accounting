/**
 * Author: Ravi Shanker Vidapalapati
 * Created (1 Jan 2027, owner 1 Jan 13:21 and 13:40, tracker: My money Year statements, phase 3 brought forward):
 * the owner's tax package for one tax year: personal profit and loss, balance sheet (with the money in the owner's
 * proprietorship, Abhiram Group), portfolio and the figures the return (ITR-3, new regime) asks for. Pure (no
 * database), money in paise, so every rule is tested.
 *
 * - Profit and loss: salary from Form 16 (after the standard deduction), the owner's share of the business profit so
 *   far, My money income and spending in the tax year, loan interest, and "earlier this year" lines for income from
 *   before My money started. Money taken from the owner's own business ("Salary from business", "Drawings from
 *   business") is not income: the business profit already is. Gifts and agriculture are shown, not taxed.
 * - Balance sheet: accounts, investments at today's value, money lent, money in the business (what the books say the
 *   business owns less what it owes, less the investors' money and their profit shares), less cards and loans.
 * - Check: from the My money start to the "as on" date, opening worth + income - spending + business profit share -
 *   income tax paid out of the business = closing worth, with investments at what was put in. Any difference is
 *   shown, never hidden.
 * - Tax on capital gains of listed equity and equity funds (Income-tax Act 2025, tax year 2026-27, rates unchanged
 *   from 2024): short term 20%, long term 12.5% on the part above Rs 1,25,000; 4% cess. An estimate: the accountant
 *   confirms the return.
 */
import { entryEffect, type EntryKind } from "./personal-money.ts";

export type YearLineKind = "INTEREST_SAVINGS" | "INTEREST_DEPOSIT" | "DIVIDEND" | "GAIN_SHORT" | "GAIN_LONG" | "RENT" | "AGRICULTURE" | "OTHER";
export const YEAR_LINE_KINDS: YearLineKind[] = ["INTEREST_SAVINGS", "INTEREST_DEPOSIT", "DIVIDEND", "GAIN_SHORT", "GAIN_LONG", "RENT", "AGRICULTURE", "OTHER"];
export const YEAR_LINE_WORDS: Record<YearLineKind, string> = {
  INTEREST_SAVINGS: "Savings bank interest", INTEREST_DEPOSIT: "Deposit (FD / RD) interest", DIVIDEND: "Dividend",
  GAIN_SHORT: "Gain on shares / equity funds sold (held 12 months or less)", GAIN_LONG: "Gain on shares / equity funds sold (held more than 12 months)",
  RENT: "Rent received", AGRICULTURE: "Agriculture income", OTHER: "Other income",
};

/** Money from the owner's own business, not income (the business profit is). */
export const FROM_OWN_BUSINESS = new Set(["Salary from business", "Drawings from business"]);
/** Shown in the profit and loss, not taxed. */
const NOT_TAXED = new Set(["Gift received", "Agriculture"]);

export type YearEntry = { date: string; kind: EntryKind; amount: bigint; interest: bigint; category: string | null };
export type Line = { label: string; amount: bigint; note?: string };

export const LTCG_FREE = 12500000n; // Rs 1,25,000 of long-term equity gains a year are not taxed

/**
 * Tax on listed equity / equity fund gains: 20% short term, 12.5% long term above Rs 1,25,000, plus 4% cess. A short
 * term loss is set against long term gains; a long term loss is not set against short term gains (the law's order).
 */
export function gainsTax(short: bigint, long: bigint): { short: bigint; long: bigint; taxable: { short: bigint; long: bigint }; tax: bigint } {
  let s = short, l = long;
  if (s < 0n) { l += s; s = 0n; }
  if (l < 0n) l = 0n;
  const longTaxable = l > LTCG_FREE ? l - LTCG_FREE : 0n;
  const base = (s * 20n) / 100n + (longTaxable * 125n) / 1000n;
  return { short, long, taxable: { short: s, long: longTaxable }, tax: base + (base * 4n) / 100n };
}

/**
 * The owner's money in the business on a date, from the business balance sheet: the capital accounts other than the
 * investors' (codes 32xx), plus the profit to date, less what the investors' agreements give them out of that profit
 * (all years). Investor capital and profit shares paid both sit in 32xx, so they are left out.
 */
export function ownerEquity(capital: Array<{ code: string; amount: bigint }>, profitToDate: bigint, investorSharesToDate: bigint): bigint {
  const own = capital.filter((c) => !c.code.startsWith("32")).reduce((t, c) => t + c.amount, 0n);
  return own + profitToDate - investorSharesToDate;
}

export type YearInputs = {
  taxYear: number; from: string; to: string; asOn: string; start: string | null;
  salary: { gross: bigint; taxable: bigint; tds: bigint; employers: number };
  entries: YearEntry[];
  yearLines: Array<{ kind: YearLineKind; amount: bigint }>;
  business: { proprietor: boolean; shareYear: bigint; shareSinceStart: bigint; equityNow: bigint | null; equityAtStart: bigint | null;
    /** Income tax paid out of the business's bank or cash since the My money start: the owner's drawings (the books' rule). */
    taxPaidSinceStart?: bigint };
  accounts: Array<{ name: string; kind: string; balance: bigint; startBalance: bigint }>;
  loans: Array<{ party: string; direction: "GIVEN" | "TAKEN"; outstanding: bigint; atStart: bigint; status: string }>;
  investments: Array<{ name: string; kind: string; invested: bigint; value: bigint; valueOn: string | null; investedAtStart: bigint; status: string }>;
};

export type YearStatements = ReturnType<typeof yearStatements>;

export function yearStatements(i: YearInputs) {
  const inYear = i.entries.filter((e) => e.date >= i.from && e.date <= i.asOn);
  const add = (m: Map<string, bigint>, k: string, v: bigint) => m.set(k, (m.get(k) ?? 0n) + v);

  // ---- Profit and loss (the whole tax year to the "as on" date) ----
  const incomeBy = new Map<string, bigint>();
  const notTaxedBy = new Map<string, bigint>();
  const spendBy = new Map<string, bigint>();
  let takenFromBusiness = 0n, interestReceived = 0n, interestPaid = 0n;
  for (const e of inYear) {
    if (e.kind === "INCOME") {
      const c = e.category ?? "Other income";
      if (FROM_OWN_BUSINESS.has(c)) takenFromBusiness += e.amount;
      else if (NOT_TAXED.has(c)) add(notTaxedBy, c, e.amount);
      else add(incomeBy, c === "Interest" ? "Interest" : c, e.amount);
    } else if (e.kind === "EXPENSE") add(spendBy, e.category ?? "Other", e.amount);
    else if (e.kind === "LOAN_RECEIVED") interestReceived += e.interest;
    else if (e.kind === "LOAN_PAID") interestPaid += e.interest;
  }
  let gainShort = 0n, gainLong = 0n;
  for (const l of i.yearLines) {
    if (l.kind === "GAIN_SHORT") gainShort += l.amount;
    else if (l.kind === "GAIN_LONG") gainLong += l.amount;
    else if (l.kind === "AGRICULTURE") add(notTaxedBy, "Agriculture", l.amount);
    else if (l.kind === "INTEREST_SAVINGS" || l.kind === "INTEREST_DEPOSIT") add(incomeBy, "Interest", l.amount);
    else if (l.kind === "DIVIDEND") add(incomeBy, "Dividend", l.amount);
    else if (l.kind === "RENT") add(incomeBy, "Rent received", l.amount);
    else add(incomeBy, "Other income", l.amount);
  }
  if (interestReceived > 0n) add(incomeBy, "Interest on money lent", interestReceived);

  const otherSources = [...incomeBy.values()].reduce((t, v) => t + v, 0n);
  const income: Line[] = [
    { label: "Salary (after the standard deduction)", amount: i.salary.taxable, note: i.salary.employers ? `${i.salary.employers} Form 16` : "No Form 16 added" },
    { label: i.business.proprietor ? "Abhiram Group: your share of the profit so far" : "Business profit (paid its own tax: not added)", amount: i.business.proprietor ? i.business.shareYear : 0n },
    ...[...incomeBy].map(([label, amount]) => ({ label, amount })),
    ...(gainShort !== 0n ? [{ label: "Gains on equity sold, short term", amount: gainShort }] : []),
    ...(gainLong !== 0n ? [{ label: "Gains on equity sold, long term", amount: gainLong }] : []),
  ];
  const totalIncome = income.reduce((t, l) => t + l.amount, 0n);
  const spending: Line[] = [
    ...[...spendBy].sort((a, b) => (b[1] > a[1] ? 1 : -1)).map(([label, amount]) => ({ label, amount })),
    ...(interestPaid > 0n ? [{ label: "Loan interest paid", amount: interestPaid }] : []),
  ];
  const totalSpending = spending.reduce((t, l) => t + l.amount, 0n);
  const notTaxed: Line[] = [...notTaxedBy].map(([label, amount]) => ({ label, amount }));

  // ---- Balance sheet (as on) ----
  const assets: Line[] = [];
  const liabilities: Line[] = [];
  for (const a of i.accounts) {
    if (a.kind === "CREDIT_CARD") { if (a.balance < 0n) liabilities.push({ label: a.name, amount: -a.balance }); else if (a.balance > 0n) assets.push({ label: `${a.name} (paid in advance)`, amount: a.balance }); }
    else if (a.balance >= 0n) assets.push({ label: a.name, amount: a.balance });
    else liabilities.push({ label: `${a.name} (overdrawn)`, amount: -a.balance });
  }
  for (const v of i.investments.filter((x) => x.status === "ACTIVE")) assets.push({ label: v.name, amount: v.value });
  for (const l of i.loans.filter((x) => x.direction === "GIVEN" && x.outstanding > 0n)) assets.push({ label: `Lent: ${l.party}`, amount: l.outstanding });
  if (i.business.proprietor && i.business.equityNow !== null) assets.push({ label: "Money in Abhiram Group (the business's net value to you)", amount: i.business.equityNow });
  for (const l of i.loans.filter((x) => x.direction === "TAKEN" && x.outstanding > 0n)) liabilities.push({ label: l.party, amount: l.outstanding });
  const totalAssets = assets.reduce((t, l) => t + l.amount, 0n);
  const totalLiabilities = liabilities.reduce((t, l) => t + l.amount, 0n);

  // ---- Check from the My money start (investments at what was put in) ----
  let check: null | { from: string; opening: bigint; income: bigint; spending: bigint; businessShare: bigint; taxFromBusiness: bigint; expected: bigint; closing: bigint; gap: bigint; valueAbovePutIn: bigint } = null;
  if (i.start && i.asOn >= i.start) {
    const since = i.entries.filter((e) => e.date >= i.start! && e.date <= i.asOn);
    let inc = 0n, spend = 0n;
    for (const e of since) {
      if (e.kind === "INCOME" && FROM_OWN_BUSINESS.has(e.category ?? "")) continue;
      const fx = entryEffect(e.kind, e.amount, e.interest);
      inc += fx.income; spend += fx.expense;
    }
    const equityAtStart = i.business.proprietor ? i.business.equityAtStart ?? 0n : 0n;
    const equityNow = i.business.proprietor ? i.business.equityNow ?? 0n : 0n;
    const share = i.business.proprietor ? i.business.shareSinceStart : 0n;
    const opening = i.accounts.reduce((t, a) => t + a.startBalance, 0n)
      + i.loans.reduce((t, l) => t + (l.direction === "GIVEN" ? l.atStart : -l.atStart), 0n)
      + i.investments.reduce((t, v) => t + v.investedAtStart, 0n) + equityAtStart;
    const closing = i.accounts.reduce((t, a) => t + a.balance, 0n)
      + i.loans.reduce((t, l) => t + (l.direction === "GIVEN" ? l.outstanding : -l.outstanding), 0n)
      + i.investments.filter((v) => v.status === "ACTIVE").reduce((t, v) => t + v.invested, 0n) + equityNow;
    const taxFromBusiness = i.business.proprietor ? i.business.taxPaidSinceStart ?? 0n : 0n;
    const expected = opening + inc - spend + share - taxFromBusiness;
    const valueAbovePutIn = i.investments.filter((v) => v.status === "ACTIVE").reduce((t, v) => t + (v.value - v.invested), 0n);
    check = { from: i.start, opening, income: inc, spending: spend, businessShare: share, taxFromBusiness, expected, closing, gap: closing - expected, valueAbovePutIn };
  }

  // ---- Portfolio ----
  const portfolio = i.investments.filter((v) => v.status === "ACTIVE").map((v) => ({
    name: v.name, kind: v.kind, putIn: v.invested, value: v.value, valueOn: v.valueOn, gain: v.value - v.invested,
    gainPercent: v.invested > 0n ? Number(((v.value - v.invested) * 10000n) / v.invested) / 100 : null,
  }));
  const portfolioTotal = { putIn: portfolio.reduce((t, p) => t + p.putIn, 0n), value: portfolio.reduce((t, p) => t + p.value, 0n) };

  // ---- ITR figures ----
  const gains = gainsTax(gainShort, gainLong);
  const itr = {
    salary: i.salary.taxable, salaryGross: i.salary.gross,
    business: i.business.proprietor ? i.business.shareYear : 0n,
    otherSources, gains, takenFromBusiness,
  };

  return {
    taxYear: i.taxYear, from: i.from, to: i.to, asOn: i.asOn,
    pnl: { income, totalIncome, spending, totalSpending, surplus: totalIncome - totalSpending, notTaxed, takenFromBusiness },
    balance: { assets, liabilities, totalAssets, totalLiabilities, netWorth: totalAssets - totalLiabilities },
    check, portfolio, portfolioTotal, itr,
  };
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (1 Jan 2027, tracker: My money Year statements): an "earlier this year" line checked before saving. Only
 * gains may be below zero (a loss). The date, when given, must be in the tax year, not in the future, and before the
 * My money start: money from the start on is entered in My money itself, so it is never counted twice.
 */
export function checkYearLine(l: { kind: string; amount: bigint | null; receivedOn: string | null; taxYear: number; start: string | null; today: string }): string | null {
  if (!YEAR_LINE_KINDS.includes(l.kind as YearLineKind)) return "Choose what the income is.";
  if (l.amount === null) return "Type the amount as a number, for example 329 or 1,250.50.";
  if (l.amount === 0n) return "The amount cannot be zero.";
  if (l.amount < 0n && l.kind !== "GAIN_SHORT" && l.kind !== "GAIN_LONG") return "Only a gain can be below zero (a loss). Type income as a plain amount.";
  if (l.receivedOn) {
    const from = `${l.taxYear}-04-01`, to = `${l.taxYear + 1}-03-31`;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(l.receivedOn) || l.receivedOn < from || l.receivedOn > to) return `The date must be in the tax year (${from} to ${to}).`;
    if (l.receivedOn > l.today) return "The date cannot be in the future.";
    if (l.start && l.receivedOn >= l.start) return "From the My money start on, enter money in My money itself (Overview > add money in), so it is not counted twice.";
  }
  return null;
}
