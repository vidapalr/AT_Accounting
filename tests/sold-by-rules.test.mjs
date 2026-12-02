import { test } from "node:test";
import assert from "node:assert/strict";
import { parseSoldBy, defaultSoldBy } from "../src/lib/sold-by-rules.ts";

test("sold by: owner or one staff member", () => {
  assert.deepEqual(parseSoldBy("OWNER"), { kind: "OWNER", employeeId: null });
  assert.deepEqual(parseSoldBy("E:12"), { kind: "STAFF", employeeId: 12 });
  assert.equal(parseSoldBy(null), "missing"); // older screens and the assistant: the bill stays with the owner
  assert.equal(parseSoldBy(""), "empty");
  assert.equal(parseSoldBy("E:0"), "invalid");
  assert.equal(parseSoldBy("E:abc"), "invalid");
});

test("what the box starts with", () => {
  assert.equal(defaultSoldBy("CASHIER", 7, [3, 7]), "E:7");
  assert.equal(defaultSoldBy("GROUP_OWNER", null, [3]), "OWNER");
  assert.equal(defaultSoldBy("CASHIER", null, [3]), "");
  assert.equal(defaultSoldBy("CASHIER", 9, [3]), ""); // left: not on the list
});
