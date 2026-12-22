/**
 * Author: Ravi Shanker Vidapalapati
 * Created (22 Dec 2026, tracker 1.76, owner 19 Dec 20:16; decided 19 Dec 20:50: tax year 2026-27, new tax regime, the
 * owner uploads Form 16): the owner's own income tax for one tax year, from the salary on Form 16, the owner's share of
 * the business profit and other income in My money. Pure (no database), so every rule is tested. Money in paise.
 *
 * - Salary: "taxable salary" as Form 16 Part B states it (the employer already took the standard deduction), added up
 *   over every Form 16 of the year. Tax the employers deducted (TDS) is paid already.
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

export type Form16Figures = {
  employerName: string; employerTan: string | null; periodFrom: string | null; periodTo: string | null;
  grossSalary: bigint; exemptions: bigint; standardDeduction: bigint; taxableSalary: bigint; tds: bigint;
};

export type PersonalTax = {
  salary: bigint; business: bigint; other: bigint; total: bigint;
  estimate: TaxEstimate;
  paid: { salaryTds: bigint; businessTds: bigint; challans: bigint; total: bigint };
  /** Positive: still to pay; negative: paid more than the tax (a refund, if the return agrees). */
  balance: bigint;
};

export function personalTax(i: {
  taxYear: number; regime: Regime; form16s: Form16Figures[]; businessShare: bigint; otherIncome: bigint;
  businessTds: bigint; challansPaid: bigint;
}): PersonalTax {
  const salary = i.form16s.reduce((t, f) => t + (f.taxableSalary > 0n ? f.taxableSalary : 0n), 0n);
  // A loss in the business is not set against salary here (the return decides that); it counts as nothing.
  const business = i.businessShare > 0n ? i.businessShare : 0n;
  const other = i.otherIncome > 0n ? i.otherIncome : 0n;
  const total = salary + business + other;
  const estimate = estimateTax({ legalForm: "PROPRIETORSHIP", income: total, taxYear: i.taxYear, regime: i.regime });
  const salaryTds = i.form16s.reduce((t, f) => t + (f.tds > 0n ? f.tds : 0n), 0n);
  const paidTotal = salaryTds + i.businessTds + i.challansPaid;
  return { salary, business, other, total, estimate, paid: { salaryTds, businessTds: i.businessTds, challans: i.challansPaid, total: paidTotal }, balance: estimate.total - paidTotal };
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

/**
 * TDS in the business's tax statement that is not already on a Form 16. For a proprietor the statement is under the
 * owner's own PAN, so it can carry the employer's salary TDS too; a line whose TAN matches a Form 16's employer TAN is
 * that same salary TDS and is left out, so it is not counted twice. A line with no TAN is kept (it is not salary).
 */
export function statementTdsOutsideForm16(lines: Array<{ tan: string; tds: bigint }>, form16s: Form16Figures[]): bigint {
  const tans = new Set(form16s.map((f) => (f.employerTan ?? "").trim().toUpperCase()).filter(Boolean));
  return lines.reduce((t, l) => (tans.has(l.tan.trim().toUpperCase()) || l.tds <= 0n ? t : t + l.tds), 0n);
}

/** The owner's share of the business's net profit: the profit less what the investors' agreements give them. */
export function ownerShare(netProfit: bigint, investorShares: bigint): bigint {
  return netProfit - investorShares;
}

const TAN = /^[A-Z]{4}\d{5}[A-Z]$/;

/**
 * The Form 16 figures checked, as typed or as read by the assistant: plain words for what is wrong, never guessed.
 * Taxable salary must not be more than gross salary; the parts must add up (gross - exemptions - standard deduction =
 * taxable, to the rupee) when all are given; the period must fall in the tax year.
 */
export function checkForm16(f: Form16Figures, taxYear: number): string[] {
  const problems: string[] = [];
  if (f.employerName.trim().length < 2) problems.push("Type the employer's name.");
  if (f.employerTan && !TAN.test(f.employerTan)) problems.push("The employer's TAN looks wrong (10 letters and digits, like HYDA12345B).");
  for (const [k, v] of Object.entries({ "Gross salary": f.grossSalary, Exemptions: f.exemptions, "Standard deduction": f.standardDeduction, "Taxable salary": f.taxableSalary, "Tax deducted": f.tds })) {
    if (v < 0n) problems.push(`${k} cannot be below zero.`);
  }
  if (f.grossSalary > 0n && f.taxableSalary > f.grossSalary) problems.push("Taxable salary cannot be more than the gross salary.");
  if (f.grossSalary > 0n) {
    const worked = f.grossSalary - f.exemptions - f.standardDeduction;
    const diff = worked - f.taxableSalary;
    if (diff > 100n || diff < -100n) problems.push(`Gross salary less exemptions less standard deduction is ₹${rupees(worked < 0n ? 0n : worked)}, not ₹${rupees(f.taxableSalary)}. Check the figures against Form 16 Part B.`);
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
    taxableSalary: money(r.taxableSalary), tds: money(r.tds),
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
