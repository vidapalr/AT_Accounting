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

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (23 Dec 2026, review D34 on D33-02): the same certificate, or a corrected one, from one employer: the same TAN (or, where either has no TAN, the same
 * employer name), with dates that overlap; when a date is missing they cannot be told apart, so they count as the same.
 */
export function sameCertificate(a: { tan: string | null; name: string; from: string | null; to: string | null }, b: { tan: string | null; name: string; from: string | null; to: string | null }): boolean {
  const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9]/g, "").replace(/(privatelimited|pvtltd|limited|ltd)$/, "");
  const sameEmployer = a.tan && b.tan ? a.tan.toUpperCase() === b.tan.toUpperCase() : norm(a.name) !== "" && norm(a.name) === norm(b.name);
  if (!sameEmployer) return false;
  if (!a.from || !a.to || !b.from || !b.to) return true;
  return a.from <= b.to && b.from <= a.to;
}

/** Certificates that count: of two for the same employer and overlapping dates, only the later one (a corrected
 * certificate replaces the earlier); the list is in the order they were saved. */
export function countedCertificates<T extends Form16Figures>(form16s: T[]): { counted: T[]; replaced: T[] } {
  const key = (f: Form16Figures) => ({ tan: f.employerTan, name: f.employerName, from: f.periodFrom, to: f.periodTo });
  const counted: T[] = [], replaced: T[] = [];
  form16s.forEach((f, i) => (form16s.slice(i + 1).some((later) => sameCertificate(key(f), key(later))) ? replaced : counted).push(f));
  return { counted, replaced };
}

export type AnnualSalary = {
  /** Salary less exempt allowances, every Form 16 added up. */
  income: bigint; standardDeduction: bigint; otherDeductions: bigint; taxable: bigint;
  /** What the employers' certificates add up to on their own (each took its own standard deduction). */
  byCertificates: bigint;
  /** Earlier certificates left out because a later one from the same employer covers the same dates (review D34). */
  replaced: number;
};

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (23 Dec 2026, review D33-02): the year's taxable salary from every Form 16 together. Before: each
 * certificate's taxable salary was added, so with two employers the standard deduction was taken twice and taxable
 * salary came out too low (₹75,000 too low in the review's example). Now: salary less exempt allowances is added up,
 * then one standard deduction for the year; professional tax and other section 16 deductions only under the old
 * regime (the new regime allows only the standard deduction).
 */
export function annualSalary(all: Form16Figures[], regime: Regime): AnnualSalary {
  // Review D34 on D33-02 (23 Dec 2026): an earlier certificate replaced by a corrected one is not counted.
  const { counted: form16s, replaced } = countedCertificates(all);
  const pos = (v: bigint) => (v > 0n ? v : 0n);
  const income = form16s.reduce((t, f) => t + pos(f.grossSalary - f.exemptions), 0n);
  const standardDeduction = income < STANDARD_DEDUCTION[regime] ? income : STANDARD_DEDUCTION[regime];
  const otherDeductions = regime === "OLD" ? form16s.reduce((t, f) => t + pos(f.otherDeductions), 0n) : 0n;
  const taxable = pos(income - standardDeduction - otherDeductions);
  return { income, standardDeduction, otherDeductions, taxable, byCertificates: form16s.reduce((t, f) => t + pos(f.taxableSalary), 0n), replaced: replaced.length };
}

export type TdsCheck = { kind: "EMPLOYER" | "STATEMENT_NO_TAN"; employer: string; tan: string | null; form16: bigint; statement: bigint | null; counted: bigint; note: string | null; confirmed: boolean };

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (23 Dec 2026, review D33-03): tax deducted on salary checked employer by employer (TAN) against the tax
 * statement. For each employer, when the statement has been read, the statement's figure is counted (it is what the
 * department gives credit for) and any difference with Form 16 is shown.
 * Change (23 Dec 2026, review D34 on D33-03): Before: a statement line with no TAN was dropped (its credit lost), and a
 * Form 16 with no TAN was counted on top of the whole statement (the same credit could count twice). Now: a statement
 * line with no TAN is counted and flagged; a Form 16 with no TAN is not counted while the read statement holds tax not
 * matched to any Form 16 (it may be the same tax), and says to add the TAN; every figure that is not matched both ways
 * is marked unconfirmed, and the total of those is given apart.
 */
export function reconcileTds(lines: Array<{ tan: string; tds: bigint }>, form16s: Form16Figures[], statementRead: boolean): { salaryTds: bigint; otherTds: bigint; unconfirmed: bigint; checks: TdsCheck[] } {
  const key = (t: string | null) => (t ?? "").trim().toUpperCase();
  const byTan = new Map<string, bigint>();
  let noTan = 0n;
  for (const l of lines) {
    if (l.tds <= 0n) continue;
    if (key(l.tan)) byTan.set(key(l.tan), (byTan.get(key(l.tan)) ?? 0n) + l.tds);
    else noTan += l.tds;
  }
  const groups = new Map<string, { employer: string; tan: string | null; form16: bigint }>();
  form16s.forEach((f, i) => {
    const k = key(f.employerTan) || `#${i}`;
    const g = groups.get(k) ?? { employer: f.employerName, tan: key(f.employerTan) || null, form16: 0n };
    g.form16 += f.tds > 0n ? f.tds : 0n;
    groups.set(k, g);
  });
  const form16Tans = new Set([...groups.values()].map((g) => g.tan).filter(Boolean));
  const unmatchedStatement = noTan + [...byTan].reduce((t, [tan, amt]) => (form16Tans.has(tan) ? t : t + amt), 0n);
  const checks: TdsCheck[] = [];
  let salaryTds = 0n, unconfirmed = 0n;
  for (const g of groups.values()) {
    const statement = g.tan && statementRead ? byTan.get(g.tan) ?? null : null;
    let counted = g.form16, note: string | null = null, confirmed = false;
    if (!g.tan) {
      if (statementRead && unmatchedStatement > 0n && g.form16 > 0n) {
        counted = 0n;
        note = `No TAN on this Form 16, so its ${rupeesShort(g.form16)} is not counted: your tax statement already has tax deducted that may be the same. Add the employer's TAN to check it.`;
      } else note = "No TAN on this Form 16, so it cannot be checked against your tax statement.";
    } else if (statementRead && statement === null) note = "Not in your tax statement yet: the department may not give credit for it until the employer files it.";
    else if (statement !== null) {
      counted = statement;
      if (statement !== g.form16) note = `Form 16 says ${rupeesShort(g.form16)}, your tax statement says ${rupeesShort(statement)} (a difference of ${rupeesShort(statement > g.form16 ? statement - g.form16 : g.form16 - statement)}). The statement's figure is counted; ask the employer or your accountant.`;
      else confirmed = true;
    }
    if (!confirmed) unconfirmed += counted;
    salaryTds += counted;
    checks.push({ kind: "EMPLOYER", employer: g.employer, tan: g.tan, form16: g.form16, statement, counted, note, confirmed });
  }
  let otherTds = 0n;
  for (const [tan, amt] of byTan) if (!form16Tans.has(tan)) otherTds += amt;
  if (noTan > 0n) {
    otherTds += noTan;
    unconfirmed += noTan;
    checks.push({ kind: "STATEMENT_NO_TAN", employer: "Tax statement", tan: null, form16: 0n, statement: noTan, counted: noTan, note: `${rupeesShort(noTan)} of tax deducted has no TAN in your tax statement: counted, but check who deducted it.`, confirmed: false });
  }
  return { salaryTds, otherTds, unconfirmed, checks };
}

export type PersonalTax = {
  salary: bigint; salaryDetail: AnnualSalary; business: bigint; other: bigint; total: bigint;
  estimate: TaxEstimate;
  paid: { salaryTds: bigint; businessTds: bigint; challans: bigint; total: bigint };
  tdsChecks: TdsCheck[];
  /** Tax deducted counted above that is not matched both ways (Form 16 and statement): check before relying on it. */
  tdsUnconfirmed: bigint;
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
  const tds = reconcileTds(i.statementTds, countedCertificates(i.form16s).counted, i.statementRead);
  const paidTotal = tds.salaryTds + tds.otherTds + i.challansPaid;
  return {
    salary, salaryDetail, business, other, total, estimate, tdsChecks: tds.checks, tdsUnconfirmed: tds.unconfirmed,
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

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (23 Dec 2026, review D34-03): which Form 16 figures the assistant did not find (missing, empty or not a
 * number), in plain names, so the owner is told before saving. A missing figure is never taken as a found zero.
 */
export function missingForm16Fields(raw: unknown): string[] {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const names: Array<[string, string, "text" | "money" | "date"]> = [
    ["employerName", "employer", "text"], ["employerTan", "TAN", "text"], ["periodFrom", "from date", "date"], ["periodTo", "until date", "date"],
    ["grossSalary", "gross salary", "money"], ["standardDeduction", "standard deduction", "money"], ["taxableSalary", "taxable salary", "money"], ["tds", "tax deducted (Part A)", "money"],
  ];
  return names.filter(([k, , kind]) => {
    const v = r[k];
    if (v === null || v === undefined || String(v).trim() === "") return true;
    if (kind === "money") return !Number.isFinite(typeof v === "number" ? v : Number(String(v).replace(/[₹,\s]/g, "")));
    if (kind === "date") return !isDate(String(v).trim().slice(0, 10));
    return false;
  }).map(([, label]) => label);
}
