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
