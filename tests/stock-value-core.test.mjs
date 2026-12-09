import test from "node:test";
import assert from "node:assert/strict";
import { copyColumns, markupValue, parsePercent, plusPercent, times, totals, unitCost, valueRows } from "../src/lib/stock-value-core.ts";

const I = (variantId, placeId, qty, cost, latest = null, sell = null) => ({
  variantId, sku: `S${variantId}`, name: `Item ${variantId}`, placeId, placeName: `Place ${placeId}`,
  qtyMilli: BigInt(qty * 1000), costPaise: BigInt(cost), latestUnitPaise: latest === null ? null : BigInt(latest), sellUnitPaise: sell === null ? null : BigInt(sell),
});

test("whole company adds every place into one line per item; by place keeps them apart", () => {
  const items = [I(1, 10, 4, 40000, 11000, 15000), I(1, 20, 6, 60000, 11000, 15000), I(2, 10, 2, 5000)];
  const c = valueRows(items, "company");
  assert.equal(c.length, 2);
  assert.equal(c[0].qtyMilli, 10000n);
  assert.equal(c[0].costPaise, 100000n);
  assert.equal(c[0].unitCostPaise, 10000n);
  assert.equal(c[0].latestPaise, 110000n);
  assert.equal(c[0].sellingPaise, 150000n);
  assert.equal(c[0].place, "All places");
  assert.equal(valueRows(items, "place").length, 3);
});

test("empty places are dropped; stock below zero is shown but valued at nothing", () => {
  const rows = valueRows([I(1, 10, 0, 0), I(2, 10, -3, 900, 300, 500)], "place");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].minus, true);
  assert.equal(rows[0].costPaise, 0n);
  assert.equal(rows[0].latestPaise, null);
  assert.deepEqual(valueRows([], "company"), []);
});

test("markup: % for all, own figure per item, never below zero", () => {
  const r = { key: "1", costPaise: 100000n, minus: false };
  assert.equal(markupValue(r, 1000, {}), 110000n);
  assert.equal(markupValue(r, 1000, { 1: 125000n }), 125000n);
  assert.equal(markupValue(r, 1000, { 1: -5n }), 0n);
  assert.equal(markupValue({ ...r, minus: true }, 1000, {}), 0n);
});

test("totals leave out minus rows, count missing prices", () => {
  const rows = valueRows([I(1, 10, 10, 100000, 11000, 15000), I(2, 10, 2, 5000), I(3, 10, -1, 0)], "company");
  const t = totals(rows, 1000, {});
  assert.equal(t.cost, 105000n);
  assert.equal(t.latest, 110000n + 5000n); // item 2 never bought on a bill: counted at cost
  assert.equal(t.selling, 150000n);
  assert.equal(t.markup, 115500n);
  assert.deepEqual([t.minusRows, t.noLatest, t.noSelling], [1, 1, 1]);
});

test("rounding and percent reading", () => {
  assert.equal(times(3333n, 1500n), 5000n); // 33.33 × 1.5 = 49.995 → 50.00
  assert.equal(unitCost(10000n, 3000n), 3333n);
  assert.equal(unitCost(100n, 0n), null);
  assert.equal(plusPercent(999n, 1000), 1099n);
  assert.equal(parsePercent("10"), 1000);
  assert.equal(parsePercent("7.5"), 750);
  assert.equal(parsePercent("101"), null);
  assert.equal(parsePercent("abc"), null);
});

test("copies: bank copy always has cost; marked-up never goes alone", () => {
  assert.deepEqual(copyColumns(["MARKUP"], false), ["COST", "MARKUP"]);
  assert.deepEqual(copyColumns(["SELLING"], true), ["COST", "SELLING"]);
  assert.deepEqual(copyColumns(["LATEST"], false), ["LATEST"]);
  assert.deepEqual(copyColumns([], false), ["COST"]);
});
