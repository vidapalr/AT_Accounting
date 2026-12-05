import test from "node:test";
import assert from "node:assert/strict";
import { buildReport, emiFor, repaymentSchedule, inputsFromJson, inputsToJson, nextFinancialYearStart, yearLabel, bp } from "../src/lib/bank-report/engine.ts";

const L = (r) => BigInt(r) * 100n; // rupees -> paise
const actuals = {
  months: 6, from: "2026-06-01", to: "2026-11-30",
  netSales: L(1200000), costOfGoods: L(840000), runningExpenses: L(180000), depreciation: L(10000), interest: 0n,
  cashBank: L(150000), receivables: L(20000), inventory: L(300000), otherCurrentAssets: L(10000), fixedAssetsNet: L(200000), otherAssets: 0n,
  payables: L(120000), otherCurrentLiabilities: L(30000), loans: 0n,
};
const inputs = {
  purpose: "New branch", loanAmount: L(1000000), rateBp: 1100, tenureMonths: 60, moratoriumMonths: 6,
  costLines: [{ label: "Fit-out", amount: L(800000), kind: "FIXED" }, { label: "Stock", amount: L(500000), kind: "WORKING" }],
  ownMoney: L(300000), projectSales: L(1500000), firstYearSales: null, monthlyRunningCosts: null,
  salesGrowthBp: 1000, expenseGrowthBp: 700, grossMarginBp: null, depreciationBp: 1500, taxBp: 2500, years: 5,
  stockDays: null, debtorDays: null, creditorDays: null, startsOn: "2027-04-01",
};

test("EMI matches the bank formula", () => {
  // ₹10,00,000 at 11% over 54 months ≈ ₹23,561 a month
  const e = Number(emiFor(L(1000000), 1100, 54)) / 100;
  assert.ok(Math.abs(e - 23561.49) < 0.01, String(e));
  assert.equal(emiFor(0n, 1100, 12), 0n);
  assert.equal(emiFor(L(1200), 0, 12), L(100));
});

test("repayment clears the loan exactly by the last month", () => {
  const { rows } = repaymentSchedule(L(1000000), 1100, 60, 6, 5, []);
  assert.equal(rows[4].closing, 0n);
  assert.equal(rows.reduce((s, r) => s + r.principal, 0n), L(1000000));
  // interest-only months: nothing repaid in the first six months
  assert.ok(rows[0].principal > 0n && rows[0].principal < rows[1].principal);
});

test("loan longer than the report leaves a balance; holiday as long as the loan repays at the end", () => {
  const { rows } = repaymentSchedule(L(100000), 1200, 84, 0, 5, []);
  assert.ok(rows[4].closing > 0n);
  const h = repaymentSchedule(L(100000), 1200, 12, 12, 2, []);
  assert.equal(h.rows[1].closing, 0n);
});

test("projected balance sheet always balances and cash follows the cash flow", () => {
  const r = buildReport(actuals, inputs);
  assert.equal(r.years.length, 6);
  for (const y of r.years) assert.equal(y.totalAssets, y.totalLiabilities, y.label);
  for (let k = 1; k < r.years.length; k++) assert.equal(r.years[k].cash - r.years[k - 1].cash, r.years[k].flow.net);
  assert.equal(r.projectCost, L(1300000));
  assert.equal(r.years[0].sales, L(2400000)); // six months scaled to a year
  assert.ok(r.warnings.some((w) => w.includes("6 months")));
  assert.equal(r.years[1].label, "2027-28");
  assert.ok(r.years[1].projected && !r.years[0].projected);
  assert.ok(r.averageDscr !== null);
});

test("no sales yet: uses typed first-year sales, never divides by zero", () => {
  const empty = { ...actuals, months: 0, netSales: 0n, costOfGoods: 0n, runningExpenses: 0n, depreciation: 0n, inventory: 0n, receivables: 0n, payables: 0n };
  const r = buildReport(empty, { ...inputs, firstYearSales: L(2000000), monthlyRunningCosts: L(40000), projectSales: 0n });
  assert.equal(r.years[1].sales, L(2200000));
  assert.equal(r.years[1].expenses, L(513600));
  assert.ok(r.warnings.some((w) => w.includes("30% gross margin")));
  for (const y of r.years) assert.equal(y.totalAssets, y.totalLiabilities);
  const z = buildReport(empty, { ...inputs, loanAmount: 0n, ownMoney: 0n, costLines: [], projectSales: 0n });
  assert.equal(z.years[1].dscr, null);
  assert.equal(z.emi, 0n);
});

test("warns when loan plus own money differs from the project cost, and when cash runs short", () => {
  const r = buildReport(actuals, { ...inputs, ownMoney: 0n, projectSales: 0n, salesGrowthBp: -5000 });
  assert.ok(r.warnings.some((w) => w.includes("not equal to the project cost")));
  assert.ok(r.warnings.some((w) => w.includes("run short") || w.includes("DSCR")));
});

test("saved inputs read back the same; bad JSON falls back to defaults", () => {
  const back = inputsFromJson(inputsToJson(inputs), "2030-04-01");
  assert.deepEqual(back, inputs);
  const d = inputsFromJson("{oops", "2027-04-01");
  assert.equal(d.loanAmount, 0n);
  assert.equal(d.years, 5);
  assert.equal(d.startsOn, "2027-04-01");
});

test("year labels and rounding", () => {
  assert.equal(nextFinancialYearStart("2026-12-05"), "2027-04-01");
  assert.equal(nextFinancialYearStart("2027-02-10"), "2027-04-01");
  assert.equal(yearLabel("2027-04-01", 2), "2029-30");
  assert.equal(bp(L(100), 1250), L(12) + 50n);
});
