// Author: Ravi Shanker Vidapalapati
// Created (16 Dec 2026, tracker 1.70): the value comparison used when a money form is resent (saved-record-check.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { sameValue, checkSavedRecord } from "../src/lib/saved-record-check.ts";

test("amounts compare to the paisa, not as text", () => {
  assert.ok(sameValue("5000.00", "5000.00"));
  assert.ok(sameValue("5000.00", "5000"));
  assert.ok(sameValue("5000.10", "5000.1"));
  assert.ok(!sameValue("5000.01", "5000.00"));
  assert.ok(!sameValue("-5", "5"));
});
test("dates, ids and empties", () => {
  assert.ok(sameValue(new Date("2026-12-10T00:00:00Z"), "2026-12-10"));
  assert.ok(sameValue("12", 12));
  assert.ok(sameValue(null, null));
  assert.ok(!sameValue(null, 12), "missing is never the same as a value");
  assert.ok(!sameValue("12", null));
  assert.ok(!sameValue("BANK", "CASH"));
});
test("a record that is missing, cancelled or different is never 'the same'", async () => {
  const q = (row) => ({ execute: async () => [row ? [row] : []] });
  assert.equal((await checkSavedRecord(q(null), "acct_x", 1, 5, { amount: "1.00" }, { label: "X" })).ok, false);
  assert.equal((await checkSavedRecord(q({ amount: "1.00" }), "acct_x", 1, null, { amount: "1.00" }, { label: "X" })).ok, false);
  const c = await checkSavedRecord(q({ amount: "1.00", status: "VOID" }), "acct_x", 1, 5, { amount: "1.00" }, { label: "X", cancelled: { column: "status", values: ["VOID"] } });
  assert.deepEqual(c, { ok: false, reason: "X: cancelled" });
  assert.equal((await checkSavedRecord(q({ amount: "1.00" }), "acct_x", 1, 5, { amount: "1.00" }, { label: "X" })).ok, true);
  await assert.rejects(checkSavedRecord(q({}), "acct_x; DROP", 1, 5, { amount: "1" }, { label: "X" }), /bad name/);
});
