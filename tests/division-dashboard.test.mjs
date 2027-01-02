// Author: Ravi Shanker Vidapalapati
// Created (2 Jan 2027, owner 2 Jan 14:29): each division's own dashboard and who may open it; the readiness list that
// fits what a division does (chit funds and construction are never asked for products); a chit group at a glance.
import test from "node:test";
import assert from "node:assert/strict";
import { canAccess, canOpenPath, DIVISION_FEATURES, homePath } from "../src/lib/access.ts";
import { readinessSteps } from "../src/lib/division-readiness.ts";
import { groupGlance } from "../src/lib/chit.ts";

test("division dashboard: owner, accountant and division manager; the group dashboard stays group-wide", () => {
  const manager = { role: "DIVISION_MANAGER", scope: { all: false } };
  assert.equal(canOpenPath(manager, "/dashboard/division?d=5"), true, "a division manager opens their division's dashboard");
  assert.equal(canOpenPath(manager, "/dashboard"), false, "but not the whole group's");
  assert.equal(canOpenPath({ role: "ACCOUNTANT", scope: { all: true } }, "/dashboard"), true);
  assert.equal(canOpenPath({ role: "ACCOUNTANT", scope: { all: true } }, "/dashboard/division"), true);
  assert.equal(canOpenPath({ role: "CASHIER", scope: { all: false } }, "/dashboard/division"), false, "a cashier does not (deny by default)");
  assert.equal(canOpenPath("GROUP_OWNER", "/dashboard/division"), true);
  // At the chits web address the manager still lands on Chits, and may open the division dashboard.
  const atChits = { role: "DIVISION_MANAGER", scope: { all: false }, onlyFeatures: DIVISION_FEATURES.CHITS };
  assert.equal(homePath(atChits), "/chits");
  assert.equal(canAccess(atChits, "division_dashboard"), true);
  assert.equal(canAccess(atChits, "sales"), false);
});

const counts = { branches: 1, locations: 0, cashAccounts: 1, banks: 1, categories: 0, products: 0, webAddress: 1, chitGroups: 1, chitGroupsNamed: 0 };

test("readiness: chit funds and construction are never asked for products or stock locations", () => {
  const chits = readinessSteps("CHITS", counts);
  assert.ok(!chits.some((s) => /Product|stock location/.test(s.label)));
  assert.deepEqual(chits.filter((s) => !s.done).map((s) => [s.label, s.todo]), [["All tickets named in a group", "name every ticket"]]);
  assert.equal(readinessSteps("CHITS", { ...counts, chitGroupsNamed: 1 }).every((s) => s.done), true, "ready");
  const building = readinessSteps("CONSTRUCTION", counts);
  assert.deepEqual(building.map((s) => s.label), ["A branch", "A cash account", "A business bank account", "Staff web address"]);
  assert.equal(building.every((s) => s.done), true);
  // A shop is asked for products as before.
  const shop = readinessSteps("CLOTHING", counts);
  assert.deepEqual(shop.filter((s) => !s.done).map((s) => s.label), ["A stock location (warehouse or shop)", "Product groups", "Products"]);
  // Not known yet (database step not run) is never taken as done.
  const unknown = readinessSteps("CONSTRUCTION", { ...counts, webAddress: null });
  assert.deepEqual(unknown.filter((s) => !s.done).map((s) => s.todo), ["needs the database step 160"]);
  assert.equal(readinessSteps("CHITS", { ...counts, chitGroups: null, chitGroupsNamed: null }).filter((s) => /159/.test(s.todo)).length, 2);
});

test("a chit group at a glance: the calendar month, dues, collected with the set-off, still to collect, fee in the period", () => {
  const R = (r) => BigInt(Math.round(r * 100));
  const schedule = [1, 2, 3].map((m) => ({ month: m, notLifted: R(m === 1 ? 50000 : 45000), lifted: R(50000), payout: R(150000) }));
  const tickets = [1, 2, 3].map((i) => ({ id: i, ticketNo: i, name: `M${i}`, liftedMonth: i === 1 ? 1 : null }));
  const g = {
    startMonth: "2026-12-01", months: 3, schedule, tickets,
    lifts: [{ month: 1, memberId: 1, date: "2026-12-10", income: R(0), fee: null, status: "RECORDED" },
      { month: 2, memberId: 2, date: "2027-01-10", income: R(5000), fee: R(1500), status: "RECORDED" },
      { month: 2, memberId: 3, date: "2027-01-09", income: R(5000), fee: R(9999), status: "CANCELLED" }],
    receipts: [{ memberId: 1, month: 2, amount: R(50000), status: "RECORDED" }, { memberId: 3, month: 2, amount: R(10000), status: "RECORDED" },
      { memberId: 3, month: 2, amount: R(35000), status: "CANCELLED" }],
  };
  const v = groupGlance(g, "2027-01-15", "2027-01-01");
  assert.equal(v.month, 2);
  assert.equal(v.lifted, true);
  assert.equal(v.dues, R(50000 + 45000 + 45000));
  assert.equal(v.collected, R(50000 + 10000 + 45000), "receipts plus the lifter's own 45,000 kept back");
  assert.equal(v.toCollect, R(35000));
  assert.equal(v.earned, R(1500), "the fee of the lift in the period; the cancelled lift does not count");
  assert.equal(groupGlance(g, "2026-11-20", "2026-11-01").month, 1, "before the start: month 1");
  assert.equal(groupGlance(g, "2027-09-01", "2027-09-01").month, 3, "after the end: the last month");
});
