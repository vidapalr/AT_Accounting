import test from "node:test";
import assert from "node:assert/strict";
import { CHAPTERS, cleanChapters, draftAll, draftChapter, gapsIn, lakhs } from "../src/lib/bank-report/chapters.ts";

const facts = {
  company: "Abhiram Group", legalName: "Abhiram Textiles", legalForm: "PROPRIETORSHIP", owner: "Ravi", startedYear: null, booksSince: "01-04-2026",
  gstin: null, udyam: null,
  divisions: [{ name: "Retail", trade: "CLOTHING", branches: [{ name: "Kapra", city: "Hyderabad", openedOn: null }, { name: "Narasaraopet", city: "Narasaraopet", openedOn: null }] }],
  staff: 12, seats: [{ title: "CEO", holder: null }, { title: "HR Manager", holder: "Esha" }], products: 340, customers: 900, documents: ["GST registration"],
  purpose: "opening new branches", loan: 50_00_000_00n, ownMoney: 10_00_000_00n, emi: 1_08_000_00n, tenureMonths: 60, rateBp: 1100, averageDscr: 1.6,
  actualSales: 1_20_00_000_00n, actualMarginPct: 32.5, actualMonths: 12, stockValue: 35_00_000_00n, lastYearLabel: "2031-32", lastYearSales: 9_00_00_000_00n, lastYearProfit: 60_00_000_00n,
  plan: { perYear: [4, 6, 3], setupCost: 10_00_000_00n, firstStock: 20_00_000_00n, yearSales: 60_00_000_00n, monthlyCosts: 1_00_000_00n, partnerSharePct: 25, branchesAtEnd: 13, yearLabels: ["2027-28", "2028-29", "2029-30"] },
  factory: { startLabel: "2031-32", capex: 40_00_000_00n, yearSales: 80_00_000_00n, monthlyCosts: 3_00_000_00n, marginPct: 30 },
};

test("lakh and crore words", () => {
  assert.equal(lakhs(50_00_000_00n), "₹50 lakh");
  assert.equal(lakhs(1_25_00_000_00n), "₹1.25 crore");
  assert.equal(lakhs(45_000_00n), "₹45,000");
  assert.equal(lakhs(0n), "₹0");
});

test("drafts use the facts and leave gaps for what only the owner knows", () => {
  const all = draftAll(facts);
  assert.equal(Object.keys(all).length, CHAPTERS.length);
  assert.match(all.summary, /loan of ₹50 lakh for opening new branches/);
  assert.match(all.summary, /13 more branches/);
  assert.match(all.summary, /1\.60/);
  assert.match(all.business, /proprietorship run by Ravi/);
  assert.match(all.business, /Hyderabad and Narasaraopet/);
  assert.ok(gapsIn(all.business).includes("year the business started"));
  assert.match(all.expansion, /4 in 2027-28, 6 in 2028-29 and 3 in 2029-30/);
  assert.match(all.expansion, /25% of the set-up/);
  assert.match(all.team, /Esha as HR Manager/);
  assert.match(all.factory, /From 2031-32/);
});

test("no plan, no factory, no sales: chapters say so with gaps, never 'undefined'", () => {
  const bare = { ...facts, owner: null, divisions: [], actualSales: 0n, loan: 0n, plan: { ...facts.plan, perYear: [] }, factory: { ...facts.factory, startLabel: null }, averageDscr: null };
  for (const c of CHAPTERS) {
    const t = draftChapter(c.key, bare);
    assert.ok(t.length > 20, c.key);
    assert.doesNotMatch(t, /undefined|NaN|null/);
  }
  assert.ok(gapsIn(draftChapter("summary", bare)).includes("loan amount"));
});

test("saved chapters: known keys only, trimmed, empty dropped", () => {
  assert.deepEqual(cleanChapters({ summary: "  Hi  ", nope: "x", market: "  " }), { summary: "Hi" });
  assert.deepEqual(cleanChapters("bad"), {});
});
