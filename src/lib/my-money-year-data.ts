/**
 * Author: Ravi Shanker Vidapalapati
 * Created (1 Jan 2027, owner 1 Jan 13:21 and 13:40, tracker: My money Year statements): reads everything the tax
 * package needs for one owner and tax year, and the business's own figures for the "Abhiram Group" box. Reads only.
 * Every read stops on a failure (never taken as zero), except a table not created yet, which is said on screen.
 *
 * Business figures are the owner's only for a proprietorship (one PAN): the profit share, the money in the business
 * and its bank balances come from the same books, profit report and investor agreements as the Reports and Business
 * and tax pages.
 */
import "server-only";
import type { Pool, RowDataPacket } from "mysql2/promise";

import { isMissingTable } from "@/lib/db-errors";
import { loadPersonalMoney } from "@/lib/personal-money-data";
import { entryEffect } from "@/lib/personal-money";
import { balanceBefore, dayBefore } from "@/lib/my-money-start";
import { startOf } from "@/lib/my-money-start-data";
import { loadForm16s } from "@/lib/my-money-business-data";
import { annualSalary, personalTax } from "@/lib/my-money-tax";
import { getBalanceReport, getProfitReport } from "@/lib/reports/report-data";
import { toPaise } from "@/lib/reports/money";
import { loadShares, shareAllocation } from "@/lib/investor-shares/data";
import { loadChallans, loadStatement, loadTaxSettings } from "@/lib/tax/data";
import { taxYearRange } from "@/lib/tax/tax-year";
import { ownerEquity, yearStatements, YEAR_LINE_KINDS, type YearLineKind } from "@/lib/my-money-year";

type Row = RowDataPacket & Record<string, unknown>;
const p = (v: unknown) => toPaise(v == null ? "0" : String(v));

export type YearLineRow = { id: number; kind: YearLineKind; amount: bigint; receivedOn: string | null; note: string | null };

export async function loadYearLines(db: Pool, businessId: number, ownerId: number, taxYear: number): Promise<YearLineRow[] | "needs-157"> {
  try {
    const [rows] = await db.execute<Row[]>(
      `SELECT id, kind, amount, DATE_FORMAT(received_on, '%Y-%m-%d') AS d, note FROM acct_personal_year_lines
        WHERE legal_business_id = ? AND owner_user_id = ? AND tax_year = ? AND status = 'ACTIVE' ORDER BY id`,
      [businessId, ownerId, taxYear]);
    return rows.filter((r) => YEAR_LINE_KINDS.includes(String(r.kind) as YearLineKind)).map((r) => ({
      id: Number(r.id), kind: String(r.kind) as YearLineKind, amount: p(r.amount), receivedOn: r.d ? String(r.d) : null, note: r.note ? String(r.note) : null,
    }));
  } catch (e) {
    if (isMissingTable(e)) return "needs-157";
    throw e;
  }
}

/** The investors' profit shares for the days from..to (the same allocation the investor statements use). */
async function investorShares(db: Pool, businessId: number, from: string, to: string): Promise<bigint> {
  if (to < from) return 0n;
  const shares = await loadShares(db, businessId);
  if (!shares.versions.length) return 0n;
  const alloc = await shareAllocation(db, businessId, shares.versions, from, to);
  return alloc.rows.reduce((t, r) => t + (r.share > 0n ? r.share : 0n), 0n);
}

/** The owner's share of the group's net profit for from..to. */
async function shareFor(db: Pool, businessId: number, from: string, to: string): Promise<bigint> {
  if (to < from) return 0n;
  const group = (await getProfitReport(db, businessId, from, to)).find((s) => s.scope === "GROUP");
  return (group?.figures.net ?? 0n) - (await investorShares(db, businessId, from, to));
}

// The first day any investor share can count from: earlier than any agreement the app can hold.
const EARLIEST = "2000-01-01";

/** The owner's money in the business at the end of a day (see ownerEquity). */
export async function businessEquity(db: Pool, businessId: number, on: string): Promise<bigint> {
  const sheet = (await getBalanceReport(db, businessId, on)).sheet;
  return ownerEquity(sheet.capital, sheet.profitToDate, await investorShares(db, businessId, EARLIEST, on));
}

export type BusinessBank = { id: number; label: string; bank: string; last4: string; type: string; balance: bigint };

/** The business's bank accounts with their balance in the books at the end of a day (posted entries). */
export async function businessBanks(db: Pool, businessId: number, on: string): Promise<BusinessBank[]> {
  const [rows] = await db.execute<Row[]>(
    `SELECT b.id, b.account_label, b.bank_name, b.account_number_last4, b.account_type,
            CAST(COALESCE((SELECT SUM(l.debit - l.credit) FROM acct_journal_lines l
                JOIN acct_journal_entries j ON j.id = l.journal_entry_id AND j.legal_business_id = l.legal_business_id
               WHERE l.legal_business_id = b.legal_business_id AND l.account_id = b.gl_account_id
                 AND j.status = 'POSTED' AND j.entry_date <= ?), 0) AS CHAR) AS bal
       FROM acct_bank_accounts b
      WHERE b.legal_business_id = ? AND b.status = 'ACTIVE' AND b.ownership_type = 'BUSINESS'
      ORDER BY b.account_label`, [on, businessId]);
  return rows.map((r) => ({ id: Number(r.id), label: String(r.account_label), bank: String(r.bank_name), last4: String(r.account_number_last4), type: String(r.account_type), balance: p(r.bal) }));
}

export async function loadYearPackage(db: Pool, businessId: number, ownerId: number, taxYear: number, today: string) {
  const { from, to } = taxYearRange(taxYear);
  const asOn = today < to ? today : to;
  const started = today >= from;
  const money = await loadPersonalMoney(db, businessId, ownerId, asOn);
  const startRaw = await startOf(db, businessId, ownerId);
  const start = startRaw === "needs-146" ? null : startRaw;
  const lines = await loadYearLines(db, businessId, ownerId, taxYear);
  const form16s = await loadForm16s(db, businessId, ownerId, taxYear);
  const f16 = form16s === "needs-150" ? [] : form16s;

  const settings = await loadTaxSettings(businessId, taxYear);
  const proprietor = settings.legalForm === "PROPRIETORSHIP";
  const salary = annualSalary(f16, settings.regime);

  // Business: the owner's share of the profit in the tax year and since the My money start; money in it at both ends.
  let shareYear = 0n, shareSinceStart = 0n, equityNow: bigint | null = null, equityAtStart: bigint | null = null;
  let banks: BusinessBank[] = [];
  if (proprietor && started) {
    shareYear = await shareFor(db, businessId, from, asOn);
    if (start && asOn >= start) {
      shareSinceStart = await shareFor(db, businessId, start, asOn);
      equityAtStart = await businessEquity(db, businessId, dayBefore(start));
    }
    equityNow = await businessEquity(db, businessId, asOn);
    banks = await businessBanks(db, businessId, asOn);
  }

  // What each loan and investment was at the start morning: now, less what moved from the start on.
  const movedSince = new Map<string, bigint>();
  for (const e of money.entries) {
    if (!start || e.date < start) continue;
    const fx = entryEffect(e.kind, e.amount, e.interest);
    if (e.loanId) movedSince.set(`L${e.loanId}`, (movedSince.get(`L${e.loanId}`) ?? 0n) + fx.loan);
    if (e.investmentId) movedSince.set(`I${e.investmentId}`, (movedSince.get(`I${e.investmentId}`) ?? 0n) + fx.invested);
  }

  // Tax is read before the statements: income tax paid out of the business since the start is the owner's drawings.
  const statement = proprietor ? await loadStatement(businessId, taxYear) : { tds: [], readAt: null };
  const challans = proprietor ? await loadChallans(businessId, taxYear) : [];
  const taxPaidSinceStart = start ? challans.filter((c) => c.paidOn >= start && c.paidOn <= asOn && (c.paidFrom === "BUSINESS_BANK" || c.paidFrom === "BUSINESS_CASH"))
    .reduce((t, c) => t + c.amount, 0n) : 0n;

  const statements = yearStatements({
    taxYear, from, to, asOn, start,
    salary: { gross: salary.income, taxable: salary.taxable, tds: f16.reduce((t, f) => t + f.tds, 0n), employers: f16.length },
    entries: money.entries.map((e) => ({ date: e.date, kind: e.kind, amount: e.amount, interest: e.interest, category: e.category })),
    yearLines: lines === "needs-157" ? [] : lines,
    business: { proprietor, shareYear, shareSinceStart, equityNow, equityAtStart, taxPaidSinceStart },
    accounts: money.accounts.map((a) => ({
      name: a.name, kind: a.kind, balance: a.balance,
      startBalance: start ? balanceBefore(a.openingBalance, money.statements.get(a.id) ?? [], start) : a.balance,
    })),
    loans: money.loans.map((l) => ({ party: l.party, direction: l.direction, status: l.status, outstanding: l.status === "OPEN" ? l.outstanding : 0n,
      atStart: (l.status === "OPEN" ? l.outstanding : 0n) - (movedSince.get(`L${l.id}`) ?? 0n) })),
    investments: money.investments.map((v) => ({ name: v.name, kind: v.kind, invested: v.invested, value: v.value, valueOn: v.valueOn, status: v.status,
      investedAtStart: v.invested - (movedSince.get(`I${v.id}`) ?? 0n) })),
  });

  // Tax on the figures so far: slab tax on salary + business share + other sources (the Business and tax tab's rules),
  // plus the special rates on equity gains.
  const tax = personalTax({
    taxYear, regime: settings.regime, form16s: f16, businessShare: statements.itr.business, otherIncome: statements.itr.otherSources,
    statementTds: statement.tds, statementRead: statement.readAt !== null, challansPaid: challans.reduce((t, c) => t + c.amount, 0n),
  });
  const totalTax = tax.estimate.total + statements.itr.gains.tax;
  return {
    ...statements, start, regime: settings.regime, proprietor, banks, equityNow, lines, needs150: form16s === "needs-150",
    tax: { ...tax, gainsTax: statements.itr.gains.tax, totalTax, balance: totalTax - tax.paid.total },
  };
}

export type YearPackage = Awaited<ReturnType<typeof loadYearPackage>>;
