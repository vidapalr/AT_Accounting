import test from "node:test";
import assert from "node:assert/strict";
import { changedFields } from "../src/lib/audit-core.ts";

test("only real changes are logged; empty, null and missing count as the same", () => {
  assert.deepEqual(changedFields({ a: "1", b: null, c: "x" }, { a: 1, b: "", c: "y" }), { c: ["x", "y"] });
  assert.deepEqual(changedFields(undefined, { a: "new" }), { a: [null, "new"] });
  assert.deepEqual(changedFields({ a: "same" }, { a: "same" }), {});
});
