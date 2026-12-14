// Author: Ravi Shanker Vidapalapati
// Created (14 Dec 2026, tracker 1.54, review findings 04 and 05): fixed references stop a second save.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { aiDraftKey, approvalKey, claimOperation, opKeyOf, recordOperation, uuidFromKey } from "../src/lib/operation-keys.ts";

test("only references the app makes are accepted", () => {
  assert.equal(opKeyOf(approvalKey(12)), "approval-12");
  assert.equal(opKeyOf(aiDraftKey(40)), "ai-draft-40");
  for (const bad of ["", null, "approval-0", "approval-x", "ai-draft-1;drop", "other-5", " approval-"]) assert.equal(opKeyOf(bad), null);
});

test("the same draft always gives the same sale token, a valid UUID; other drafts and companies differ", () => {
  const a = uuidFromKey(1, aiDraftKey(40));
  assert.equal(a, uuidFromKey(1, aiDraftKey(40)));
  assert.match(a, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  assert.notEqual(a, uuidFromKey(1, aiDraftKey(41)));
  assert.notEqual(a, uuidFromKey(2, aiDraftKey(40)));
});

const fakeConn = (onInsert, existing) => ({
  calls: [],
  async execute(sql, values) {
    this.calls.push([sql, values]);
    if (sql.startsWith("INSERT")) return onInsert();
    if (sql.startsWith("SELECT")) return [[existing].filter(Boolean)];
    return [{ affectedRows: 1 }];
  },
});

test("claim: fresh reference -> null (go on and save)", async () => {
  assert.equal(await claimOperation(fakeConn(() => [{}]), 1, "approval-3", 9), null);
  assert.equal(await claimOperation(fakeConn(() => { throw new Error("never"); }), 1, null, 9), null);
});

test("claim: used reference -> the record made the first time", async () => {
  const conn = fakeConn(() => { throw Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY" }); }, { record_type: "EXPENSE", record_id: 55, record_no: "EXP-0055", link: "/accounting/expenses" });
  assert.deepEqual(await claimOperation(conn, 1, "approval-3", 9), { recordType: "EXPENSE", recordId: 55, recordNo: "EXP-0055", link: "/accounting/expenses" });
});

test("claim: table not there yet (135 not run) -> works as before; any other failure is passed on", async () => {
  assert.equal(await claimOperation(fakeConn(() => { throw { errno: 1146 }; }), 1, "approval-3", 9), null);
  await assert.rejects(claimOperation(fakeConn(() => { throw { code: "PROTOCOL_CONNECTION_LOST" }; }), 1, "approval-3", 9));
  await recordOperation(fakeConn(() => [{}]), 1, null, { type: "X", id: 1, link: null }); // no reference: nothing to do
});

test("every save path claims the reference inside its own transaction", () => {
  const read = (f) => readFileSync(new URL(`../src/lib/${f}`, import.meta.url), "utf8");
  for (const f of ["shop-spending-core.ts", "expense-create.ts", "supplier-pay-create.ts", "purchase-actions.ts", "purchase-order-actions.ts", "staff-advance-actions.ts"]) {
    const src = read(f);
    assert.match(src, /claimOperation\(conn/, `${f} does not claim the reference`);
    assert.match(src, /recordOperation\(conn/, `${f} does not record what it made`);
  }
  const ai = read("ai/draft-actions.ts");
  assert.doesNotMatch(ai, /randomUUID/, "assistant drafts must not make a new token on each try");
  assert.match(ai, /aiDraftKey\(id\)/);
  assert.match(ai, /shopSpendingNeedsApproval/, "assistant shop spending must use the shared limit");
  assert.match(read("approval-requests.ts"), /form\.set\("op_key", opKey\)/);
  assert.match(read("approval-requests.ts"), /cashNotes: String\(payload\.cash_notes/);
});
