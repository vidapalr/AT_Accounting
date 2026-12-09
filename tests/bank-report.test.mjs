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
  purpose: "New branch", loanKind: "TERM", odUseBp: 10000, loanAmount: L(1000000), rateBp: 1100, tenureMonths: 60, moratoriumMonths: 6,
  costLines: [{ label: "Fit-out", amount: L(800000), kind: "FIXED" }, { label: "Stock", amount: L(500000), kind: "WORKING" }],
  ownMoney: L(300000), projectSales: L(1500000), firstYearSales: null, monthlyRunningCosts: null,
  salesGrowthBp: 1000, expenseGrowthBp: 700, grossMarginBp: null, depreciationBp: 1500, taxBp: 2500, years: 5,
  stockDays: null, debtorDays: null, creditorDays: null, startsOn: "2027-04-01",
  expansion: { perYear: [], setupCost: L(500000), firstStock: L(800000), yearSales: L(3000000), monthlyCosts: L(80000), partnerShareBp: 2500 },
  factory: { startYear: 0, capex: 0n, yearSales: 0n, marginBp: 2500, monthlyCosts: 0n },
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

import { planByYear, NO_FACTORY } from "../src/lib/bank-report/engine.ts";

test("expansion: openings earn half a year, then full years growing; partners pay their share of set-up and stock", () => {
  const e = { perYear: [4, 6, 3], setupCost: 1_000_000_00n, firstStock: 2_000_000_00n, yearSales: 6_000_000_00n, monthlyCosts: 1_00_000_00n, partnerShareBp: 2500 };
  const p = planByYear(e, NO_FACTORY, 4, 1000);
  assert.deepEqual(p.map((y) => y.branchesAtEnd), [4, 10, 13, 13]);
  assert.equal(p[0].branchSales, 4n * 3_000_000_00n); // half year
  assert.equal(p[1].branchSales, 4n * 6_000_000_00n + 6n * 3_000_000_00n);
  assert.equal(p[2].branchSales, 4n * 6_600_000_00n + 6n * 6_000_000_00n + 3n * 3_000_000_00n); // first cohort grew 10%
  assert.equal(p[0].branchCosts, 4n * 6n * 1_00_000_00n);
  assert.equal(p[0].setup, 4_000_000_00n);
  assert.equal(p[0].partnerMoney, 3_000_000_00n); // 25% of 4 × (10 lakh + 20 lakh)
  assert.equal(p[3].setup, 0n);
});

test("factory: starts in its year with half a year, capex once; none when start year is 0", () => {
  const f = { startYear: 3, capex: 50_00_000_00n, yearSales: 1_00_00_000_00n, marginBp: 3000, monthlyCosts: 5_00_000_00n };
  const p = planByYear({ perYear: [], setupCost: 0n, firstStock: 0n, yearSales: 0n, monthlyCosts: 0n, partnerShareBp: 0 }, f, 4, 1000);
  assert.deepEqual(p.map((y) => y.factorySales), [0n, 0n, 50_00_000_00n, 1_00_00_000_00n]);
  assert.deepEqual(p.map((y) => y.factoryCapex), [0n, 0n, 50_00_000_00n, 0n]);
  assert.equal(p[2].factoryCosts, 30_00_000_00n);
  assert.ok(planByYear({ perYear: [], setupCost: 0n, firstStock: 0n, yearSales: 0n, monthlyCosts: 0n, partnerShareBp: 0 }, NO_FACTORY, 3, 0).every((y) => y.factorySales === 0n && y.branchSales === 0n));
});

test("report with branches and a factory still balances every year; partner money comes in as funds", () => {
  const r = buildReport(actuals, { ...inputs, years: 5,
    expansion: { perYear: [3, 5, 4], setupCost: L(1000000), firstStock: L(1500000), yearSales: L(5000000), monthlyCosts: L(150000), partnerShareBp: 2500 },
    factory: { startYear: 5, capex: L(4000000), yearSales: L(8000000), marginBp: 3000, monthlyCosts: L(300000) } });
  for (const y of r.years) assert.equal(y.totalAssets, y.totalLiabilities);
  assert.equal(r.plan[0].partnerMoney, L(1875000));
  assert.equal(r.years[1].flow.ownIn, inputs.ownMoney + L(1875000));
  assert.equal(r.years[1].flow.capex, -(L(800000) + L(3000000)));
  assert.equal(r.years[5].flow.capex, -L(4000000));
  assert.ok(r.years[5].sales > r.years[4].sales);
});

test("overdraft: limit stays, interest on the share used, nothing repaid, still balances", () => {
  const r = buildReport(actuals, { ...inputs, loanKind: "OD", odUseBp: 8000, rateBp: 1000, loanAmount: L(5000000), ownMoney: L(1000000), costLines: [] });
  assert.equal(r.emi, 0n);
  assert.ok(r.repayment.every((y) => y.principal === 0n && y.closing === L(5000000) && y.interest === L(400000)));
  assert.ok(r.years.slice(1).every((y) => y.termLoan === L(5000000)));
  for (const y of r.years) assert.equal(y.totalAssets, y.totalLiabilities);
  assert.ok(!r.warnings.some((w) => w.includes("interest-only months")));
});
