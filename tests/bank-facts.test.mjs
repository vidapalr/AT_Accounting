import test from "node:test";
import assert from "node:assert/strict";
import { checkFacts, checkPlan, cleanFacts, moneyOf, unconfirmed } from "../src/lib/bank-report/facts.ts";
import { draftChapter } from "../src/lib/bank-report/chapters.ts";

const refs = { thisYear: 2026, booksStartYear: 2025, averageBillPaise: 1_500_00n, billCount: 400 };

test("errors that block saving: upside-down prices, future year, year after the books start, not a number", () => {
  const f = checkFacts({ price_low: "2000", price_high: "500", started_year: "2027", population: "lots" }, refs);
  assert.ok(f.some((x) => x.key === "price_high" && x.level === "error"));
  assert.ok(f.some((x) => x.key === "started_year" && x.level === "error"));
  assert.ok(f.some((x) => x.key === "population" && x.level === "error"));
  assert.ok(checkFacts({ started_year: "2026" }, refs).some((x) => /books already have entries from 2025/.test(x.text)));
  assert.deepEqual(checkFacts({ started_year: "2019", price_low: "199", price_high: "4999" }, refs), []);
});

test("warnings show both numbers: usual bill far from the books' average", () => {
  const f = checkFacts({ usual_bill: "3,000" }, refs);
  assert.equal(f.length, 1);
  assert.equal(f[0].level, "warn");
  assert.match(f[0].text, /₹3,000.*₹1,500.*400 bills/);
  assert.deepEqual(checkFacts({ usual_bill: "1400" }, refs), []);
  assert.deepEqual(checkFacts({ usual_bill: "3000" }, { ...refs, billCount: 5 }), []); // too few bills to judge
});

test("a tick counts only for the exact warning; changing the figure brings it back", () => {
  const f1 = checkFacts({ usual_bill: "3000" }, refs);
  const ticked = { usual_bill: f1[0].text };
  assert.equal(unconfirmed(f1, ticked).length, 0);
  const f2 = checkFacts({ usual_bill: "3500" }, refs);
  assert.equal(unconfirmed(f2, ticked).length, 1);
});

test("plan figures against the books", () => {
  const base = { marginPct: 32, salesGrowthPct: 10, branchYearSales: 60_00_000_00n, branchMonthlyCosts: 1_00_000_00n, newBranches: 13, partnerSharePct: 25, factoryMarginPct: 30, factoryStarts: true, dscr: 1.6, loan: 50_00_000_00n, projectCost: 80_00_000_00n };
  const r = { actualMarginPct: 33, actualSalesPerBranchYear: 50_00_000_00n, actualCostsPerBranchMonth: 1_20_000_00n };
  assert.deepEqual(checkPlan(base, r), []);
  const bad = checkPlan({ ...base, marginPct: 45, salesGrowthPct: 40, branchYearSales: 90_00_000_00n, branchMonthlyCosts: 50_000_00n, dscr: 1.1, loan: 90_00_000_00n }, r);
  for (const k of ["plan_margin", "plan_growth", "plan_branch_sales", "plan_branch_costs", "plan_dscr", "plan_loan"]) assert.ok(bad.some((x) => x.key === k), k);
  assert.ok(checkPlan({ ...base, branchMonthlyCosts: 0n }, { actualMarginPct: null, actualSalesPerBranchYear: null, actualCostsPerBranchMonth: null }).some((x) => /no running costs/.test(x.text)));
});

test("typed facts go into the chapter; missing ones stay as gaps; optional ones vanish", () => {
  const f = { company: "A", legalName: "A", legalForm: null, owner: "R", startedYear: null, booksSince: null, gstin: null, udyam: null, divisions: [], staff: 1, seats: [], products: 0, customers: 0, documents: [],
    purpose: "x", loan: 0n, ownMoney: 0n, emi: 0n, tenureMonths: 60, rateBp: 1000, averageDscr: null, actualSales: 0n, actualMarginPct: null, actualMonths: 0, stockValue: 0n, lastYearLabel: null, lastYearSales: null, lastYearProfit: null,
    plan: { perYear: [], setupCost: 0n, firstStock: 0n, yearSales: 0n, monthlyCosts: 0n, partnerSharePct: 0, branchesAtEnd: 0, yearLabels: [] }, factory: { startLabel: null, capex: 0n, yearSales: 0n, monthlyCosts: 0n, marginPct: 25 } };
  const t = draftChapter("products", f, { price_low: "199", price_high: "4999" });
  assert.match(t, /from ₹199 to ₹4,999; most sales are around \[usual bill value\]/);
  const m = draftChapter("market", f, { population: "250000", peak_months: "Sankranti and wedding season" });
  assert.match(m, /population of about 2,50,000/);
  assert.doesNotMatch(m, /other market facts/);
  assert.match(draftChapter("business", f, { started_year: "2019" }), /started in 2019/);
});

test("facts: known keys only; money reading", () => {
  assert.deepEqual(cleanFacts({ price_low: " 199 ", junk: "x", towns: "" }), { price_low: "199" });
  assert.equal(moneyOf("1,200.50"), 120050n);
  assert.equal(moneyOf("abc"), null);
});
