// Author: Ravi Shanker Vidapalapati
// Created (16 Dec 2026, tracker 1.70): the field comparison used when a money form is resent (saved-record-check.ts).
// Changed (16 Dec 2026, review D16e): typed fields; ids, references and required values.
import test from "node:test";
import assert from "node:assert/strict";
import { fieldDifference, field, checkSavedRecord } from "../src/lib/saved-record-check.ts";

test("money compares to the paisa", () => {
  assert.equal(fieldDifference("5000.00", field.money("5000")), null);
  assert.equal(fieldDifference("5000.10", field.money(500010n)), null);
  assert.equal(fieldDifference("5000.01", field.money("5000.00")), "different");
  assert.equal(fieldDifference("-5", field.money("5")), "different");
});
test("ids are exact whole numbers: 001 is not 1", () => {
  assert.equal(fieldDifference("1", field.id(1)), null);
  assert.equal(fieldDifference("001", field.id(1)), "different");
  assert.equal(fieldDifference("1.0", field.id(1)), "different");
});
test("references, dates and text are exact; empty is none", () => {
  assert.equal(fieldDifference("UTR 1", field.ref("UTR 1")), null);
  assert.equal(fieldDifference("utr 1", field.ref("UTR 1")), "different");
  assert.equal(fieldDifference(null, field.ref(null)), null);
  assert.equal(fieldDifference("", field.ref(null)), null);
  assert.equal(fieldDifference("X", field.ref(null)), "one side is empty");
  assert.equal(fieldDifference(new Date("2026-12-10T00:00:00Z"), field.date("2026-12-10")), null);
  assert.equal(fieldDifference("2026-12-10", field.date("2026-12-11")), "different");
  assert.equal(fieldDifference("10", field.text("10.0")), "different");
});
test("a required value missing on either side is a difference", () => {
  assert.equal(fieldDifference(null, field.id(5)), "missing in the saved record");
  assert.equal(fieldDifference("5", field.id(null)), "missing on the form");
  assert.equal(fieldDifference(null, field.id(null)), "missing on both");
  assert.equal(fieldDifference(null, field.id(null, false)), null);
});
test("a record that is missing, cancelled, of another type or different is never 'the same'", async () => {
  const q = (row) => ({ execute: async () => [row ? [row] : []] });
  const want = { amount: field.money("1.00") };
  assert.equal((await checkSavedRecord(q(null), "acct_x", 1, 5, want, { label: "X" })).ok, false);
  assert.equal((await checkSavedRecord(q({ amount: "1.00" }), "acct_x", 1, null, want, { label: "X" })).ok, false);
  assert.deepEqual(await checkSavedRecord(q({ amount: "1.00", status: "VOID" }), "acct_x", 1, 5, want, { label: "X", cancelled: { column: "status", values: ["VOID"] } }), { ok: false, reason: "X: cancelled" });
  assert.equal((await checkSavedRecord(q({ amount: "1.00" }), "acct_x", 1, 5, want, { label: "X", type: "A", usedType: "B" })).ok, false);
  assert.equal((await checkSavedRecord(q({ amount: "1.00" }), "acct_x", 1, 5, want, { label: "X", type: "A", usedType: "A" })).ok, true);
  await assert.rejects(checkSavedRecord(q({}), "acct_x; DROP", 1, 5, want, { label: "X" }), /bad name/);
});
