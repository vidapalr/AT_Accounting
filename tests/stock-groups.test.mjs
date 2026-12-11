import test from "node:test";
import assert from "node:assert/strict";
import { groupTotals, qtyText } from "../src/lib/stock-groups.ts";

const cats = [
  { id: 1, name: "3 piece sets", parentId: null }, { id: 2, name: "Cotton", parentId: 1 }, { id: 3, name: "Designer", parentId: 1 },
  { id: 4, name: "Sarees", parentId: null }, { id: 5, name: "Silk", parentId: 4 },
  { id: 6, name: "Nighties", parentId: null },
  { id: 7, name: "Old sub", parentId: 99 }, // parent removed
];
const it = (variantId, categoryId, pcs, cost, sell = 100_00n) => ({ variantId, categoryId, qtyMilli: BigInt(pcs) * 1000n, costPaise: cost, sellUnitPaise: sell });

test("3 piece sets add cotton and designer together; sub-groups add up to the main group", () => {
  const r = groupTotals([
    it(1, 2, 30, 30_000_00n), it(2, 3, 20, 40_000_00n), it(1, 2, 10, 10_000_00n), // item 1 at two places
    it(3, 1, 5, 2_000_00n, null), // straight in the main group, no price
    it(4, 5, 12, 60_000_00n), it(5, 6, 8, 4_000_00n),
    it(6, null, 3, 300_00n), it(7, 7, 2, 200_00n), it(8, 42, 1, 100_00n),
    it(9, 2, -2, -200_00n), // below zero: left out
    it(10, 3, 0, 0n),
  ], cats);
  const sets = r.groups.find((g) => g.name === "3 piece sets");
  assert.equal(sets.qtyMilli, 65_000n);
  assert.equal(sets.items, 3);
  assert.equal(sets.noPrice, 1);
  assert.deepEqual(sets.subs.map((s) => [s.name, qtyText(s.qtyMilli)]), [["Cotton", "40"], ["Designer", "20"], ["Not in a sub-group", "5"]]);
  assert.equal(sets.subs.reduce((t, s) => t + s.qtyMilli, 0n), sets.qtyMilli);
  assert.equal(sets.subs[0].items, 1); // same item at two places counts once
  assert.equal(r.groups.find((g) => g.name === "Nighties").subs.length, 0);
  assert.equal(r.groups.at(-1).name, "No group");
  assert.equal(r.groups.at(-1).qtyMilli, 4_000n); // no group + unknown group 42
  assert.ok(r.groups.some((g) => g.name === "Old sub")); // parent removed: shown as its own group
  assert.equal(r.minusItems, 1);
  assert.equal(r.total.qtyMilli, 91_000n);
  assert.equal(r.groups[0].name, "3 piece sets"); // most pieces first
});

test("empty stock and part pieces", () => {
  const r = groupTotals([], cats);
  assert.equal(r.groups.length, 0);
  assert.equal(r.total.qtyMilli, 0n);
  assert.equal(qtyText(12_500n), "12.5");
  assert.equal(qtyText(1_234_000n), "1,234");
});
