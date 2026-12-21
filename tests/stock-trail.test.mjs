// Author: Ravi Shanker Vidapalapati
// Created (20 Dec 2026, tracker 1.80): where a supplier bill's pieces went (stock-trail.ts, pure).
import test from "node:test";
import assert from "node:assert/strict";
import { billTrails, traceBills } from "../src/lib/stock-trail.ts";

const Q = (n) => BigInt(n) * 1000n; // pieces to thousandths
const P = (r) => BigInt(r) * 100n;   // rupees to paise
const inn = (billRef, date, variantId, qty, cost, seq = 1) => ({ billRef, date, seq, variantId, qtyMilli: Q(qty), costPaise: P(cost) });
const out = (date, variantId, qty, kind, to, ref, seq = 1) => ({ date, seq, variantId, qtyMilli: Q(qty), kind, to, ref });

test("20 sarees received at the warehouse; 12 sent to Branch 2, 5 to Srujana, 3 still there; cost follows the pieces", () => {
  const [t] = billTrails([inn("BILL-1", "2026-12-10", 7, 20, 20000)],
    [out("2026-12-11", 7, 12, "SENT", "Branch 2", "TRF-1"), out("2026-12-12", 7, 5, "SENT", "Srujana", "TRF-2")], new Set(["BILL-1"]));
  assert.deepEqual(t.steps.map((s) => [s.to, Number(s.qtyMilli / 1000n), Number(s.costPaise / 100n)]), [["Branch 2", 12, 12000], ["Srujana", 5, 5000]]);
  assert.equal(t.leftQtyMilli, Q(3)); assert.equal(t.leftCostPaise, P(3000));
});

test("oldest pieces leave first, across bills and suppliers; a send before a bill arrived is not taken from it", () => {
  const ins = [inn("OTHER", "2026-12-01", 7, 4, 400), inn("BILL-1", "2026-12-10", 7, 10, 1500)];
  const outs = [out("2026-12-05", 7, 3, "SOLD", null, "INV-1"), out("2026-12-11", 7, 6, "SENT", "Branch 2", "TRF-1")];
  const [t] = billTrails(ins, outs, new Set(["BILL-1"]));
  assert.equal(t.billRef, "BILL-1");
  assert.deepEqual(t.steps.map((s) => [s.to, Number(s.qtyMilli / 1000n)]), [["Branch 2", 5]], "1 of the 6 came from the older bill");
  assert.equal(t.leftQtyMilli, Q(5));
});

test("costs of the parts add up to the bill exactly, even when they do not divide evenly", () => {
  const [t] = billTrails([inn("B", "2026-12-10", 1, 3, 100)], [out("2026-12-11", 1, 1, "SENT", "X", "T1"), out("2026-12-12", 1, 1, "SENT", "Y", "T2"), out("2026-12-13", 1, 1, "RETURNED", null, "R1")], new Set(["B"]));
  const total = t.steps.reduce((s, x) => s + x.costPaise, 0n) + t.leftCostPaise;
  assert.equal(total, P(100));
  assert.equal(t.leftQtyMilli, 0n);
});

test("D25 STOCK-01 regression: on the same date, a piece sent before the bill was received does not come from that bill", () => {
  const [t] = billTrails([inn("NEW", "2026-12-15", 1, 1, 100, 20)], [out("2026-12-15", 1, 1, "SENT", "Branch A", "T1", 10)], new Set(["NEW"]));
  assert.equal(t.leftQtyMilli, Q(1), "the bill's piece is still there");
  assert.equal(t.steps.length, 0);
  const [later] = billTrails([inn("NEW", "2026-12-15", 1, 1, 100, 20)], [out("2026-12-15", 1, 1, "SENT", "Branch A", "T2", 30)], new Set(["NEW"]));
  assert.equal(later.leftQtyMilli, 0n, "recorded after the receipt: it does come from the bill");
});

// Added 21 Dec 2026 (review D25-F04), Ravi Shanker Vidapalapati.
test("D25-F04 regression: +1 in the morning, 2 sent, +1 more on the same bill later: 1 sent from it, 1 still there, 1 flagged", () => {
  // Each receipt is its own lot (stock-funding-data.ts no longer adds them together at the first one's time).
  const { trails: [t], unmatched } = traceBills(
    [inn("PUR-1", "2026-12-15", 1, 1, 100, 10), inn("PUR-1", "2026-12-15", 1, 1, 100, 30)],
    [out("2026-12-15", 1, 2, "SENT", "Branch A", "T1", 20)],
    new Set(["PUR-1"]));
  assert.equal(t.receivedQtyMilli, Q(2));
  assert.equal(t.steps.reduce((s, x) => s + x.qtyMilli, 0n), Q(1), "only the morning piece went with T1");
  assert.equal(t.leftQtyMilli, Q(1), "the later receipt's piece is still there");
  assert.deepEqual(unmatched.map((u) => [u.ref, u.qtyMilli]), [["T1", Q(1)]], "the second piece sent had no receipt before it: flagged");
});

test("D25-F04: a correction lowering a bill comes off that bill's own newest pieces, shown as a step; costs still add up", () => {
  const { trails, unmatched } = traceBills(
    [inn("OLD", "2026-12-01", 1, 3, 300, 1), inn("PUR-2", "2026-12-10", 1, 5, 500, 5)],
    [out("2026-12-11", 1, 2, "SENT", "Branch A", "T1", 6), { ...out("2026-12-12", 1, 1, "CORRECTED", null, "PUR-2", 7), billRef: "PUR-2" }],
    new Set(["OLD", "PUR-2"]));
  const old = trails.find((x) => x.billRef === "OLD");
  const bill = trails.find((x) => x.billRef === "PUR-2");
  assert.equal(old.leftQtyMilli, Q(1), "T1 took the oldest pieces (the other bill)");
  assert.equal(bill.leftQtyMilli, Q(4), "the correction came off PUR-2, not off the older bill");
  assert.deepEqual(bill.steps.map((x) => x.kind), ["CORRECTED"]);
  assert.equal(bill.steps[0].costPaise + bill.leftCostPaise, bill.receivedCostPaise);
  assert.deepEqual(unmatched, []);
});
