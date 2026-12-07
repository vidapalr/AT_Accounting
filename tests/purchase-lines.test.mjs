import test from "node:test";
import assert from "node:assert/strict";
import { parseLines } from "../src/lib/purchase-lines.ts";

const form = (lines) => { const f = new FormData(); lines.forEach((l, i) => { for (const [k, v] of Object.entries(l)) f.set(`line_${i}_${k}`, v); }); return f; };

test("the same medicine twice on one bill is fine as two batches, refused as the same batch", () => {
  const two = parseLines(form([
    { variant: "19", quantity: "5", cost: "20", lot: "B1", expiry: "11/2026", mrp: "40" },
    { variant: "19", quantity: "10", cost: "21", lot: "B2", expiry: "03/2027", mrp: "40" },
  ]));
  assert.equal(two.length, 2);
  assert.equal(two[0].expiry, "2026-11-30");
  assert.equal(two[1].mrp, "40.00");
  assert.equal(parseLines(form([{ variant: "19", quantity: "5", cost: "20", lot: "B1" }, { variant: "19", quantity: "1", cost: "20", lot: "b1" }])), null);
});

test("a wrong expiry or MRP refuses the bill; none at all is fine for other items", () => {
  assert.equal(parseLines(form([{ variant: "3", quantity: "1", cost: "5", lot: "X", expiry: "13/2027" }])), null);
  assert.equal(parseLines(form([{ variant: "3", quantity: "1", cost: "5", mrp: "0" }])), null);
  const plain = parseLines(form([{ variant: "3", quantity: "1", cost: "5" }]));
  assert.equal(plain[0].expiry, null);
  assert.equal(plain[0].mrp, null);
});
