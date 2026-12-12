import test from "node:test";
import assert from "node:assert/strict";
import { noteSaysTakenAway, rechainClosings } from "../src/lib/cash-math.ts";

test("a note that says the cash was deposited or taken is caught", () => {
  for (const n of ["Cash deposited", "deposited to SBI", "given to owner", "Owner took 5000", "handed over to Ravi", "Bank"]) assert.equal(noteSaysTakenAway(n), true, n);
  for (const n of ["", "gave change", "will check tomorrow", "customer paid extra"]) assert.equal(noteSaysTakenAway(n), false, n);
});

test("later closings open with the day before's count; counts stay", () => {
  // 10 Dec changed: counted 9,070 (was 1,09,070). 11 Dec counted 9,070 with no sales.
  const r = rechainClosings(9_070_00n, [{ id: 2, cashIn: 0n, cashOut: 0n, takenOut: 0n, counted: 9_070_00n }, { id: 3, cashIn: 1_000_00n, cashOut: 0n, takenOut: 0n, counted: 10_000_00n }]);
  assert.deepEqual(r[0], { id: 2, opening: 9_070_00n, expected: 9_070_00n, difference: 0n });
  assert.deepEqual(r[1], { id: 3, opening: 9_070_00n, expected: 10_070_00n, difference: -70_00n });
  assert.deepEqual(rechainClosings(0n, []), []);
});
