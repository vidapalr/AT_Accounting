// Author: Ravi Shanker Vidapalapati
// Created (14 Dec 2026, tracker 1.55): review findings 07, 09, 10, 11, 12 and the staff-advance request mark.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { capRows } from "../src/lib/list-cap.ts";
import { formKey, opKeyOf } from "../src/lib/operation-keys.ts";
import { issueStamp } from "../src/lib/quality.ts";

const read = (f) => readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8");

test("capRows: one row more than shown means 'there are more'", () => {
  assert.deepEqual(capRows([1, 2, 3], 3), { rows: [1, 2, 3], more: false });
  assert.deepEqual(capRows([1, 2, 3, 4], 3), { rows: [1, 2, 3], more: true });
  assert.deepEqual(capRows([], 3), { rows: [], more: false });
});

test("a form's one-time token is a reference; junk is not", () => {
  const t = "3f2b8c1e-9a4d-4c7b-8e21-0f5a6b7c8d9e";
  assert.equal(formKey(t), `form-${t}`);
  assert.equal(formKey(t.toUpperCase()), `form-${t}`);
  assert.equal(formKey(""), null);
  assert.equal(formKey("not-a-uuid"), null);
  assert.equal(opKeyOf("form-1"), null);
});

test("two real entries from two drawn forms have different references; a double tap has the same one", () => {
  const a = formKey("11111111-1111-4111-8111-111111111111"), b = formKey("22222222-2222-4222-8222-222222222222");
  assert.notEqual(a, b);
  assert.equal(a, formKey("11111111-1111-4111-8111-111111111111"));
  // Review D16b (16 Dec 2026): the reference is required; the old one-minute fallback is gone.
  assert.match(read("lib/shop-spending-core.ts"), /claimRequiredOperation\(conn, businessId, opts\.opKey \?\? null, user\.id\)/);
  assert.doesNotMatch(read("lib/shop-spending-core.ts"), /INTERVAL 60 SECOND/);
});

test("issueStamp: same problem same stamp; any change on screen gives a different stamp", () => {
  const i = { status: "OPEN", whatHappened: "Saree colour ran", fixedNow: null, whyHappened: null, actionPlan: null, actionOwnerId: null, actionDue: null, actionDoneOn: null, checkResult: null };
  assert.equal(issueStamp(i), issueStamp({ ...i }));
  assert.match(issueStamp(i), /^[0-9a-f]{8}$/);
  for (const change of [{ status: "ACTION_PLANNED" }, { fixedNow: "Replaced" }, { actionOwnerId: 3 }, { actionDue: "2026-12-20" }]) {
    assert.notEqual(issueStamp({ ...i, ...change }), issueStamp(i));
  }
});

test("Quality changes: one transaction, row held, stamp checked, history saved with the change", () => {
  const src = read("lib/quality-actions.ts");
  assert.match(src, /FOR UPDATE/);
  assert.match(src, /issueStamp\(asIssue\(row\)\)/);
  assert.doesNotMatch(src, /audit\(db,/);
  assert.doesNotMatch(src, /await db\.execute\(`UPDATE acct_quality_issues/);
});

test("returns and refunds use India's date for 'today'", () => {
  assert.doesNotMatch(read("lib/returns-actions.ts"), /new Date\(\)\.toISOString\(\)\.slice\(0, 10\)/);
  assert.doesNotMatch(read("app/(workspace)/accounting/sales/[id]/page.tsx"), /new Date\(\)\.toISOString\(\)\.slice\(0, 10\)/);
});

test("a staff advance request is marked given, or nothing is saved", () => {
  assert.doesNotMatch(read("lib/staff-advance-actions.ts"), /\.catch\(\(\) => undefined\)/);
  // Tightened again in review D3-01 and moved to staff-advance-request.ts in 1.59 part 2 (tested on a database there).
  assert.match(read("lib/staff-advance-request.ts"), /if \(u\.affectedRows !== 1\) throw new RequestProblem/);
});
