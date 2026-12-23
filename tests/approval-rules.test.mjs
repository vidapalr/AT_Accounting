import test from "node:test";
import assert from "node:assert/strict";
import { needsApproval, firstStatus, canCheck, canFinalApprove, canReject, canCancel, rupeesToLimit, parseLimit, shopSpendingLimit, canPostAgain, STUCK_AFTER_MINUTES } from "../src/lib/approval-rules.ts";

test("no limit set means nothing needs approval; the owner never needs it", () => {
  assert.equal(needsApproval("ACCOUNTANT", null, 10_000_000n), false);
  assert.equal(needsApproval("GROUP_OWNER", 100n, 10_000_000n), false);
});

test("only an amount above the limit needs approval", () => {
  assert.equal(needsApproval("ACCOUNTANT", 500000n, 500000n), false);
  assert.equal(needsApproval("ACCOUNTANT", 500000n, 500001n), true);
});

test("a cashier's request goes to the accountant first, others straight to final", () => {
  assert.equal(firstStatus("CASHIER"), "WAITING_CHECK");
  assert.equal(firstStatus("ACCOUNTANT"), "WAITING_FINAL");
  assert.equal(firstStatus("DIVISION_MANAGER"), "WAITING_FINAL");
});

test("three steps: accountant checks, then manager or owner approves; owner may skip the check", () => {
  const r = { status: "WAITING_CHECK", requestedBy: 5 };
  assert.equal(canCheck("ACCOUNTANT", 9, r), true);
  assert.equal(canFinalApprove("DIVISION_MANAGER", 8, r), false);
  assert.equal(canFinalApprove("GROUP_OWNER", 1, r), true);
  const f = { status: "WAITING_FINAL", requestedBy: 5 };
  assert.equal(canFinalApprove("DIVISION_MANAGER", 8, f), true);
  assert.equal(canFinalApprove("ACCOUNTANT", 9, f), false);
  assert.equal(canFinalApprove("CASHIER", 7, f), false);
});

test("nobody approves their own request", () => {
  const r = { status: "WAITING_FINAL", requestedBy: 8 };
  assert.equal(canFinalApprove("DIVISION_MANAGER", 8, r), false);
  assert.equal(canFinalApprove("GROUP_OWNER", 8, r), false);
  assert.equal(canCheck("ACCOUNTANT", 8, { status: "WAITING_CHECK", requestedBy: 8 }), false);
  assert.equal(canReject("DIVISION_MANAGER", 8, r), false);
});

test("decided requests can no longer be acted on; the asker can withdraw only while waiting", () => {
  const done = { status: "APPROVED", requestedBy: 5 };
  assert.equal(canFinalApprove("GROUP_OWNER", 1, done), false);
  assert.equal(canCancel(5, done), false);
  assert.equal(canCancel(5, { status: "WAITING_CHECK", requestedBy: 5 }), true);
  assert.equal(canCancel(6, { status: "WAITING_CHECK", requestedBy: 5 }), false);
});

test("limit text", () => {
  assert.equal(rupeesToLimit(""), null);
  assert.equal(rupeesToLimit("5,000"), 500000n);
  assert.equal(rupeesToLimit("10.5"), 1050n);
  assert.throws(() => rupeesToLimit("abc"));
  assert.equal(parseLimit("500000"), 500000n);
  assert.equal(parseLimit(""), null);
});

// Author: Ravi Shanker Vidapalapati. Tests for tracker 1.54 (14 Dec 2026), review findings 03 and 04.
test("one shop-spending limit: cashier gets the smaller limit, manager none, accountant the owner's", () => {
  const fixed = 500000n; // ₹5,000
  assert.equal(shopSpendingLimit("CASHIER", null, fixed), fixed);
  assert.equal(shopSpendingLimit("CASHIER", 200000n, fixed), 200000n);
  assert.equal(shopSpendingLimit("CASHIER", 900000n, fixed), fixed);
  assert.equal(shopSpendingLimit("DIVISION_MANAGER", 100n, fixed), null);
  assert.equal(shopSpendingLimit("ACCOUNTANT", 300000n, fixed), 300000n);
  assert.equal(shopSpendingLimit("ACCOUNTANT", null, fixed), null);
  // A cashier above the limit needs approval whichever screen it comes from.
  assert.equal(needsApproval("CASHIER", shopSpendingLimit("CASHIER", null, fixed), 600000n), true);
  assert.equal(needsApproval("CASHIER", shopSpendingLimit("CASHIER", null, fixed), 500000n), false);
});

test("'Post it now' only for a request stuck in POSTING, after a few minutes, for an approver who did not ask", () => {
  const r = (status, minutes, requestedBy = 7) => ({ status, requestedBy, minutesSinceApproval: minutes });
  assert.equal(canPostAgain("GROUP_OWNER", 1, r("POSTING", STUCK_AFTER_MINUTES)), true);
  assert.equal(canPostAgain("GROUP_OWNER", 1, r("POSTING", 1)), false); // may still be saving
  assert.equal(canPostAgain("GROUP_OWNER", 1, r("APPROVED", 60)), false);
  assert.equal(canPostAgain("DIVISION_MANAGER", 1, r("POSTING", 30)), true);
  assert.equal(canPostAgain("CASHIER", 1, r("POSTING", 30)), false);
  assert.equal(canPostAgain("GROUP_OWNER", 7, r("POSTING", 30)), false); // own request
});

// Author: Ravi Shanker Vidapalapati. Added 23 Dec 2026 (tracker 4.1 approval designer).
test("approval design: default as before; one step; owner only; unreadable values are the stricter choice", async () => {
  const r = await import("../src/lib/approval-rules.ts");
  const waiting = { status: "WAITING_FINAL", requestedBy: 9 };
  assert.equal(r.firstStatus("CASHIER"), "WAITING_CHECK");
  assert.equal(r.firstStatus("CASHIER", { steps: 1, finalBy: "MANAGER_OR_OWNER" }), "WAITING_FINAL");
  assert.equal(r.firstStatus("ACCOUNTANT", { steps: 2, finalBy: "OWNER_ONLY" }), "WAITING_FINAL");
  assert.equal(r.canFinalApprove("DIVISION_MANAGER", 1, waiting), true);
  assert.equal(r.canFinalApprove("DIVISION_MANAGER", 1, waiting, { steps: 2, finalBy: "OWNER_ONLY" }), false);
  assert.equal(r.canReject("DIVISION_MANAGER", 1, waiting, { steps: 2, finalBy: "OWNER_ONLY" }), false);
  assert.equal(r.canFinalApprove("GROUP_OWNER", 1, waiting, { steps: 2, finalBy: "OWNER_ONLY" }), true);
  assert.equal(r.canFinalApprove("GROUP_OWNER", 9, waiting, { steps: 2, finalBy: "OWNER_ONLY" }), false, "never their own");
  assert.deepEqual(r.parseDesign(undefined, undefined), r.DEFAULT_DESIGN);
  assert.deepEqual(r.parseDesign("1", "OWNER_ONLY"), { steps: 1, finalBy: "OWNER_ONLY" });
  assert.deepEqual(r.parseDesign("7", "anyone"), { steps: 2, finalBy: "OWNER_ONLY" });
  assert.equal(r.waitingWords("WAITING_FINAL", { steps: 1, finalBy: "OWNER_ONLY" }), "Waiting for the owner");
});
