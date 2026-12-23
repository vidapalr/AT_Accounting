// Author: Ravi Shanker Vidapalapati
// Created (22 Dec 2026, tracker 1.71): the rules of a scheduled payment (scheduled-payment-rules.ts): what a plan
// needs, what a payment must match to settle it, and how due days are named.
import test from "node:test";
import assert from "node:assert/strict";
import { addDays, dueState, payProblem, scheduleProblems } from "../src/lib/scheduled-payment-rules.ts";

const T = "2026-12-22";
const good = { amount: 500000n, dueDate: "2026-12-28", source: "BUSINESS_BANK", method: "UPI", bankAccountId: 7, cashAccountId: null, note: "" };

test("a correct plan passes; each missing or wrong part is named", () => {
  assert.deepEqual(scheduleProblems(good, T, 1000000n), []);
  assert.match(scheduleProblems({ ...good, amount: null }, T, 1000000n).join(), /amount/);
  assert.match(scheduleProblems({ ...good, amount: 0n }, T, 1000000n).join(), /more than zero/);
  assert.match(scheduleProblems({ ...good, dueDate: "2026-02-30" }, T, 1000000n).join(), /day to pay/);
  assert.match(scheduleProblems({ ...good, dueDate: "2026-12-21" }, T, 1000000n).join(), /today or a later day/);
  assert.deepEqual(scheduleProblems({ ...good, dueDate: T }, T, 1000000n), [], "today is allowed");
  assert.match(scheduleProblems({ ...good, dueDate: "2028-01-01" }, T, 1000000n).join(), /within the next year/);
  assert.match(scheduleProblems({ ...good, note: "x".repeat(301) }, T, 1000000n).join(), /300/);
});

test("where the money comes from must fit how it is paid", () => {
  assert.match(scheduleProblems({ ...good, bankAccountId: null }, T, 1000000n).join(), /choose the bank/);
  assert.match(scheduleProblems({ ...good, method: "CASH" }, T, 1000000n).join(), /choose the bank/);
  assert.deepEqual(scheduleProblems({ ...good, source: "BUSINESS_CASH", method: "CASH", bankAccountId: null, cashAccountId: 3 }, T, 1000000n), []);
  assert.match(scheduleProblems({ ...good, source: "BUSINESS_CASH", method: "UPI", bankAccountId: null, cashAccountId: 3 }, T, 1000000n).join(), /cash drawer/);
  assert.deepEqual(scheduleProblems({ ...good, source: "OWNER_PERSONAL", bankAccountId: null }, T, 1000000n), []);
  assert.match(scheduleProblems({ ...good, source: "OWNER_PERSONAL" }, T, 1000000n).join(), /own pocket/);
  assert.match(scheduleProblems({ ...good, source: "INVESTOR_BANK" }, T, 1000000n).join(), /where the money will come from/);
});

test("a plan cannot be more than is still owed and not yet planned; unreadable owed is never taken as zero", () => {
  assert.match(scheduleProblems(good, T, 400000n).join(), /more than is still owed and not yet planned \(₹4,000/);
  assert.match(scheduleProblems(good, T, 0n).join(), /fully paid or already planned/);
  assert.deepEqual(scheduleProblems(good, T, 500000n), [], "exactly what is owed is allowed");
  assert.match(scheduleProblems(good, T, null).join(), /could not be read/);
});

test("a payment settles a plan only while it is scheduled, for the same expense or supplier, division and amount", () => {
  const row = { status: "SCHEDULED", kind: "EXPENSE", expense_id: 5, supplier_id: null, division_id: 2, amount: 500000n, paid_on: null, version: 3, due_date: "2026-12-28" };
  const pay = { kind: "EXPENSE", targetId: 5, divisionId: null, amount: 500000n, version: 3 };
  assert.equal(payProblem(row, pay), null);
  assert.match(payProblem({ ...row, status: "PAID", paid_on: "2026-12-20" }, pay), /already paid on 2026-12-20/);
  assert.match(payProblem({ ...row, status: "CANCELLED" }, pay), /cancelled/);
  assert.match(payProblem(row, { ...pay, targetId: 6 }), /different expense or supplier/);
  assert.match(payProblem(row, { ...pay, kind: "SUPPLIER" }), /different expense or supplier/);
  assert.match(payProblem(row, { ...pay, amount: 400000n }), /scheduled amount is ₹5,000/);
  const sup = { ...row, kind: "SUPPLIER", expense_id: null, supplier_id: 9 };
  assert.equal(payProblem(sup, { kind: "SUPPLIER", targetId: 9, divisionId: 2, amount: 500000n, version: 3 }), null);
  assert.match(payProblem(sup, { kind: "SUPPLIER", targetId: 9, divisionId: 3, amount: 500000n, version: 3 }), /another division/);
  // Review D33-07 (23 Dec 2026): a form opened before the plan was changed, or with no version, settles nothing.
  assert.match(payProblem(row, { ...pay, version: 2 }), /changed after this screen was opened \(now ₹5,000.00, due 2026-12-28\)/);
  assert.match(payProblem(row, { ...pay, version: null }), /changed after this screen was opened/);
});

test("due days: overdue, today, this week, later; month and year ends", () => {
  assert.equal(dueState("2026-12-21", T), "overdue");
  assert.equal(dueState(T, T), "today");
  assert.equal(dueState("2026-12-29", T), "week");
  assert.equal(dueState("2026-12-30", T), "later");
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addDays("2028-02-28", 1), "2028-02-29");
});
