import { test } from "node:test";
import assert from "node:assert/strict";
import { orderStatus, stillToCome, spreadReceived } from "../src/lib/purchase-order-status.ts";

test("order 100, receive 60 then 40 (review PO-01)", () => {
  const lines = [{ variantId: 1, ordered: 100000n }];
  const none = spreadReceived(lines, new Map());
  assert.equal(orderStatus(none), "OPEN");
  const sixty = spreadReceived(lines, new Map([[1, 60000n]]));
  assert.equal(orderStatus(sixty), "PART_RECEIVED");
  assert.equal(stillToCome(sixty)[0].open, 40000n);
  const all = spreadReceived(lines, new Map([[1, 100000n]]));
  assert.equal(orderStatus(all), "RECEIVED");
  assert.equal(stillToCome(all)[0].open, 0n);
  const over = spreadReceived(lines, new Map([[1, 120000n]]));
  assert.equal(orderStatus(over), "RECEIVED");
});

test("the same item on two lines fills the first line first", () => {
  const r = spreadReceived([{ variantId: 1, ordered: 10000n }, { variantId: 1, ordered: 5000n }, { variantId: 2, ordered: 3000n }], new Map([[1, 12000n]]));
  assert.deepEqual(r.map((l) => l.received), [10000n, 2000n, 0n]);
  assert.equal(orderStatus(r), "PART_RECEIVED");
});
