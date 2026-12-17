// Author: Ravi Shanker Vidapalapati
// Created (16 Dec 2026, tracker 1.70, review D16e): code checks for the review's findings that are screen actions or
// set-up (the money routines themselves are tested on a real database in the *.integration.test.mjs suites).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("GitHub runs every database suite through the runner, and every suite file is required", () => {
  const wf = read(".github/workflows/checks.yml");
  assert.match(wf, /node scripts\/run-integration-tests\.mjs/);
  assert.doesNotMatch(wf, /--test tests\/[a-z-]+\.integration\.test\.mjs/, "no suite listed by hand");
  const runner = read("scripts/run-integration-tests.mjs");
  const required = JSON.parse(runner.match(/const REQUIRED = (\[[\s\S]*?\]);/)[1].replace(/,\s*\]/, "]"));
  for (const f of readdirSync(new URL("../tests/", import.meta.url)).filter((x) => x.endsWith(".integration.test.mjs"))) {
    assert.ok(required.includes(f.replace(".integration.test.mjs", "")), `${f} is required in the runner`);
  }
  assert.match(runner, /skipped entirely/); assert.match(runner, /ran no tests/);
});

test("staff advances: a repeat is read back and compared, and an unclear error is checked before anything is said", () => {
  const s = read("src/lib/staff-advance-actions.ts");
  assert.match(s, /checkSavedRecord\(q, "acct_staff_advances"/);
  assert.match(s, /findAfterError\(db, businessId, opKey\)/);
  assert.doesNotMatch(s, /could not be saved\. Nothing was changed/);
});

test("no money screen says 'nothing was changed' after an unclear error; no direction defaults", () => {
  assert.doesNotMatch(read("src/lib/owner-money-actions.ts"), /It could not be saved\. Nothing was changed/);
  assert.doesNotMatch(read("src/lib/owner-money-actions.ts"), /=== "OUT" \? "OUT" : "IN"/);
});

test("the daily closing is saved in one transaction under the company lock", () => {
  const s = read("src/lib/cash-closing-save.ts");
  assert.match(s, /beginTransaction\(\);\s*await conn\.execute\(`SELECT id FROM acct_legal_businesses WHERE id = \? FOR UPDATE`/);
  assert.doesNotMatch(read("src/lib/cash-closing-actions.ts"), /db\.execute<?[^(]*\(\s*`\s*(INSERT|UPDATE|DELETE)/, "nothing saved outside the transaction");
});

test("the cash count reads every cash source and stops on real read failures", () => {
  const s = read("src/lib/cash-closing.ts");
  for (const t of ["acct_owner_money", "acct_customer_credits", "acct_funding_transactions", "acct_advance_transactions", "acct_gst_payments", "acct_tax_challans"]) assert.match(s, new RegExp(`FROM ${t}`), t);
  assert.doesNotMatch(s, /catch \{ \/\*/, "no swallowed read");
});
