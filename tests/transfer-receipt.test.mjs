import { test } from "node:test";
import assert from "node:assert/strict";
import { checkCount, toMilli, fromMilli, partCost } from "../src/lib/transfer-receipt.ts";

test("dispatch 20, receive 17 fine and 2 damaged: 1 missing (review WH-02)", () => {
  const r = checkCount({ sent: toMilli("20"), fine: toMilli("17"), damaged: toMilli("2") });
  assert.deepEqual(r, { ok: true, arrived: 19000n, missing: 1000n });
  assert.equal(checkCount({ sent: 20000n, fine: 20000n, damaged: 1000n }).ok, false);
  assert.equal(checkCount({ sent: 20000n, fine: -1n, damaged: 0n }).ok, false);
  assert.equal(fromMilli(2500n), "2.5"); assert.equal(fromMilli(toMilli("12.125")), "12.125");
  assert.equal(toMilli("1.2345"), null);
  assert.equal(partCost(250, 5000, 20000n, 20000n), "5000.00");
  assert.equal(partCost(250, 5000, 20000n, 17000n), "4250.00");
});
