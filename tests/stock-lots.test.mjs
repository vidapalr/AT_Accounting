/**
 * Author: Ravi Shanker Vidapalapati
 * Created (25 Dec 2026, review D36-04): who paid for each branch's stock, traced lot by lot, worked by hand.
 */
import test from "node:test";
import assert from "node:assert/strict";

import { fundingByLots, shareOf } from "../src/lib/stock-lots.ts";

const R = (r) => BigInt(r) * 100n;
const Q = (n) => BigInt(n) * 1000n;
// Places: 1 = warehouse, 11 = Branch 1 shop, 22 = Branch 2 shop.
const branchOf = new Map([[1, null], [11, 1], [22, 2]]);
const payers = {
  G: { total: R(100), group: R(100), investor: 0n, owner: 0n },   // cotton dress bill, paid by the group
  I: { total: R(100), group: 0n, investor: R(100), owner: 0n },   // silk dress bill, paid by the investor
  S: { total: R(100000), group: 0n, investor: R(100000), owner: 0n }, // 100 sarees, paid by Branch 1's investor
};
const split = (bill, cost) => {
  const b = payers[bill];
  if (!b) return null;
  const paid = b.group + b.investor + b.owner, base = b.total > paid ? b.total : paid;
  const group = (cost * b.group) / base, investor = (cost * b.investor) / base, owner = (cost * b.owner) / base;
  return { cost, group, investor, owner, owed: cost - group - investor - owner };
};
let seq = 0;
const mv = (date, loc, variantId, kind, qty, cost, extra = {}) => ({ date, seq: ++seq, locationId: loc, variantId, kind, qtyMilli: Q(qty), costPaise: R(cost), ...extra });

test("reviewer's case: the silk dress (investor) moves alone; Branch 2 gets the investor's money, not an average", () => {
  const { got } = fundingByLots([
    mv("2026-12-01", 1, 1, "PURCHASE", 1, 100, { billRef: "G" }),          // cotton dress
    mv("2026-12-01", 1, 2, "PURCHASE", 1, 100, { billRef: "I" }),          // silk dress
    mv("2026-12-02", 1, 1, "TRANSFER_OUT", 1, 100, { transferId: 1, toLocationId: 11 }),
    mv("2026-12-02", 1, 2, "TRANSFER_OUT", 1, 100, { transferId: 1, toLocationId: 11 }),
    mv("2026-12-03", 11, 2, "TRANSFER_OUT", 1, 100, { transferId: 2, toLocationId: 22 }), // only the silk dress
  ], branchOf, split);
  assert.deepEqual(got.get(1), { cost: R(100), group: R(100), investor: 0n, owner: 0n, owed: 0n, setoff: 0n });
  assert.deepEqual(got.get(2), { cost: R(100), group: 0n, investor: R(100), owner: 0n, owed: 0n, setoff: 0n });
});

test("owner's case: 100 sarees paid by Branch 1's investor; 40 sold; 60 moved: the moved 60 carry ₹60,000 to Branch 2", () => {
  const { got } = fundingByLots([
    mv("2026-12-01", 1, 7, "PURCHASE", 100, 100000, { billRef: "S" }),
    mv("2026-12-02", 1, 7, "TRANSFER_OUT", 100, 100000, { transferId: 3, toLocationId: 11 }),
    mv("2026-12-02", 11, 7, "TRANSFER_IN", 100, 100000, { transferId: 3 }), // the receipt adds nothing again
    mv("2026-12-05", 11, 7, "OUT", 40, 40000),                                // sold: still stock Branch 1 was given
    mv("2026-12-10", 11, 7, "TRANSFER_OUT", 60, 60000, { transferId: 4, toLocationId: 22 }),
  ], branchOf, split);
  assert.deepEqual(got.get(1), { cost: R(40000), group: 0n, investor: R(40000), owner: 0n, owed: 0n, setoff: 0n });
  assert.deepEqual(got.get(2), { cost: R(60000), group: 0n, investor: R(60000), owner: 0n, owed: 0n, setoff: 0n });
});

test("same day: a move saved before the stock arrived cannot use that stock", () => {
  const { got } = fundingByLots([
    mv("2026-12-05", 1, 2, "PURCHASE", 1, 100, { billRef: "I" }),
    { ...mv("2026-12-06", 11, 2, "TRANSFER_OUT", 1, 100, { transferId: 9, toLocationId: 22 }), seq: 1000 },  // Branch 1 → 2, saved first
    { ...mv("2026-12-06", 1, 2, "TRANSFER_OUT", 1, 100, { transferId: 8, toLocationId: 11 }), seq: 2000 },  // warehouse → Branch 1, saved later
  ], branchOf, split);
  assert.deepEqual(got.get(1), { cost: R(100), group: 0n, investor: R(100), owner: 0n, owed: 0n, setoff: 0n }, "Branch 1 keeps the silk dress");
  assert.equal(got.get(2), undefined, "Branch 2 got nothing traced (the move had nothing to take yet)");
});

test("stock bought straight into a branch counts for it; going back to the warehouse takes exactly those lots off", () => {
  const { got } = fundingByLots([
    mv("2026-12-01", 11, 1, "PURCHASE", 2, 200, { billRef: "G" }),
    mv("2026-12-01", 11, 2, "PURCHASE", 1, 100, { billRef: "I" }),
    mv("2026-12-04", 11, 2, "TRANSFER_OUT", 1, 100, { transferId: 5, toLocationId: 1 }), // silk back to the warehouse
  ], branchOf, (b, c) => (b === "G" ? { cost: c, group: c, investor: 0n, owner: 0n, owed: 0n } : split(b, c)));
  assert.deepEqual(got.get(1), { cost: R(200), group: R(200), investor: 0n, owner: 0n, owed: 0n, setoff: 0n });
});

test("splitting a lot: the parts always add up exactly and none is ever negative (2,000 random cases)", () => {
  let x = 12345;
  const rnd = (n) => { x = (x * 1103515245 + 12345) % 2147483648; return BigInt(x % n); };
  for (let i = 0; i < 2000; i++) {
    const cost = rnd(1000000) + 1n;
    const group = rnd(Number(cost) + 1), investor = rnd(Number(cost - group) + 1), owner = rnd(Number(cost - group - investor) + 1);
    const setoff = rnd(Number(cost - group - investor - owner) + 1); // review D38: the set-off part is split too
    const f = { group, investor, owner, setoff, owed: cost - group - investor - owner - setoff };
    const qty = rnd(50000) + 1n, part = rnd(Number(qty)) + 1n;
    const s = shareOf(f, cost, part, qty);
    const sum = s.f.group + s.f.investor + s.f.owner + s.f.owed + s.f.setoff;
    assert.equal(sum, s.cost, `parts add up (case ${i})`);
    for (const k of ["group", "investor", "owner", "owed", "setoff"]) {
      assert.ok(s.f[k] >= 0n && s.f[k] <= f[k], `${k} taken within 0..held (case ${i})`);
    }
    assert.equal(s.cost, (cost * part) / qty, `cost share (case ${i})`);
  }
  // The reviewer's rounding case: fully paid (nothing owed) never shows a negative "still owed".
  const s = shareOf({ group: 5n, investor: 5n, owner: 0n, owed: 0n }, 10n, 1n, 2n);
  assert.deepEqual(s, { cost: 5n, f: { group: 3n, investor: 2n, owner: 0n, owed: 0n, setoff: 0n } });
});

// Added 25 Dec 2026 (review D37, D36-04 retest), Ravi Shanker Vidapalapati.
test("a sale returned (or an invoice cancelled) brings back the very lots it took; moved on, the investor's money goes with it", () => {
  const { got } = fundingByLots([
    mv("2026-12-01", 11, 2, "PURCHASE", 1, 100, { billRef: "I" }),                 // silk dress, investor-paid, at Branch 1
    mv("2026-12-01", 11, 1, "PURCHASE", 1, 100, { billRef: "G" }),                 // cotton dress, group-paid
    mv("2026-12-02", 11, 2, "OUT", 1, 100, { saleId: 501 }),                        // silk sold on invoice 501
    mv("2026-12-03", 11, 2, "IN", 1, 100, { saleId: 501 }),                         // returned
    mv("2026-12-04", 11, 2, "TRANSFER_OUT", 1, 100, { transferId: 7, toLocationId: 22 }),
  ], branchOf, split);
  assert.deepEqual(got.get(2), { cost: R(100), group: 0n, investor: R(100), owner: 0n, owed: 0n, setoff: 0n });
  assert.deepEqual(got.get(1), { cost: R(100), group: R(100), investor: 0n, owner: 0n, owed: 0n, setoff: 0n });
});

test("a return to the supplier takes that bill's own lots, so the right payer's lot is left", () => {
  const { got } = fundingByLots([
    mv("2026-12-01", 11, 3, "PURCHASE", 1, 100, { billRef: "G" }),   // same item, older lot: group
    mv("2026-12-02", 11, 3, "PURCHASE", 1, 100, { billRef: "I" }),   // same item, newer lot: investor
    mv("2026-12-03", 11, 3, "OUT", 1, 100, { billRef: "G" }),          // the group's piece goes back to its supplier
    mv("2026-12-04", 11, 3, "TRANSFER_OUT", 1, 100, { transferId: 8, toLocationId: 22 }),
  ], branchOf, split);
  assert.deepEqual(got.get(2), { cost: R(100), group: 0n, investor: R(100), owner: 0n, owed: 0n, setoff: 0n }, "the investor's piece moved, not the oldest (returned) one");
});

test("stock with no supplier bill is reported per branch, never left out silently, and moves with the stock", () => {
  const { got, untraced } = fundingByLots([
    mv("2026-12-01", 11, 4, "IN", 10, 5000),                                         // opening stock at Branch 1
    mv("2026-12-05", 11, 4, "TRANSFER_OUT", 4, 2000, { transferId: 9, toLocationId: 22 }),
  ], branchOf, split);
  assert.equal(got.get(1), undefined);
  assert.equal(untraced.get(1), R(3000));
  assert.equal(untraced.get(2), R(2000));
});

// Author: Ravi Shanker Vidapalapati
// Created (25 Dec 2026, review D38): the branch's own bill payments are matched to its stock bill by bill (paidHere),
// a named batch keeps its payer through a transfer's receipt, and a return to the supplier leaves the branch.
test("D38: paidHere is worked out bill by bill from what each branch paid; a return to the supplier leaves the branch", async () => {
  const { fundingByLots } = await import("../src/lib/stock-lots.ts");
  const R = (r) => BigInt(r) * 100n;
  const branchOf = new Map([[1, null], [11, 1], [22, 2]]);
  let seq = 0;
  const mv = (loc, kind, q, cost, extra = {}) => ({ date: "2026-12-25", seq: ++seq, locationId: loc, variantId: 1, kind, qtyMilli: BigInt(q) * 1000n, costPaise: R(cost), ...extra });
  const groupPaid = (b, c) => ({ cost: c, group: c, investor: 0n, owner: 0n, owed: 0n, setoff: 0n });
  // Bill A (₹100) paid by the group: ₹60 from Branch 1's drawer, ₹40 from the group's bank. Bill B (₹100) from the bank.
  const paid = { "A|1": R(60) };
  const { got } = fundingByLots([
    mv(11, "PURCHASE", 1, 100, { billRef: "A" }),
    mv(1, "PURCHASE", 1, 100, { billRef: "B" }),
    mv(1, "TRANSFER_OUT", 1, 100, { toLocationId: 11, transferId: 5 }),
  ], branchOf, groupPaid, (bill, branch) => ({ here: paid[`${bill}|${branch}`] ?? 0n, all: R(100) }));
  assert.equal(got.get(1).group, R(200));
  assert.equal(got.get(1).paidHere, R(60), "only bill A's ₹60 was paid from this branch");

  // A return to the supplier of an unpaid piece takes it off the branch: nothing left owed for it.
  const unpaid = (b, c) => ({ cost: c, group: 0n, investor: 0n, owner: 0n, owed: c, setoff: 0n });
  const r = fundingByLots([mv(11, "PURCHASE", 2, 200, { billRef: "C" }), mv(11, "OUT", 1, 100, { billRef: "C", toSupplier: true })], branchOf, unpaid);
  assert.equal(r.got.get(1).owed, R(100));
  assert.equal(r.got.get(1).cost, R(100));
  // A sale is still stock the branch was given (unchanged).
  const s = fundingByLots([mv(11, "PURCHASE", 1, 100, { billRef: "C" }), mv(11, "OUT", 1, 100, { saleId: 9 })], branchOf, unpaid);
  assert.equal(s.got.get(1).owed, R(100));
});

test("D38: a batch received from a transfer keeps its payer when it moves on by batch", async () => {
  const { fundingByLots } = await import("../src/lib/stock-lots.ts");
  const R = (r) => BigInt(r) * 100n;
  const branchOf = new Map([[1, null], [11, 1], [22, 2]]);
  let seq = 0;
  const mv = (loc, kind, q, cost, extra = {}) => ({ date: "2026-12-25", seq: ++seq, locationId: loc, variantId: 1, kind, qtyMilli: BigInt(q) * 1000n, costPaise: R(cost), ...extra });
  const by = (b, c) => b === "G" ? { cost: c, group: c, investor: 0n, owner: 0n, owed: 0n } : { cost: c, group: 0n, investor: c, owner: 0n, owed: 0n };
  const { got } = fundingByLots([
    mv(1, "PURCHASE", 1, 100, { billRef: "G", batchId: 10 }),
    mv(1, "PURCHASE", 1, 100, { billRef: "I", batchId: 20 }),
    mv(1, "TRANSFER_OUT", 2, 200, { toLocationId: 11, transferId: 7 }),
    // Received at Branch 1 into its own batches (the investor's piece is batch 31 there).
    mv(11, "TRANSFER_IN", 1, 100, { transferId: 7, batchId: 30 }),
    mv(11, "TRANSFER_IN", 1, 100, { transferId: 7, batchId: 31 }),
    mv(11, "TRANSFER_OUT", 1, 100, { toLocationId: 22, transferId: 8, batchId: 31 }),
  ], branchOf, by);
  assert.equal(got.get(2).investor, R(100), "the investor's batch moved on");
  assert.equal(got.get(2).group, 0n);
});

test("D38: received under the same batch number as sent (batches are shared across places): matched by batch", async () => {
  const { fundingByLots } = await import("../src/lib/stock-lots.ts");
  const R = (r) => BigInt(r) * 100n;
  const branchOf = new Map([[1, null], [11, 1], [22, 2]]);
  let seq = 0;
  const mv = (loc, kind, q, cost, extra = {}) => ({ date: "2026-12-25", seq: ++seq, locationId: loc, variantId: 1, kind, qtyMilli: BigInt(q) * 1000n, costPaise: R(cost), ...extra });
  const by = (b, c) => b === "G" ? { cost: c, group: c, investor: 0n, owner: 0n, owed: 0n } : { cost: c, group: 0n, investor: c, owner: 0n, owed: 0n };
  const { got } = fundingByLots([
    mv(1, "PURCHASE", 1, 100, { billRef: "G", batchId: 10 }),
    mv(1, "PURCHASE", 1, 100, { billRef: "I", batchId: 20 }),
    mv(1, "TRANSFER_OUT", 1, 100, { toLocationId: 11, transferId: 7, batchId: 20 }),
    mv(1, "TRANSFER_OUT", 1, 100, { toLocationId: 11, transferId: 7, batchId: 10 }),
    mv(11, "TRANSFER_IN", 1, 100, { transferId: 7, batchId: 10 }),
    mv(11, "TRANSFER_IN", 1, 100, { transferId: 7, batchId: 20 }),
    mv(11, "TRANSFER_OUT", 1, 100, { toLocationId: 22, transferId: 8, batchId: 20 }),
  ], branchOf, by);
  assert.equal(got.get(2).investor, R(100));
  assert.equal(got.get(1).group, R(100), "Branch 1 keeps the group's batch");
});
