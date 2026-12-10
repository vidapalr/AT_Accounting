import test from "node:test";
import assert from "node:assert/strict";
import {
  defaultMonth, drawingPower, monthRange, packChecks, packFromJson, packText, packToJson, paiseToText, previousMonth,
  readTerms, rupeesToPaise, unpaidOlderThan, DEFAULT_TERMS,
} from "../src/lib/bank-pack-core.ts";

const fmt = (p) => `Rs${Number(p) / 100}`;
const base = {
  month: "2026-11", from: "2026-11-01", to: "2026-11-30", partial: false, sales: 10_00_000_00n, returns: 0n, purchases: 6_00_000_00n,
  purchaseBills: 4, costOfGoods: 7_00_000_00n, gross: 3_00_000_00n, runningExpenses: 1_00_000_00n, operating: 2_00_000_00n, setupCosts: 0n,
  net: 2_00_000_00n, openingStock: 21_00_000_00n, closingStock: 20_00_000_00n, stockInBooks: 20_00_000_00n, minusItems: 0,
  debtors: 3_00_000_00n, debtorsOld: 50_000_00n, creditors: 4_00_000_00n, loans: 0n, cash: 1_00_000_00n,
  totalAssets: 24_00_000_00n, totalLiabilitiesAndCapital: 24_00_000_00n, assets: [], liabilities: [], capital: [], profitToDate: 0n,
};

test("drawing power: paid stock less margin plus young debts less margin, capped by the limit", () => {
  const t = { ...DEFAULT_TERMS, limitPaise: 15_00_000_00n };
  const dp = drawingPower(base, t, 12_00_000_00n);
  assert.equal(dp.paidStock, 16_00_000_00n); // 20L - 4L
  assert.equal(dp.fromStock, 12_00_000_00n); // 75%
  assert.equal(dp.goodDebts, 2_50_000_00n); // 3L - 0.5L
  assert.equal(dp.fromDebts, 1_50_000_00n); // 60%
  assert.equal(dp.drawingPower, 13_50_000_00n);
  assert.equal(dp.canDraw, 13_50_000_00n); // below the 15L limit
  assert.equal(dp.headroom, 1_50_000_00n);
  assert.equal(drawingPower(base, { ...t, limitPaise: 10_00_000_00n }, null).canDraw, 10_00_000_00n);
});

test("drawing power edge cases: suppliers owed more than stock, no limit, debts not counted, old debts above total", () => {
  const dp = drawingPower({ ...base, creditors: 30_00_000_00n }, DEFAULT_TERMS, null);
  assert.equal(dp.paidStock, 0n);
  assert.equal(dp.fromStock, 0n);
  assert.equal(dp.canDraw, null);
  assert.equal(dp.headroom, null);
  assert.equal(drawingPower(base, { ...DEFAULT_TERMS, debtorDays: 0 }, null).goodDebts, 0n);
  assert.equal(drawingPower({ ...base, debtorsOld: 9_00_000_00n }, DEFAULT_TERMS, null).goodDebts, 0n);
  assert.equal(drawingPower({ ...base, debtors: -5_00n }, DEFAULT_TERMS, null).fromDebts, 0n);
});

test("checks: unbalanced books and a future month are errors; stock mismatch and over-drawing are warnings", () => {
  const t = { ...DEFAULT_TERMS, limitPaise: 10_00_000_00n };
  const bad = { ...base, totalLiabilitiesAndCapital: base.totalAssets + 1n, stockInBooks: 19_00_000_00n, minusItems: 2 };
  const dp = drawingPower(bad, t, 12_00_000_00n);
  const f = packChecks(bad, dp, t, "2026-12-10", fmt);
  assert.ok(f.some((x) => x.level === "error" && /does not balance/.test(x.text)));
  assert.ok(f.some((x) => x.level === "warn" && /stock account in the books/.test(x.text)));
  assert.ok(f.some((x) => x.level === "warn" && /below zero/.test(x.text)));
  assert.ok(f.some((x) => x.level === "warn" && /more than you can draw/.test(x.text)));
  assert.ok(f.some((x) => x.level === "warn" && /more than the limit/.test(x.text)));
  const fut = packChecks({ ...base, from: "2027-01-01" }, drawingPower(base, t, null), t, "2026-12-10", fmt);
  assert.ok(fut.some((x) => x.level === "error" && /not started/.test(x.text)));
  const ok = packChecks(base, drawingPower(base, t, 5_00_000_00n), t, "2026-12-10", fmt);
  assert.equal(ok.filter((x) => x.level !== "note").length, 0);
  assert.ok(packChecks({ ...base, stockInBooks: base.closingStock - 50_00n }, drawingPower(base, t, null), t, "2026-12-10", fmt).every((x) => !/stock account/.test(x.text)));
});

test("months, money text and terms", () => {
  assert.deepEqual(monthRange("2028-02"), { from: "2028-02-01", to: "2028-02-29" });
  assert.equal(monthRange("2026-13"), null);
  assert.equal(monthRange("26-1"), null);
  assert.equal(previousMonth("2026-01"), "2025-12");
  assert.equal(defaultMonth("2026-12-10"), "2026-11");
  assert.equal(rupeesToPaise("₹25,00,000"), 2_50_00_000_00n / 10n);
  assert.equal(rupeesToPaise("12.5"), 1250n);
  assert.equal(rupeesToPaise("abc"), null);
  assert.equal(rupeesToPaise(""), null);
  assert.equal(paiseToText(2_50_000_00n), "250000");
  assert.equal(paiseToText(12345n), "123.45");
  const t = readTerms({ bank_od_limit: "2500000", bank_stock_margin_pct: "30", bank_debtor_margin_pct: "x", bank_debtor_days: "" });
  assert.deepEqual(t, { limitPaise: 2_500_000_00n, stockMarginPct: 30, debtorMarginPct: 40, debtorDays: 90 });
});

test("old debts: payments clear the oldest bills first", () => {
  const bills = [{ date: "2026-07-01", amount: 1000n }, { date: "2026-08-01", amount: 2000n }, { date: "2026-11-20", amount: 500n }];
  assert.equal(unpaidOlderThan(bills, 0n, "2026-11-30", 90), 3000n);
  assert.equal(unpaidOlderThan(bills, 1500n, "2026-11-30", 90), 1500n);
  assert.equal(unpaidOlderThan(bills, 5000n, "2026-11-30", 90), 0n);
  assert.equal(unpaidOlderThan(bills, 0n, "2026-11-30", 0), 0n);
  assert.equal(unpaidOlderThan([], 100n, "2026-11-30", 90), 0n);
});

test("a saved version reads back exactly, and the WhatsApp text has the headline figures", () => {
  const t = { ...DEFAULT_TERMS, limitPaise: 15_00_000_00n };
  const back = packFromJson(packToJson({ f: base, terms: t, used: 12_00_000_00n }));
  assert.deepEqual(back, { f: base, terms: t, used: 12_00_000_00n });
  assert.equal(packFromJson("not json"), null);
  const text = packText({ brandName: "Test Co", monthLabel: "November 2026", version: 2, f: base, dp: drawingPower(base, t, null) }, fmt);
  assert.match(text, /version 2/);
  assert.match(text, /Closing stock \(at cost\)/);
  assert.match(text, /Drawing power/);
});
