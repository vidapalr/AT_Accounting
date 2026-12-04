import test from "node:test";
import assert from "node:assert/strict";
import { advanceToTakeBack } from "../src/lib/payroll/advance.ts";

test("advance taken back by itself: instalment, or all that is owed; never more than owed", () => {
  assert.equal(advanceToTakeBack(100000n, 500000n), 100000n); // ₹1,000 a month of ₹5,000
  assert.equal(advanceToTakeBack(100000n, 30000n), 30000n); // last instalment is smaller
  assert.equal(advanceToTakeBack(0n, 250000n), 250000n); // no plan: the whole advance from this salary
  assert.equal(advanceToTakeBack(100000n, 0n), 0n); // nothing owed
  assert.equal(advanceToTakeBack(0n, -5n), 0n);
});
