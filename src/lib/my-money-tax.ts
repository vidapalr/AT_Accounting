/**
 * Author: Ravi Shanker Vidapalapati
 * Created (22 Dec 2026, tracker 1.76, owner 19 Dec 20:16; decided 19 Dec 20:50: tax year 2026-27, new tax regime, the
 * owner uploads Form 16): the owner's own income tax for one tax year, from the salary on Form 16, the owner's share of
 * the business profit and other income in My money. Pure (no database), so every rule is tested. Money in paise.
 *
 * - Salary: every Form 16 of the year together, with one standard deduction for the year (annualSalary, review D33-02).
 *   Tax the employers deducted (TDS) is paid already, checked against the tax statement (reconcileTds, D33-03).
 * - Business: the owner's share of the business's net profit (the profit less the investors' agreed shares). For a
 *   proprietorship, money the owner pays himself ("salary from business", drawings) is part of that profit, never
 *   counted again.
 * - Other income: rent, interest and other money in, as entered in My money.
 * - Tax: the owner's slabs under the chosen regime with the rebate and cess (estimateTax, the same rules as the
 *   Income tax page), less TDS on salary, TDS on business receipts (tax statement) and advance or self-assessment tax
 *   paid (challans). An estimate for planning: the accountant confirms the return.
 */
import { taxYearOf } from "./tax/tax-year.ts";
import { estimateTax, type Regime, type TaxEstimate } from "./tax/advance-tax.ts";
import { isDate } from "./reports/money.ts";

/**
 * Change (23 Dec 2026, review D33-04), Ravi Shanker Vidapalapati: otherDeductions added: deductions under section 16
 * other than the standard deduction (professional tax, entertainment allowance), which Form 16 Part B shows. Before:
 * a genuine certificate with professional tax did not add up and could not be saved.
 */
export type Form16Figures = {
  employerName: string; employerTan: string | null; periodFrom: string | null; periodTo: string | null;
  grossSalary: bigint; exemptions: bigint; standardDeduction: bigint; otherDeductions: bigint; taxableSalary: bigint; tds: bigint;
};

/**
 * The standard deduction against salary for a year, once for all employers together (₹75,000 new regime, ₹50,000
 * old regime, FY 2025-26 and 2026-27, unchanged by the Income-tax Act 2025), or the salary if less.
 */
export const STANDARD_DEDUCTION: Record<Regime, bigint> = { NEW: 7500000n, OLD: 5000000n };

export type AnnualSalary = {
  /** Salary less exempt allowances, every Form 16 added up. */
  income: bigint; standardDeduction: bigint; otherDeductions: bigint; taxable: bigint;
  /** What the employers' certificates add up to on their own (each took its own standard deduction). */
  byCertificates: bigint;
};

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (23 Dec 2026, review D33-02): the year's taxable salary from every Form 16 together. Before: each
 * certificate's taxable salary was added, so with two employers the standard deduction was taken twice and taxable
 * salary came out too low (₹75,000 too low in the review's example). Now: salary less exempt allowances is added up,
 * then one standard deduction for the year; professional tax and other section 16 deductions only under the old
 * regime (the new regime allows only the standard deduction).
 */
export function annualSalary(form16s: Form16Figures[], regime: Regime): AnnualSalary {
  const pos = (v: bigint) => (v > 0n ? v : 0n);
  const income = form16s.reduce((t, f) => t + pos(f.grossSalary - f.exemptions), 0n);
  const standardDeduction = income < STANDARD_DEDUCTION[regime] ? income : STANDARD_DEDUCTION[regime];
  const otherDeductions = regime === "OLD" ? form16s.reduce((t, f) => t + pos(f.otherDeductions), 0n) : 0n;
  const taxable = pos(income - standardDeduction - otherDeductions);
  return { income, standardDeduction, otherDeductions, taxable, byCertificates: form16s.reduce((t, f) => t + pos(f.taxableSalary), 0n) };
}

export type TdsCheck = { employer: string; tan: string | null; form16: bigint; statement: bigint | null; counted: bigint; note: string | null };

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (23 Dec 2026, review D33-03): tax deducted on salary checked employer by employer (TAN) against the tax
 * statement. Before: a statement line with a Form 16's TAN was dropped whatever its amount, so a ₹10,000 difference
 * went unseen. Now: for each employer, when the statement has been read, the statement's figure is counted (it is what
 * the department gives credit for) and any difference with Form 16 is shown; an employer missing from a read
 * statement, or a Form 16 with no TAN, is shown too. Statement lines of other TANs are other tax deducted.
 */
export function reconcileTds(lines: Array<{ tan: string; tds: bigint }>, form16s: Form16Figures[], statementRead: boolean): { salaryTds: bigint; otherTds: bigint; checks: TdsCheck[] } {
  const key = (t: string | null) => (t ?? "").trim().toUpperCase();
  const byTan = new Map<string, bigint>();
  for (const l of lines) if (l.tds > 0n && key(l.tan)) byTan.set(key(l.tan), (byTan.get(key(l.tan)) ?? 0n) + l.tds);
  const groups = new Map<string, { employer: string; tan: string | null; form16: bigint }>();
  form16s.forEach((f, i) => {
    const k = key(f.employerTan) || `#${i}`;
    const g = groups.get(k) ?? { employer: f.employerName, tan: key(f.employerTan) || null, form16: 0n };
    g.form16 += f.tds > 0n ? f.tds : 0n;
    groups.set(k, g);
  });
  const checks: TdsCheck[] = [];
  let salaryTds = 0n;
  for (const g of groups.values()) {
    const statement = g.tan && statementRead ? byTan.get(g.tan) ?? null : null;
    let counted = g.form16, note: string | null = null;
    if (!g.tan) note = "No TAN on this Form 16, so it cannot be checked against your tax statement.";
    else if (statementRead && statement === null) note = "Not in your tax statement yet: the department may not give credit for it until the employer files it.";
    else if (statement !== null) {
      counted = statement;
      if (statement !== g.form16) note = `Form 16 says ${rupeesShort(g.form16)}, your tax statement says ${rupeesShort(statement)} (a difference of ${rupeesShort(statement > g.form16 ? statement - g.form16 : g.form16 - statement)}). The statement's figure is counted; ask the employer or your accountant.`;
    }
    salaryTds += counted;
    checks.push({ employer: g.employer, tan: g.tan, form16: g.form16, statement, counted, note });
  }
  let otherTds = 0n;
  for (const [tan, amt] of byTan) if (![...groups.values()].some((g) => g.tan === tan)) otherTds += amt;
  return { salaryTds, otherTds, checks };
}

export type PersonalTax = {
  salary: bigint; salaryDetail: AnnualSalary; business: bigint; other: bigint; total: bigint;
  estimate: TaxEstimate;
  paid: { salaryTds: bigint; businessTds: bigint; challans: bigint; total: bigint };
  tdsChecks: TdsCheck[];
  /** Positive: still to pay; negative: paid more than the tax (a refund, if the return agrees). */
  balance: bigint;
};

/**
 * Change (23 Dec 2026, review D33-02/03): salary for the year from annualSalary (one standard deduction), and tax
 * deducted from reconcileTds (statement lines in, checked employer by employer). Before: certificates' taxable salary
 * added and statement lines of a Form 16's TAN dropped.
 */
export function personalTax(i: {
  taxYear: number; regime: Regime; form16s: Form16Figures[]; businessShare: bigint; otherIncome: bigint;
  statementTds: Array<{ tan: string; tds: bigint }>; statementRead: boolean; challansPaid: bigint;
}): PersonalTax {
  const salaryDetail = annualSalary(i.form16s, i.regime);
  const salary = salaryDetail.taxable;
  // A loss in the business is not set against salary here (the return decides that); it counts as nothing.
  const business = i.businessShare > 0n ? i.businessShare : 0n;
  const other = i.otherIncome > 0n ? i.otherIncome : 0n;
  const total = salary + business + other;
  const estimate = estimateTax({ legalForm: "PROPRIETORSHIP", income: total, taxYear: i.taxYear, regime: i.regime });
  const tds = reconcileTds(i.statementTds, i.form16s, i.statementRead);
  const paidTotal = tds.salaryTds + tds.otherTds + i.challansPaid;
  return {
    salary, salaryDetail, business, other, total, estimate, tdsChecks: tds.checks,
    paid: { salaryTds: tds.salaryTds, businessTds: tds.otherTds, challans: i.challansPaid, total: paidTotal }, balance: estimate.total - paidTotal,
  };
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (22 Dec 2026 evening, tracker 1.76, owner's real Form 16): the tax year a Form 16 belongs to, from its
 * "Period with the Employer" (both dates in one tax year), or null when a date is missing or they span two years.
 * Why: a Form 16 says "Assessment Year 2026-27" for the year 1 Apr 2025 - 31 Mar 2026, which is easy to put under the
 * wrong year; the period decides, not the assessment year.
 */
export function form16Year(f: Pick<Form16Figures, "periodFrom" | "periodTo">): number | null {
  const ok = (d: string | null) => d !== null && /^\d{4}-\d{2}-\d{2}$/.test(d);
  if (!ok(f.periodFrom) || !ok(f.periodTo)) return null;
  const a = taxYearOf(f.periodFrom as string), b = taxYearOf(f.periodTo as string);
  return a === b ? a : null;
}

/** The owner's share of the business's net profit: the profit less what the investors' agreements give them. */
export function ownerShare(netProfit: bigint, investorShares: bigint): bigint {
  return netProfit - investorShares;
}

const TAN = /^[A-Z]{4}\d{5}[A-Z]$/;

/**
 * The Form 16 figures checked, as typed or as read by the assistant: plain words for what is wrong, never guessed.
 * Taxable salary must not be more than gross salary; the parts must add up (gross - exemptions - standard deduction -
 * other section 16 deductions = taxable, to the rupee) when all are given; the period must fall in the tax year.
 */
export function checkForm16(f: Form16Figures, taxYear: number): string[] {
  const problems: string[] = [];
  if (f.employerName.trim().length < 2) problems.push("Type the employer's name.");
  if (f.employerTan && !TAN.test(f.employerTan)) problems.push("The employer's TAN looks wrong (10 letters and digits, like HYDA12345B).");
  for (const [k, v] of Object.entries({ "Gross salary": f.grossSalary, Exemptions: f.exemptions, "Standard deduction": f.standardDeduction, "Other deductions": f.otherDeductions, "Taxable salary": f.taxableSalary, "Tax deducted": f.tds })) {
    if (v < 0n) problems.push(`${k} cannot be below zero.`);
  }
  if (f.grossSalary > 0n && f.taxableSalary > f.grossSalary) problems.push("Taxable salary cannot be more than the gross salary.");
  if (f.grossSalary > 0n) {
    // Review D33-04 (23 Dec 2026): other section 16 deductions (professional tax) are part of the sum.
    const worked = f.grossSalary - f.exemptions - f.standardDeduction - f.otherDeductions;
    const diff = worked - f.taxableSalary;
    if (diff > 100n || diff < -100n) problems.push(`Gross salary less exemptions, standard deduction and other deductions is ₹${rupees(worked < 0n ? 0n : worked)}, not ₹${rupees(f.taxableSalary)}. Check the figures against Form 16 Part B.`);
  }
  if (f.tds > f.grossSalary && f.grossSalary > 0n) problems.push("Tax deducted cannot be more than the gross salary.");
  const from = `${taxYear}-04-01`, to = `${taxYear + 1}-03-31`;
  for (const [k, v] of [["From", f.periodFrom], ["To", f.periodTo]] as const) {
    if (v && (!isDate(v) || v < from || v > to)) problems.push(`${k} date must be a real date within the tax year (${from} to ${to}).`);
  }
  if (f.periodFrom && f.periodTo && f.periodFrom > f.periodTo) problems.push("The From date is after the To date.");
  return problems;
}

const rupees = (p: bigint) => (p / 100n).toLocaleString("en-IN");
const rupeesShort = (p: bigint) => `₹${rupees(p)}`;

/**
 * What the assistant read from a Form 16 PDF, made safe: numbers to paise (a missing or unreadable one is 0 and the
 * owner must check it), text trimmed, dates only when real. Never saved without the owner confirming the form.
 */
export function form16FromReading(raw: unknown): Form16Figures {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const money = (v: unknown) => {
    const n = typeof v === "number" ? v : Number(String(v ?? "").replace(/[₹,\s]/g, ""));
    return Number.isFinite(n) && n >= 0 && n < 1e11 ? BigInt(Math.round(n * 100)) : 0n;
  };
  const text = (v: unknown, n: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
  const date = (v: unknown) => { const d = text(v, 10); return isDate(d) ? d : null; };
  const tan = text(r.employerTan, 10).toUpperCase();
  return {
    employerName: text(r.employerName, 150), employerTan: TAN.test(tan) ? tan : null,
    periodFrom: date(r.periodFrom), periodTo: date(r.periodTo),
    grossSalary: money(r.grossSalary), exemptions: money(r.exemptions), standardDeduction: money(r.standardDeduction),
    otherDeductions: money(r.otherDeductions), taxableSalary: money(r.taxableSalary), tds: money(r.tds),
  };
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (22 Dec 2026 evening, tracker 1.76, owner's Form 16 refused with only "status 400"): the assistant service's
 * own reason for refusing a request, short and on one line, to show and log. The reply never holds the key.
 */
export function aiRefusalReason(body: unknown): string {
  const m = (body as { error?: { message?: unknown } } | null)?.error?.message;
  return typeof m === "string" ? m.replace(/\s+/g, " ").trim().slice(0, 200) : "";
}
