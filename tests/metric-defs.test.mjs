import { test } from "node:test";
import assert from "node:assert/strict";
import { metricSet, periodLabel, previousPeriod, changePct, stockAlerts } from "../src/lib/reports/metric-defs.ts";

test("one bill, one return, one pending journal reconcile (review BI-01)", () => {
  // Bill ₹1,180 (₹1,000 + 18% GST), ₹118 returned (₹100 + GST), ₹1,000 paid in cash, ₹118 refunded.
  // Books: sales 1,000, returns 100, cost 600. A second bill of ₹500 is posted but its journal is not.
  const m = metricSet({
    billed: 168000n, bills: 2, returns: 11800n,
    booksSales: 100000n, booksDiscounts: 10000n, cogs: 60000n,
    received: 100000n, refunded: 11800n, notInBooks: 1, notInBooksAmount: 50000n,
  });
  assert.equal(m.netBilled, 156200n);
  assert.equal(m.netSales, 90000n);
  assert.equal(m.grossMargin, 30000n);
  assert.equal(m.marginPct, 33.3);
  assert.equal(m.cashCollected, 88200n);
  assert.equal(m.averageBill, 84000n);
  assert.equal(m.notInBooks, 1);
});

test("no sales: no margin percentage, no average", () => {
  const m = metricSet({ billed: 0n, bills: 0, returns: 0n, booksSales: 0n, booksDiscounts: 0n, cogs: 0n, received: 0n, refunded: 0n, notInBooks: 0, notInBooksAmount: 0n });
  assert.equal(m.marginPct, null);
  assert.equal(m.averageBill, 0n);
});

test("period labels", () => {
  assert.equal(periodLabel("2026-11-01", "2026-11-30"), "1 – 30 Nov 2026");
  assert.equal(periodLabel("2026-10-25", "2026-11-23"), "25 Oct – 23 Nov 2026");
  assert.equal(periodLabel("2025-12-01", "2026-11-30"), "1 Dec 2025 – 30 Nov 2026");
  assert.equal(periodLabel("2026-11-30", "2026-11-30"), "30 Nov 2026");
});

test("previous period of the same length", () => {
  assert.deepEqual(previousPeriod("2026-11-01", "2026-11-30"), { from: "2026-10-02", to: "2026-10-31" });
  assert.deepEqual(previousPeriod("2026-03-01", "2026-03-07"), { from: "2026-02-22", to: "2026-02-28" });
});

test("change percentage", () => {
  assert.equal(changePct(120n, 100n), 20);
  assert.equal(changePct(80n, 100n), -20);
  assert.equal(changePct(50n, 0n), null);
});

test("stock alerts are per place and include empty shelves", () => {
  const rows = [
    { variantId: 1, locationId: 1, onhand: 50, sold: 3, days: 30 },  // plenty at the warehouse
    { variantId: 1, locationId: 2, onhand: 0, sold: 6, days: 30 },   // sold out at the branch
    { variantId: 2, locationId: 2, onhand: 3, sold: 0, days: 30 },   // low, not selling
    { variantId: 3, locationId: 2, onhand: 10, sold: 30, days: 30 }, // lasts 10 days
    { variantId: 4, locationId: 2, onhand: 0, sold: 0, days: 30 },   // empty and not selling: no alert
  ];
  const a = stockAlerts(rows, 5);
  assert.deepEqual(a.map((x) => [x.variantId, x.locationId, x.reason]), [[1, 2, "OUT"], [2, 2, "LOW"], [3, 2, "RUNNING_OUT"]]);
  assert.equal(a[2].lastsDays, 10);
});
