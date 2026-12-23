// Author: Ravi Shanker Vidapalapati
// Created (22 Dec 2026, tracker 1.76): the owner's own tax in My money (my-money-tax.ts): Form 16 checks, the
// assistant's reading made safe, the profit share, salary TDS not counted twice, and the tax worked out.
import test from "node:test";
import assert from "node:assert/strict";
import { annualSalary, checkForm16, countedCertificates, form16FromReading, missingForm16Fields, ownerShare, personalTax, reconcileTds, sameCertificate } from "../src/lib/my-money-tax.ts";
import { estimateTax } from "../src/lib/tax/advance-tax.ts";

const R = (r) => BigInt(Math.round(r * 100));
const good = {
  employerName: "Acme Software Pvt Ltd", employerTan: "HYDA12345B", periodFrom: "2026-04-01", periodTo: "2026-09-30",
  grossSalary: R(900000), exemptions: R(50000), standardDeduction: R(75000), otherDeductions: 0n, taxableSalary: R(775000), tds: R(40000),
};

test("a correct Form 16 passes; each wrong figure is named in plain words", () => {
  assert.deepEqual(checkForm16(good, 2026), []);
  assert.match(checkForm16({ ...good, employerName: " " }, 2026).join(), /employer's name/);
  assert.match(checkForm16({ ...good, employerTan: "HYD123" }, 2026).join(), /TAN looks wrong/);
  assert.match(checkForm16({ ...good, tds: R(-1) }, 2026).join(), /below zero/);
  assert.match(checkForm16({ ...good, taxableSalary: R(950000) }, 2026).join(), /more than the gross/);
  assert.match(checkForm16({ ...good, taxableSalary: R(700000) }, 2026).join(), /not ₹7,00,000/);
  assert.match(checkForm16({ ...good, tds: R(950000) }, 2026).join(), /Tax deducted cannot be more/);
});

test("the parts must add up to the rupee; a one-rupee rounding is allowed, two rupees is not", () => {
  assert.deepEqual(checkForm16({ ...good, taxableSalary: R(775001) }, 2026), []);
  assert.equal(checkForm16({ ...good, taxableSalary: R(775002) }, 2026).length, 1);
});

test("the period must sit inside the tax year, and From before To", () => {
  assert.match(checkForm16({ ...good, periodFrom: "2026-03-31" }, 2026).join(), /within the tax year/);
  assert.match(checkForm16({ ...good, periodTo: "2027-04-01" }, 2026).join(), /within the tax year/);
  assert.match(checkForm16({ ...good, periodFrom: "2026-10-01", periodTo: "2026-09-30" }, 2026).join(), /after the To date/);
  assert.match(checkForm16({ ...good, periodTo: "2026-02-30" }, 2026).join(), /real date/);
  assert.deepEqual(checkForm16({ ...good, periodFrom: null, periodTo: null }, 2026), [], "dates may be left empty");
});

test("the assistant's reading is made safe: bad numbers and dates become empty, never guessed", () => {
  const f = form16FromReading({ employerName: "  Acme  Ltd ", employerTan: "hyda12345b", periodFrom: "2026-04-01", periodTo: "not a date",
    grossSalary: "9,00,000", exemptions: null, standardDeduction: 75000, taxableSalary: -5, tds: "₹40,000.50" });
  assert.equal(f.employerName, "Acme Ltd");
  assert.equal(f.employerTan, "HYDA12345B");
  assert.equal(f.periodTo, null);
  assert.equal(f.grossSalary, R(900000));
  assert.equal(f.exemptions, 0n);
  assert.equal(f.taxableSalary, 0n, "a negative reading is not taken");
  assert.equal(f.tds, R(40000.5));
  assert.deepEqual(form16FromReading("rubbish").grossSalary, 0n);
  assert.equal(form16FromReading({ employerTan: "WRONG" }).employerTan, null);
});

test("your share of the profit is the net profit less the investors' shares; a loss stays a loss", () => {
  assert.equal(ownerShare(R(1000000), R(300000)), R(700000));
  assert.equal(ownerShare(R(-50000), 0n), R(-50000));
});

test("salary TDS already in the tax statement (same TAN as a Form 16) is counted once, from the statement", () => {
  const lines = [{ tan: "HYDA12345B", tds: R(40000) }, { tan: "MUMB54321C", tds: R(2500) }, { tan: "", tds: R(100) }, { tan: "x", tds: R(-5) }];
  const r = reconcileTds(lines, [good], true);
  assert.equal(r.salaryTds, R(40000));
  // Review D34 on D33-03 (23 Dec 2026): a line with no TAN is counted (and flagged); one below zero is not.
  assert.equal(r.otherTds, R(2600), "the ₹100 line with no TAN is counted, the one below zero is not");
  assert.equal(r.checks.find((c) => c.kind === "STATEMENT_NO_TAN").counted, R(100));
  assert.equal(r.checks[0].note, null, "they agree: nothing to flag");
  assert.equal(reconcileTds(lines, [], true).otherTds, R(42600), "with no Form 16 every line is other tax deducted");
  assert.equal(reconcileTds([{ tan: " hyda12345b ", tds: R(1) }], [good], true).otherTds, 0n, "TAN compared without case or spaces");
});

test("the tax: salary + business share + other income, at the proprietor's slabs, less everything already paid", () => {
  const t = personalTax({ taxYear: 2026, regime: "NEW", form16s: [good], businessShare: R(1200000), otherIncome: R(60000), statementTds: [{ tan: "MUMB54321C", tds: R(2500) }], statementRead: true, challansPaid: R(50000) });
  assert.equal(t.salary, R(775000));
  assert.equal(t.business, R(1200000));
  assert.equal(t.total, R(2035000));
  const expected = estimateTax({ legalForm: "PROPRIETORSHIP", income: R(2035000), taxYear: 2026, regime: "NEW" });
  assert.equal(t.estimate.total, expected.total);
  assert.equal(t.paid.total, R(92500));
  assert.equal(t.balance, expected.total - R(92500));
});

test("a business loss is not set against salary here; more paid than due shows as a negative balance", () => {
  const t = personalTax({ taxYear: 2026, regime: "NEW", form16s: [good], businessShare: R(-400000), otherIncome: 0n, statementTds: [], statementRead: false, challansPaid: R(500000) });
  assert.equal(t.business, 0n);
  assert.equal(t.total, R(775000));
  assert.ok(t.balance < 0n);
});

test("nothing at all: no income, no tax, nothing paid", () => {
  const t = personalTax({ taxYear: 2026, regime: "NEW", form16s: [], businessShare: 0n, otherIncome: 0n, statementTds: [], statementRead: false, challansPaid: 0n });
  assert.equal(t.total, 0n);
  assert.equal(t.estimate.total, 0n);
  assert.equal(t.balance, 0n);
});

// Added 22 Dec 2026 evening (owner's real Form 16: Assessment Year 2026-27, refused with only "status 400").
test("the tax year of a Form 16 comes from its period, not its assessment year", async () => {
  const { form16Year } = await import("../src/lib/my-money-tax.ts");
  assert.equal(form16Year({ periodFrom: "2025-04-01", periodTo: "2026-03-31" }), 2025, "Assessment Year 2026-27 is the year 2025-26");
  assert.equal(form16Year({ periodFrom: "2026-04-01", periodTo: "2026-09-30" }), 2026);
  assert.equal(form16Year({ periodFrom: "2025-10-01", periodTo: "2026-05-31" }), null, "spanning two years: no year");
  assert.equal(form16Year({ periodFrom: null, periodTo: "2026-03-31" }), null);
  assert.deepEqual(checkForm16({ ...good, periodFrom: "2025-04-01", periodTo: "2026-03-31" }, 2025), []);
});

test("a refusal from the assistant service gives its own reason, short and on one line", async () => {
  const { aiRefusalReason } = await import("../src/lib/my-money-tax.ts");
  assert.equal(aiRefusalReason({ type: "error", error: { type: "invalid_request_error", message: "model: \n x does not support PDF input" } }), "model: x does not support PDF input");
  assert.equal(aiRefusalReason({ error: { message: "a".repeat(500) } }).length, 200);
  assert.equal(aiRefusalReason(null), "");
  assert.equal(aiRefusalReason({ error: "text" }), "");
});

// Added 23 Dec 2026 (review D33-02/03/04).
test("D33-02: two employers in a year: one standard deduction for the year, not one per certificate", () => {
  const a = { ...good, employerName: "Employer A", employerTan: "HYDA11111A", grossSalary: R(800000), exemptions: 0n, standardDeduction: R(75000), taxableSalary: R(725000), tds: R(20000) };
  const b = { ...a, employerName: "Employer B", employerTan: "HYDB22222B", periodFrom: "2026-10-01", periodTo: "2027-03-31" };
  const y = annualSalary([a, b], "NEW");
  assert.equal(y.byCertificates, R(1450000), "what the certificates add up to on their own");
  assert.equal(y.income, R(1600000));
  assert.equal(y.standardDeduction, R(75000));
  assert.equal(y.taxable, R(1525000), "the review's figure: ₹75,000 more than before");
  const t = personalTax({ taxYear: 2026, regime: "NEW", form16s: [a, b], businessShare: 0n, otherIncome: 0n, statementTds: [], statementRead: false, challansPaid: 0n });
  assert.equal(t.salary, R(1525000));
  assert.equal(annualSalary([{ ...a, grossSalary: R(40000), taxableSalary: 0n, standardDeduction: R(40000) }], "NEW").standardDeduction, R(40000), "never more than the salary");
  assert.equal(annualSalary([], "NEW").taxable, 0n);
});

test("D33-04: professional tax is part of a genuine Form 16; it counts only under the old regime", () => {
  const pt = { ...good, otherDeductions: R(2500), taxableSalary: R(772500) };
  assert.deepEqual(checkForm16(pt, 2026), [], "a certificate with professional tax adds up");
  assert.match(checkForm16({ ...pt, otherDeductions: 0n }, 2026).join(), /other deductions is ₹7,75,000, not ₹7,72,500/);
  assert.match(checkForm16({ ...pt, otherDeductions: R(-1) }, 2026).join(), /Other deductions cannot be below zero/);
  assert.equal(annualSalary([pt], "OLD").taxable, R(900000 - 50000 - 50000 - 2500), "old regime: ₹50,000 standard deduction and professional tax");
  assert.equal(annualSalary([pt], "NEW").taxable, R(900000 - 50000 - 75000), "new regime: standard deduction only");
});

test("D33-03: Form 16 and the tax statement disagree for the same TAN: the difference is flagged, the statement's figure counted", () => {
  const r = reconcileTds([{ tan: "HYDA12345B", tds: R(50000) }], [good], true);
  assert.equal(r.salaryTds, R(50000));
  assert.match(r.checks[0].note, /Form 16 says ₹40,000, your tax statement says ₹50,000 \(a difference of ₹10,000\)/);
  const lower = reconcileTds([{ tan: "HYDA12345B", tds: R(30000) }], [good], true);
  assert.equal(lower.salaryTds, R(30000), "credit is what the department shows");
  assert.match(lower.checks[0].note, /difference of ₹10,000/);
  const missing = reconcileTds([{ tan: "MUMB54321C", tds: R(2500) }], [good], true);
  assert.equal(missing.salaryTds, R(40000));
  assert.match(missing.checks[0].note, /Not in your tax statement yet/);
  const notRead = reconcileTds([], [good], false);
  assert.equal(notRead.salaryTds, R(40000));
  assert.equal(notRead.checks[0].note, null, "no statement read: nothing to compare yet");
  assert.match(reconcileTds([], [{ ...good, employerTan: null }], true).checks[0].note, /No TAN/);
  assert.equal(reconcileTds([], [{ ...good, employerTan: null }], true).salaryTds, R(40000), "nothing in the statement it could be: counted, flagged");
});

test("D33-03: the assistant's tax payable is never taken as tax deducted: a missing TDS stays empty", () => {
  const f = form16FromReading({ employerName: "Acme", grossSalary: 900000, taxableSalary: 775000, tds: null, otherDeductions: 2500 });
  assert.equal(f.tds, 0n);
  assert.equal(f.otherDeductions, R(2500));
});

// Added 23 Dec 2026 (review D34 on D33-02 and D33-03).
test("D34/D33-02: a corrected certificate for the same employer and dates replaces the original", () => {
  const original = { ...good, grossSalary: R(800000), exemptions: 0n, taxableSalary: R(725000), tds: R(40000) };
  const corrected = { ...original, grossSalary: R(820000), taxableSalary: R(745000), tds: R(42000) };
  const y = annualSalary([original, corrected], "NEW");
  assert.equal(y.taxable, R(745000), "only the corrected one counts");
  assert.equal(y.replaced, 1);
  const t = personalTax({ taxYear: 2026, regime: "NEW", form16s: [original, corrected], businessShare: 0n, otherIncome: 0n, statementTds: [], statementRead: false, challansPaid: 0n });
  assert.equal(t.paid.salaryTds, R(42000), "the replaced certificate's tax deducted is not counted either");
  const other = { ...original, employerName: "Other Ltd", employerTan: "MUMB54321C" };
  assert.equal(countedCertificates([original, other]).counted.length, 2, "different employers both count");
  const rejoined = { ...original, periodFrom: "2026-10-01", periodTo: "2027-03-31" };
  assert.equal(countedCertificates([{ ...original, periodTo: "2026-09-30" }, rejoined]).counted.length, 2, "the same employer for separate dates both count");
});

test("D34/D33-02: the same employer is known by TAN, or by name where a TAN is missing; missing dates count as the same", () => {
  const a = { tan: "HYDA12345B", name: "Acme Software Pvt Ltd", from: "2026-04-01", to: "2026-09-30" };
  assert.equal(sameCertificate(a, { ...a, name: "ACME SOFTWARE PRIVATE LIMITED" }), true);
  assert.equal(sameCertificate(a, { ...a, tan: "MUMB54321C" }), false, "two TANs: two employers");
  assert.equal(sameCertificate({ ...a, tan: null }, { ...a, tan: null, name: "acme software ltd" }), true, "no TAN: the name decides");
  assert.equal(sameCertificate(a, { ...a, from: null }), true, "a missing date cannot tell them apart");
  assert.equal(sameCertificate(a, { ...a, from: "2026-10-01", to: "2027-03-31" }), false);
});

test("D34/D33-03: a statement line with no TAN is counted and flagged; a Form 16 with no TAN is not counted on top of it", () => {
  const noTanLine = reconcileTds([{ tan: "", tds: R(10000) }], [], true);
  assert.equal(noTanLine.otherTds, R(10000));
  assert.equal(noTanLine.unconfirmed, R(10000));
  const ambiguous = reconcileTds([{ tan: "HYDA12345B", tds: R(40000) }], [{ ...good, employerTan: null }], true);
  assert.equal(ambiguous.salaryTds + ambiguous.otherTds, R(40000), "never ₹80,000: the two may be the same tax");
  assert.match(ambiguous.checks.find((c) => c.kind === "EMPLOYER").note, /Add the employer's TAN/);
  const confirmed = reconcileTds([{ tan: "HYDA12345B", tds: R(40000) }], [good], true);
  assert.equal(confirmed.unconfirmed, 0n, "matched both ways: confirmed");
  assert.equal(reconcileTds([{ tan: "HYDA12345B", tds: R(50000) }], [good], true).unconfirmed, R(50000), "a difference is not confirmed");
});

test("D34-03: the figures the assistant did not find are named; a found zero is not missing", () => {
  assert.deepEqual(missingForm16Fields({ employerName: "Acme", employerTan: "HYDA12345B", periodFrom: "2026-04-01", periodTo: "2026-09-30", grossSalary: 900000, standardDeduction: 75000, taxableSalary: 825000, tds: 0 }), []);
  assert.deepEqual(missingForm16Fields({ employerName: "Acme", grossSalary: "9,00,000", taxableSalary: null, tds: "n/a", periodFrom: "soon" }),
    ["TAN", "from date", "until date", "standard deduction", "taxable salary", "tax deducted (Part A)"]);
  assert.equal(missingForm16Fields(null).length, 8);
});
