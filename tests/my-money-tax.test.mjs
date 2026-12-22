// Author: Ravi Shanker Vidapalapati
// Created (22 Dec 2026, tracker 1.76): the owner's own tax in My money (my-money-tax.ts): Form 16 checks, the
// assistant's reading made safe, the profit share, salary TDS not counted twice, and the tax worked out.
import test from "node:test";
import assert from "node:assert/strict";
import { checkForm16, form16FromReading, ownerShare, personalTax, statementTdsOutsideForm16 } from "../src/lib/my-money-tax.ts";
import { estimateTax } from "../src/lib/tax/advance-tax.ts";

const R = (r) => BigInt(Math.round(r * 100));
const good = {
  employerName: "Acme Software Pvt Ltd", employerTan: "HYDA12345B", periodFrom: "2026-04-01", periodTo: "2026-09-30",
  grossSalary: R(900000), exemptions: R(50000), standardDeduction: R(75000), taxableSalary: R(775000), tds: R(40000),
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

test("salary TDS already in the tax statement (same TAN as a Form 16) is not counted twice", () => {
  const lines = [{ tan: "HYDA12345B", tds: R(40000) }, { tan: "MUMB54321C", tds: R(2500) }, { tan: "", tds: R(100) }, { tan: "x", tds: R(-5) }];
  assert.equal(statementTdsOutsideForm16(lines, [good]), R(2600));
  assert.equal(statementTdsOutsideForm16(lines, []), R(42600), "with no Form 16 every line counts");
  assert.equal(statementTdsOutsideForm16([{ tan: " hyda12345b ", tds: R(1) }], [good]), 0n, "TAN compared without case or spaces");
});

test("the tax: salary + business share + other income, at the proprietor's slabs, less everything already paid", () => {
  const t = personalTax({ taxYear: 2026, regime: "NEW", form16s: [good], businessShare: R(1200000), otherIncome: R(60000), businessTds: R(2500), challansPaid: R(50000) });
  assert.equal(t.salary, R(775000));
  assert.equal(t.business, R(1200000));
  assert.equal(t.total, R(2035000));
  const expected = estimateTax({ legalForm: "PROPRIETORSHIP", income: R(2035000), taxYear: 2026, regime: "NEW" });
  assert.equal(t.estimate.total, expected.total);
  assert.equal(t.paid.total, R(92500));
  assert.equal(t.balance, expected.total - R(92500));
});

test("a business loss is not set against salary here; more paid than due shows as a negative balance", () => {
  const t = personalTax({ taxYear: 2026, regime: "NEW", form16s: [good], businessShare: R(-400000), otherIncome: 0n, businessTds: 0n, challansPaid: R(500000) });
  assert.equal(t.business, 0n);
  assert.equal(t.total, R(775000));
  assert.ok(t.balance < 0n);
});

test("nothing at all: no income, no tax, nothing paid", () => {
  const t = personalTax({ taxYear: 2026, regime: "NEW", form16s: [], businessShare: 0n, otherIncome: 0n, businessTds: 0n, challansPaid: 0n });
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
