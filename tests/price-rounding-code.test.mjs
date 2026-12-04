import test from "node:test";
import assert from "node:assert/strict";

const P = await import("../src/lib/pricing-rules.ts");
const C = await import("../src/lib/price-code.ts");

test("worked-out prices round up to the company's step", () => {
  assert.equal(P.roundUpPrice(16170n, 5), 16500n);
  assert.equal(P.roundUpPrice(16500n, 5), 16500n);
  assert.equal(P.roundUpPrice(16501n, 10), 17000n);
  assert.equal(P.roundUpPrice(16171n, 1), 16200n);
  assert.equal(P.roundUpPrice(16171n, 0), 16171n);
  // cost 123.45: min 123.45*1.01*1.30 = 162.09 -> 165; max *2 = 249.37 -> 250
  assert.deepEqual(P.autoBand(12345n, 5), { min: 16500n, max: 25000n });
  assert.equal(P.roundStepFrom(""), 5);
  assert.equal(P.roundStepFrom("10"), 10);
  assert.equal(P.roundStepFrom("0"), 0);
  assert.equal(P.roundStepFrom("7"), 5);
  // the typed buying price stays as typed; the band widens to fit it
  assert.deepEqual(P.priceBand(12345n, 15999n, 5), { min: 15999n, max: 25000n, usual: 15999n });
  assert.equal(P.averageCostPaise("1234.50", "10.000"), 12345n);
  assert.equal(P.averageCostPaise("0", "1"), null);
});

test("secret price code: letters stand for 1..9, 0", () => {
  assert.equal(C.priceToCode(165, "makeprofit"), "MRP");
  assert.equal(C.priceToCode(1200, "MAKEPROFIT"), "MATT");
  assert.equal(C.priceToCode(164.6, "MAKEPROFIT"), "MRP");
  assert.equal(C.codeToPrice("matt", "MAKEPROFIT"), 1200);
  assert.equal(C.codeToPrice("MZ", "MAKEPROFIT"), null);
  assert.equal(C.cleanCodeWord("MAKEPROFIM"), null, "a letter twice");
  assert.equal(C.cleanCodeWord("SHORT"), null);
  assert.equal(C.priceToCode(165, "SHORT"), null);
});

test("company markups change the worked-out band", () => {
  // cost 100.00 +1% = 101; +40% = 141.40 -> 145; +150% = 252.50 -> 255
  assert.deepEqual(P.autoBand(10000n, 5, { minPct: 40, maxPct: 150 }), { min: 14500n, max: 25500n });
  assert.deepEqual(P.autoBand(10000n, 0), { min: 13130n, max: 20200n }, "default 30% / 100%");
  assert.deepEqual(P.markupsFrom("", ""), { minPct: 30, maxPct: 100 });
  assert.deepEqual(P.markupsFrom("25", "80"), { minPct: 25, maxPct: 80 });
  assert.deepEqual(P.markupsFrom("90", "50"), { minPct: 30, maxPct: 100 }, "min above max falls back");
  assert.equal(P.markupProblem("30", "100"), null);
  assert.ok(P.markupProblem("30.5", "100"));
  assert.ok(P.markupProblem("120", "100"));
  assert.ok(P.markupProblem("30", "5000"));
});
