import test from "node:test";
import assert from "node:assert/strict";

const R = await import("../src/lib/staff-requests.ts");
const base = { fromDate: "2026-12-10", toDate: "2026-12-12", dayStatus: "", branchId: null, amountPaise: null, reason: "Wedding" };

test("checkRequest: leave, attendance fix, shift move and advance", () => {
  assert.equal(R.checkRequest({ ...base, kind: "LEAVE" }, "2026-12-03", 1).kind, "LEAVE");
  assert.ok("error" in R.checkRequest({ ...base, kind: "LEAVE", toDate: "2026-12-01" }, "2026-12-03", 1));
  assert.ok("error" in R.checkRequest({ ...base, kind: "LEAVE", toDate: "2027-02-01" }, "2026-12-03", 1));
  assert.ok("error" in R.checkRequest({ ...base, kind: "ATTENDANCE_FIX", dayStatus: "PRESENT" }, "2026-12-03", 1), "future day");
  const fix = R.checkRequest({ ...base, kind: "ATTENDANCE_FIX", fromDate: "2026-12-02", dayStatus: "PRESENT" }, "2026-12-03", 1);
  assert.equal(fix.toDate, "2026-12-02");
  assert.ok("error" in R.checkRequest({ ...base, kind: "SHIFT_MOVE", branchId: 1 }, "2026-12-03", 1), "own branch");
  assert.equal(R.checkRequest({ ...base, kind: "SHIFT_MOVE", branchId: 2 }, "2026-12-03", 1).branchId, 2);
  assert.ok("error" in R.checkRequest({ ...base, kind: "ADVANCE" }, "2026-12-03", 1), "no amount");
  assert.equal(R.checkRequest({ ...base, kind: "ADVANCE", amountPaise: 300000n }, "2026-12-03", 1).amountPaise, 300000n);
  assert.ok("error" in R.checkRequest({ ...base, kind: "NOPE" }, "2026-12-03", 1));
});

test("approval steps: manager first, owner above Rs 5,000, owner when no manager login", () => {
  assert.equal(R.firstStep({ employeeId: 4, hasLogin: true }), "MANAGER");
  assert.equal(R.firstStep({ employeeId: 4, hasLogin: false }), "OWNER");
  assert.equal(R.firstStep(null), "OWNER");
  assert.equal(R.afterManagerYes("ADVANCE", 500000n), "APPROVED");
  assert.equal(R.afterManagerYes("ADVANCE", 500001n), "OWNER");
  assert.equal(R.afterManagerYes("LEAVE", null), "APPROVED");
});

test("canDecide: manager on their step, owner on his or after 2 days, never your own", () => {
  const r = { status: "WAITING", step: "MANAGER", managerEmployeeId: 4, employeeId: 7, ageHours: 25 };
  assert.equal(R.canDecide(r, { isOwner: false, employeeId: 4 }), true);
  assert.equal(R.canDecide(r, { isOwner: true, employeeId: null }), false, "manager still has time");
  assert.equal(R.canDecide({ ...r, ageHours: 48 }, { isOwner: true, employeeId: null }), true, "2 days passed");
  assert.equal(R.canDecide({ ...r, step: "OWNER" }, { isOwner: false, employeeId: 4 }), false);
  assert.equal(R.canDecide({ ...r, step: "OWNER" }, { isOwner: true, employeeId: null }), true);
  assert.equal(R.canDecide({ ...r, step: "OWNER", employeeId: 9 }, { isOwner: true, employeeId: 9 }), false, "own request");
  assert.equal(R.canDecide({ ...r, status: "APPROVED" }, { isOwner: true, employeeId: null }), false);
});

test("requestDays and managerLoop", () => {
  assert.deepEqual(R.requestDays("2026-12-30", "2027-01-02"), ["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
  const m = new Map([[2, 1], [3, 2], [1, null]]);
  assert.equal(R.managerLoop(1, 3, m), true, "1 cannot report to 3, who reports to 2, who reports to 1");
  assert.equal(R.managerLoop(3, 1, m), false);
  assert.equal(R.managerLoop(5, 5, m), true);
});
