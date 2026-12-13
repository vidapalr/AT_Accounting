import test from "node:test";
import assert from "node:assert/strict";
import { ifNotMigrated, isMissingTable } from "../src/lib/db-errors.ts";
import { readFileSync } from "node:fs";

test("only a missing table counts as migration-not-run", () => {
  assert.equal(isMissingTable({ code: "ER_NO_SUCH_TABLE" }), true);
  assert.equal(isMissingTable({ errno: 1146 }), true);
  assert.equal(isMissingTable({ code: "ECONNREFUSED" }), false);
  assert.equal(isMissingTable({ code: "ER_LOCK_WAIT_TIMEOUT", errno: 1205 }), false);
  assert.equal(isMissingTable(new Error("boom")), false);
  assert.equal(isMissingTable(null), false);
});

// Review finding 02 / 06: a read that fails for any reason other than "migration not run" must stop the work.
test("ifNotMigrated: missing table or column uses the fallback", async () => {
  const fail = (e) => () => Promise.reject(e);
  assert.deepEqual(await ifNotMigrated(fail({ errno: 1146 }), () => []), []);
  assert.deepEqual(await ifNotMigrated(fail({ code: "ER_BAD_FIELD_ERROR" }), () => ["old"]), ["old"]);
  assert.deepEqual(await ifNotMigrated(() => Promise.resolve([1]), () => []), [1]);
});

test("ifNotMigrated: any other failure is passed on, never turned into nothing or zero", async () => {
  for (const e of [{ code: "PROTOCOL_CONNECTION_LOST" }, { errno: 1205, code: "ER_LOCK_WAIT_TIMEOUT" }, new Error("timeout")]) {
    await assert.rejects(ifNotMigrated(() => Promise.reject(e), () => []), (x) => x === e);
  }
});

test("money readers do not swallow failures with a blanket .catch", () => {
  for (const f of ["src/lib/ledger/source-events.ts", "src/lib/payroll/data.ts", "src/lib/bank-reconcile-data.ts"]) {
    const src = readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
    assert.doesNotMatch(src, /\.catch\(\(\) =>/, `${f} has a .catch(() => …) that hides failures`);
    assert.doesNotMatch(src, /catch \{/, `${f} has a catch {} that hides failures`);
  }
});
