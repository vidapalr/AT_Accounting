// Author: Ravi Shanker Vidapalapati
// Created (14 Dec 2026, tracker 1.55 part 2): review D3-01, D3-02, D2-02 and the remaining parts of 10 and 11.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { advanceAgainstRequestProblem } from "../src/lib/staff-requests.ts";
import { canMarkDone, savePlanProblem } from "../src/lib/quality.ts";
import { totalsFromGroups, winRate } from "../src/lib/deals-math.ts";
import { whatsappParts } from "../src/lib/share-text.ts";

const read = (f) => readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8");

test("D3-01: an advance for an approved request must be the approved amount", () => {
  assert.equal(advanceAgainstRequestProblem(400000n, 400000n), null);
  assert.match(advanceAgainstRequestProblem(600000n, 400000n), /approved for ₹4,000.*Nothing was given/);
  assert.match(advanceAgainstRequestProblem(399900n, 400000n), /approved for ₹4,000/);
  assert.match(advanceAgainstRequestProblem(400000n, null), /no approved amount/);
  const src = read("lib/staff-advance-request.ts"); // moved here in 1.59 part 2
  assert.match(src, /status = 'APPROVED' FOR UPDATE/, "the request is read and held before anything is saved");
  assert.match(src, /Staff requests are not set up yet/, "a missing table stops, it does not pass");
  assert.match(src, /if \(u\.affectedRows !== 1\) throw new RequestProblem/);
  assert.match(read("lib/staff-advance-actions.ts"), /await holdApprovedRequest\(conn/);
});

const planned = { status: "ACTION_PLANNED", whatHappened: "Colour ran", fixedNow: "Replaced", whyHappened: "Dye not fixed by supplier", actionPlan: "Wash test on every new batch", actionOwnerId: 4, actionDue: "2026-12-30", actionDoneOn: null, checkResult: null };

test("D3-02: a planned action cannot lose its plan, and cannot be marked done incomplete", () => {
  assert.equal(canMarkDone(planned), null);
  for (const gap of [{ whyHappened: "" }, { actionPlan: null }, { actionOwnerId: null }, { actionDue: null }]) {
    assert.match(canMarkDone({ ...planned, ...gap }), /not complete/);
    assert.match(savePlanProblem(planned, { ...planned, ...gap }), /Nothing was saved/);
    assert.match(savePlanProblem({ ...planned, status: "CHECKING" }, { ...planned, ...gap }), /Fill in/);
  }
  // An open problem can still be filled in bit by bit.
  assert.equal(savePlanProblem({ ...planned, status: "OPEN" }, { ...planned, status: "OPEN", actionPlan: null }), null);
});

test("10: pipeline totals cover every deal (401 deals of ₹1,000 = ₹4,01,000)", () => {
  const t = totalsFromGroups([{ stage: "ENQUIRY", count: 401, valuePaise: 40100000n }, { stage: "WON", count: 3, valuePaise: 300000n }, { stage: "LOST", count: 1, valuePaise: 0n }, { stage: "NOT_A_STAGE", count: 9, valuePaise: 1n }]);
  assert.equal(t.ENQUIRY.count, 401);
  assert.equal(t.ENQUIRY.valuePaise, 40100000n);
  assert.equal(winRate(t.WON.count, t.LOST.count), 75);
  assert.match(read("app/(workspace)/accounting/deals/page.tsx"), /GROUP BY stage/);
});

test("11: WhatsApp parts never split or drop an item, each within the size", () => {
  const lines = Array.from({ length: 120 }, (_, i) => `Cotton saree red ${i + 1} (SKU-${1000 + i}) at Kukatpally: 0 left`);
  const parts = whatsappParts("Items to reorder", lines, 1500);
  assert.ok(parts.length > 1);
  for (const p of parts) assert.ok(p.length <= 1500, `part is ${p.length} long`);
  const back = parts.flatMap((p) => p.split("\n").slice(1));
  assert.deepEqual(back, lines);
  assert.match(parts[0], /^Items to reorder \(part 1 of \d+\):/);
  assert.deepEqual(whatsappParts("x", []), []);
  assert.equal(whatsappParts("Items", ["a", "b"]).length, 1);
});

test("D2-02: every screen sends for approval through the one helper with the form's token", () => {
  for (const f of ["lib/expense-actions.ts", "lib/supplier-pay-actions.ts", "lib/shop-spending-approval.ts"]) {
    const src = read(f);
    assert.match(src, /sendForApproval\(/, f);
    assert.doesNotMatch(src, /INSERT INTO acct_approval_requests/, `${f} still inserts by itself`);
  }
  for (const p of ["app/(workspace)/accounting/expenses/page.tsx", "app/(workspace)/accounting/pay-supplier/page.tsx", "app/(workspace)/accounting/shop-spending/page.tsx"]) {
    assert.match(read(p), /name="submit_token" value=\{randomUUID\(\)\}/, p);
  }
  // Review D16c (16 Dec 2026): the reference is required for approval requests too.
  assert.match(read("lib/approval-request-create.ts"), /claimRequiredOperation\(conn, businessId, key/);
});

// Author: Ravi Shanker Vidapalapati. Tests for tracker 1.59 (review D4, 14 Dec 2026).
test("D4/D3-01: an advance opened from a request never falls back to a plain advance", () => {
  const src = read("lib/staff-advance-actions.ts");
  assert.match(src, /const fromRequest = text\("mode"\) === "REQUEST"/);
  assert.match(src, /if \(\(fromRequest \|\| rawRequest !== ""\) && requestId === 0\)/);
  const page = read("app/(workspace)/accounting/staff-advances/page.tsx");
  assert.match(page, /FROM acct_staff_requests r JOIN acct_employees e/, "the form reads the request from the database");
  assert.doesNotMatch(page, /readOnly=\{\/\^\\d\{1,10\}\$\/\.test\(query\.request/, "the amount no longer comes from the web address");
});

test("D4-01: deals sections use the database counts; last 90 days is 90 dates", () => {
  const page = read("app/(workspace)/accounting/deals/page.tsx");
  assert.match(page, /closedCount === 0/);
  assert.match(page, /totals\[stage\]\.count === 0/);
  assert.match(page, /closedWindow\(today\)/); // 1.59 part 2: India's dates from the app
});

test("D4 on 11: running low keeps a fixed order and says when a later page is empty", () => {
  assert.match(read("lib/low-stock-data.ts"), /v\.id, w\.id\$\{page\}/);
  const page = read("app/(workspace)/accounting/low-stock/page.tsx");
  assert.match(page, /No more items on this page/);
  assert.match(page, /Send items \$\{firstNo\} to/);
});

test("D4: Expenses and Pay supplier say 'Already sent for approval' for a repeat", () => {
  for (const p of ["app/(workspace)/accounting/expenses/page.tsx", "app/(workspace)/accounting/pay-supplier/page.tsx"]) {
    assert.match(read(p), /"already-sent": "Already sent for approval\. Nothing was sent twice\./, p);
  }
  for (const f of ["lib/expense-actions.ts", "lib/supplier-pay-actions.ts"]) assert.match(read(f), /sent === "already" \? "already-sent"/, f);
});

// Author: Ravi Shanker Vidapalapati. Tracker 1.59 part 2 (review of 14 Dec, 16:01).
import { closedWindow } from "../src/lib/deals-math.ts";
import { spendingRoute } from "../src/lib/ai/spending-route.ts";

test("3.4: the 90-day window is India's dates, today included, future and day 90 left out", () => {
  const w = closedWindow("2026-12-14");
  const inWindow = (d) => d >= w.from && d <= w.to;
  assert.equal(inWindow("2026-12-14"), true); // closed today
  assert.equal(inWindow("2026-09-16"), true); // 89 days ago
  assert.equal(inWindow("2026-09-15"), false); // 90 days ago
  assert.equal(inWindow("2026-12-15"), false); // future date
  assert.deepEqual(closedWindow("2026-03-01"), { from: "2025-12-02", to: "2026-03-01" }); // across a year end
  // At 00:15 IST on 14 Dec the UTC date is still 13 Dec; the page passes India's date, never the database clock.
  const istToday = new Date(Date.UTC(2026, 11, 13, 18, 45) + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
  assert.equal(istToday, "2026-12-14");
  const page = read("app/(workspace)/accounting/deals/page.tsx");
  assert.doesNotMatch(page, /CURDATE\(\)/);
  assert.match(page, /closed_on BETWEEN \? AND \?/);
});

test("3.1: an assistant draft's earlier outcome wins over today's limit or role", () => {
  assert.equal(spendingRoute({ recordType: "APPROVAL_REQUEST" }, () => false), "already-requested");
  assert.equal(spendingRoute({ recordType: "APPROVAL_REQUEST" }, () => true), "already-requested");
  assert.equal(spendingRoute({ recordType: "EXPENSE" }, () => true), "already-saved");
  assert.equal(spendingRoute(null, () => true), "request");
  assert.equal(spendingRoute(null, () => false), "save");
  let asked = false;
  spendingRoute({ recordType: "EXPENSE" }, () => { asked = true; return true; });
  assert.equal(asked, false, "the limit is not even worked out when the draft already has an outcome");
  const ai = read("lib/ai/draft-actions.ts");
  assert.match(ai, /findOperation\(db, user\.legal_business_id, \[aiDraftKey\(id\), aiDraftRequestKey\(id\)\]\)/);
  assert.match(ai, /opKey: aiDraftKey\(id\) \}, paise\)/, "the request uses the same reference as the direct save");
  assert.match(read("lib/shop-spending-core.ts"), /used\.recordType === "APPROVAL_REQUEST"/);
});

test("3.2: request links carry only the request; an unusable request fills nothing in", () => {
  assert.match(read("app/(workspace)/accounting/requests/page.tsx"), /href=\{`\/accounting\/staff-advances\?request=\$\{r\.id\}`\}/);
  const page = read("app/(workspace)/accounting/staff-advances/page.tsx");
  assert.match(page, /!requestLink && \/\^\\d\{1,10\}\$\/\.test\(query\.employee/); // tightened in part 3
  assert.match(page, /Give a separate advance \(not for a request\)/);
  assert.match(read("lib/staff-advance-actions.ts"), /const back = backRequest \? `\$\{PAGE\}\?request=\$\{backRequest\}&`/);
});

test("3.3: going live always makes one merge point; undo instructions match", () => {
  const go = readFileSync(new URL("../docs/GO_LIVE.md", import.meta.url), "utf8");
  assert.match(go, /git merge --no-ff feat\/ledger-dry-run/);
  assert.match(readFileSync(new URL("../CLAUDE.md", import.meta.url), "utf8"), /git merge --no-ff feat\/ledger-dry-run/);
});

// Author: Ravi Shanker Vidapalapati. Tracker 1.59 part 3 (review of 14 Dec, 16:37).
test("3.3: any link with a request parameter, even a broken one, fills nothing in", () => {
  const page = read("app/(workspace)/accounting/staff-advances/page.tsx");
  assert.match(page, /const requestLink = query\.request !== undefined;/);
  assert.match(page, /That request link is not valid\./);
  assert.match(page, /defaultValue=\{!requestLink && /);
  assert.doesNotMatch(page, /requestParam === null && \/\^/);
});

test("3.4: assistant attempts: claim gives an attempt number, finish needs it", () => {
  const src = read("lib/ai/draft-attempt.ts");
  assert.match(src, /attempts = LAST_INSERT_ID\(attempts \+ 1\)/);
  assert.match(src, /status = 'PROCESSING' AND attempts = \?/);
  const ai = read("lib/ai/draft-actions.ts");
  assert.match(ai, /claimDraftAttempt\(db, user\.legal_business_id, id, user\.id\)/);
  assert.match(ai, /finishDraftAttempt\(db, user\.legal_business_id, id, attempt!/);
  assert.doesNotMatch(ai, /UPDATE acct_ai_drafts SET status = \?, result_note = \?, result_link = \?, decided_at = UTC_TIMESTAMP\(\) WHERE id = \?`/);
});

// Tracker 1.60 (review 09 P2), Ravi Shanker Vidapalapati: the data-changing step is step 6 (it was step 5 before
// part 5 added a step); the test now checks that number in the script too.
test("3.2: the rollback data checks exist and only step 6 changes data, commented out", () => {
  const sql = readFileSync(new URL("../scripts/release-rollback-checks.sql", import.meta.url), "utf8");
  assert.match(sql, /-- STEP 6 \(changes data\)/);
  // Tracker 1.60 (review D10-02): held and checked approvals are listed before and after an undo (reads only).
  assert.match(sql, /k\.record_type = 'EXPENSE_PAYMENT' AND NOT EXISTS \(SELECT 1 FROM acct_expense_payments/, "a linked payment that is gone is listed");
  assert.match(sql, /-- STEP 9 \(reads only[^\n]*\n[\s\S]*WHERE r\.status IN \('NEEDS_CHECK', 'CHECKED'\)/);
  assert.match(sql, /Steps 1 to 5 only read\. Step 6 changes drafts\./);
  const live = sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
  assert.doesNotMatch(live, /\bUPDATE\b|\bDELETE\b|\bINSERT\b/i, "only reads run as pasted");
  assert.match(sql, /-- UPDATE acct_ai_drafts d/);
  assert.match(readFileSync(new URL("../docs/releases/2026-12-14-b.md", import.meta.url), "utf8"), /5b\. Data checks for a rollback/);
});
