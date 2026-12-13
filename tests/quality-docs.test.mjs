import test from "node:test";
import assert from "node:assert/strict";
import { canSeeVersion, checkDraft, docState, reviewDue } from "../src/lib/quality-docs.ts";

test("review date: months later, clamped to the month's end", () => {
  assert.equal(reviewDue("2026-12-13", 12), "2027-12-13");
  assert.equal(reviewDue("2026-01-31", 1), "2026-02-28");
  assert.equal(reviewDue("2027-11-30", 3), "2028-02-29");
  assert.equal(reviewDue("2026-06-15", 6), "2026-12-15");
});

test("state of a paper", () => {
  const t = "2026-12-13";
  assert.equal(docState({ status: "WITHDRAWN", hasCurrent: true, hasDraft: false, reviewDue: null }, t), "WITHDRAWN");
  assert.equal(docState({ status: "ACTIVE", hasCurrent: false, hasDraft: false, reviewDue: null }, t), "NO_VERSION");
  assert.equal(docState({ status: "ACTIVE", hasCurrent: false, hasDraft: true, reviewDue: null }, t), "DRAFT_ONLY");
  assert.equal(docState({ status: "ACTIVE", hasCurrent: true, hasDraft: false, reviewDue: "2026-12-01" }, t), "REVIEW_LATE");
  assert.equal(docState({ status: "ACTIVE", hasCurrent: true, hasDraft: false, reviewDue: "2027-01-05" }, t), "REVIEW_SOON");
  assert.equal(docState({ status: "ACTIVE", hasCurrent: true, hasDraft: true, reviewDue: "2027-12-13" }, t), "CURRENT");
});

test("a draft needs a change note and text or a file; staff see only the current version", () => {
  assert.match(checkDraft({ body: "", documentId: null, changeNote: "First version" }), /text/);
  assert.match(checkDraft({ body: "Open the shop at 10", documentId: null, changeNote: "" }), /changed/);
  assert.equal(checkDraft({ body: "", documentId: 4, changeNote: "Price list Dec" }), null);
  assert.equal(canSeeVersion("CASHIER", "CURRENT"), true);
  assert.equal(canSeeVersion("CASHIER", "REPLACED"), false);
  assert.equal(canSeeVersion("AUDITOR", "REPLACED"), true);
  assert.equal(canSeeVersion("DIVISION_MANAGER", "DRAFT"), true);
  assert.equal(canSeeVersion("DIVISION_MANAGER", "REPLACED"), false);
  assert.equal(canSeeVersion("CASHIER", "DRAFT"), false);
});
