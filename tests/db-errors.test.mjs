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

test("ifNotMigrated: a fallback is noted with what was missing, so health can show it", async () => {
  const seen = [];
  await ifNotMigrated(() => Promise.reject({ errno: 1054, sqlMessage: "Unknown column 'p.batch_no' in 'field list'" }), () => [], (g) => seen.push(g));
  assert.deepEqual(seen, ["Unknown column 'p.batch_no' in 'field list'"]);
  await ifNotMigrated(() => Promise.resolve(1), () => 0, (g) => seen.push(g));
  assert.equal(seen.length, 1);
});

test("supplier payment batches: the parts and 'still unconfirmed' come from one statement", () => {
  const src = readFileSync(new URL("../src/lib/ledger/source-events.ts", import.meta.url), "utf8");
  assert.match(src, /AS batch_open/);
  assert.doesNotMatch(src, /SELECT DISTINCT batch_no FROM acct_purchase_payments/);
});

test("scheduled posting handles each company on its own", () => {
  const src = readFileSync(new URL("../src/app/api/ledger/auto-post/route.ts", import.meta.url), "utf8");
  assert.match(src, /for \(const businessId of ids\) \{\s*try \{/);
});

test("salary payment holds the accounting month inside each person's transaction", () => {
  // Review D18 (17 Dec 2026): the payment moved to payroll/pay-core.ts (also tested on a real database: payroll-pay).
  const src = readFileSync(new URL("../src/lib/payroll/pay-core.ts", import.meta.url), "utf8");
  const loop = src.slice(src.indexOf("for (const id of i.ids)"));
  assert.match(loop.slice(0, loop.indexOf("await conn.commit()")), /acct_accounting_periods[^`]*FOR UPDATE/);
});
