import test from "node:test";
import assert from "node:assert/strict";
import { afterCheck, canMarkDone, isOverdue, missingForPlan, qualitySummary, statusAfterSave } from "../src/lib/quality.ts";

const base = { status: "OPEN", whatHappened: "Saree colour faded after one wash", fixedNow: null, whyHappened: null, actionPlan: null, actionOwnerId: null, actionDue: null, actionDoneOn: null, checkResult: null };

test("an open problem needs why, what changes, who and by when before it is planned", () => {
  assert.deepEqual(missingForPlan(base), ["why it happened", "what changes so it does not happen again", "who does it", "by when"]);
  assert.equal(statusAfterSave(base), "OPEN");
  const planned = { ...base, whyHappened: "Supplier lot not colour-fast", actionPlan: "Test one piece of every new lot", actionOwnerId: 3, actionDue: "2026-12-20" };
  assert.equal(statusAfterSave(planned), "ACTION_PLANNED");
  assert.equal(statusAfterSave({ ...planned, status: "CHECKING" }), "CHECKING");
  assert.equal(canMarkDone(base) !== null, true);
  assert.equal(canMarkDone({ ...planned, status: "ACTION_PLANNED" }), null);
});

test("the check closes it, or sends it back for a new action; a check must be written", () => {
  const checking = { ...base, status: "CHECKING" };
  assert.deepEqual(afterCheck(checking, true, "No complaints for 4 weeks"), { status: "CLOSED" });
  assert.deepEqual(afterCheck(checking, false, "Two more complaints"), { status: "ACTION_PLANNED" });
  assert.ok("error" in afterCheck(checking, true, ""));
  assert.ok("error" in afterCheck(base, true, "fine fine"));
});

test("overdue and the summary", () => {
  assert.equal(isOverdue({ status: "ACTION_PLANNED", actionDue: "2026-12-01" }, "2026-12-12"), true);
  assert.equal(isOverdue({ status: "CHECKING", actionDue: "2026-12-01" }, "2026-12-12"), false);
  assert.equal(isOverdue({ status: "OPEN", actionDue: null }, "2026-12-12"), false);
  const s = qualitySummary([
    { status: "OPEN", actionDue: null, closedOn: null },
    { status: "ACTION_PLANNED", actionDue: "2026-12-01", closedOn: null },
    { status: "CHECKING", actionDue: "2026-12-01", closedOn: null },
    { status: "CLOSED", actionDue: null, closedOn: "2026-03-01" },
    { status: "CLOSED", actionDue: null, closedOn: "2025-03-01" },
    { status: "CANCELLED", actionDue: null, closedOn: null },
  ], "2026-12-12");
  assert.deepEqual(s, { open: 2, overdue: 1, checking: 1, closedThisYear: 1 });
});
