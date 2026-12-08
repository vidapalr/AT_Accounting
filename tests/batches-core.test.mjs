import test from "node:test";
import assert from "node:assert/strict";
import { allocateFefo, splitPaise, lowestMrp, parseExpiry, expiryShort, expiryBand, isExpired } from "../src/lib/batches-core.ts";

const T = "2026-12-07";
const B = (batchId, expiry, qty, mrp = null) => ({ batchId, expiry, qtyMilli: BigInt(qty) * 1000n, mrpPaise: mrp === null ? null : BigInt(mrp) });

test("nearest expiry goes first; expired never sold; no-batch stock last", () => {
  const a = allocateFefo([B(2, "2027-06-30", 5), B(1, "2027-01-31", 3), B(null, null, 4), B(3, "2026-11-30", 10)], 10000n, T);
  assert.deepEqual(a.parts.map((p) => [p.batchId, p.qtyMilli]), [[1, 3000n], [2, 5000n], [null, 2000n]]);
  assert.equal(a.shortMilli, 0n);
});

test("short because the rest is expired is reported", () => {
  const a = allocateFefo([B(1, "2027-01-31", 2), B(3, "2026-12-07", 6)], 5000n, T); // expires today = expired
  assert.equal(a.shortMilli, 3000n);
  assert.equal(a.expiredMilli, 3000n);
  assert.equal(isExpired("2026-12-07", T), true);
});

test("a minus with no batch (damage entered by item) lowers what can be sold", () => {
  const a = allocateFefo([B(1, "2027-01-31", 5), B(null, null, -2)], 5000n, T);
  assert.equal(a.parts.reduce((s, p) => s + p.qtyMilli, 0n), 3000n);
  assert.equal(a.shortMilli, 2000n);
  assert.equal(a.expiredMilli, 0n);
});

test("empty place and zero wanted", () => {
  assert.deepEqual(allocateFefo([], 1000n, T), { parts: [], shortMilli: 1000n, expiredMilli: 0n });
  assert.deepEqual(allocateFefo([B(1, "2027-01-31", 5)], 0n, T).parts, []);
});

test("cost split is exact", () => {
  const s = splitPaise(1000n, [{ qtyMilli: 1000n }, { qtyMilli: 1000n }, { qtyMilli: 1000n }]);
  assert.deepEqual(s, [333n, 333n, 334n]);
  assert.deepEqual(splitPaise(0n, [{ qtyMilli: 0n }]), [0n]);
});

test("lowest MRP", () => {
  assert.equal(lowestMrp([{ mrpPaise: 5000n }, { mrpPaise: null }, { mrpPaise: 4500n }]), 4500n);
  assert.equal(lowestMrp([{ mrpPaise: null }]), null);
});

test("expiry as printed on packs", () => {
  assert.equal(parseExpiry("03/2027"), "2027-03-31");
  assert.equal(parseExpiry("2/28"), "2028-02-29");
  assert.equal(parseExpiry("Feb 2027"), "2027-02-28");
  assert.equal(parseExpiry("2027-06-15"), "2027-06-15");
  for (const bad of ["", "13/2027", "2027-02-30", "abc", "03/1999"]) assert.equal(parseExpiry(bad), null, bad);
  assert.equal(expiryShort("2027-03-31"), "03/2027");
  assert.equal(expiryShort(null), "—");
});

test("expiry bands", () => {
  assert.equal(expiryBand("2026-12-01", T), "EXPIRED");
  assert.equal(expiryBand("2026-12-20", T), "30");
  assert.equal(expiryBand("2027-01-30", T), "60");
  assert.equal(expiryBand("2027-03-01", T), "90");
  assert.equal(expiryBand("2028-01-01", T), "LATER");
  assert.equal(expiryBand(null, T), "NONE");
});

import { allocateRemoval } from "../src/lib/batches-core.ts";

test("removal: one named batch only, and never more than it holds", () => {
  const b = [B(1, "2026-11-30", 4), B(2, "2027-06-30", 9)];
  const a = allocateRemoval(b, 6000n, { onlyBatchId: 1 });
  assert.deepEqual(a.parts.map((p) => [p.batchId, p.qtyMilli]), [[1, 4000n]]);
  assert.equal(a.shortMilli, 2000n);
  assert.equal(allocateRemoval(b, 1000n, { onlyBatchId: 7 }).shortMilli, 1000n);
});

test("removal: expired goes first (it may leave, unlike a sale), no-batch stock last", () => {
  const a = allocateRemoval([B(null, null, 5), B(2, "2027-06-30", 3), B(1, "2026-10-31", 2)], 6000n);
  assert.deepEqual(a.parts.map((p) => [p.batchId, p.qtyMilli]), [[1, 2000n], [2, 3000n], [null, 1000n]]);
  assert.equal(a.shortMilli, 0n);
});

test("removal: preferred batches (from the purchase) before others", () => {
  const a = allocateRemoval([B(1, "2026-10-31", 2), B(2, "2027-06-30", 3)], 3000n, { prefer: [2] });
  assert.deepEqual(a.parts.map((p) => [p.batchId, p.qtyMilli]), [[2, 3000n]]);
});

test("removal: a minus elsewhere caps the total; an empty place gives nothing", () => {
  const a = allocateRemoval([B(1, "2027-01-31", 5), B(null, null, -2)], 5000n);
  assert.equal(a.shortMilli, 2000n);
  assert.deepEqual(allocateRemoval([], 1000n), { parts: [], shortMilli: 1000n });
});
