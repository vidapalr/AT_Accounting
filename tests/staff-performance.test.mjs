import test from "node:test";
import assert from "node:assert/strict";

const P = await import("../src/lib/staff-performance.ts");

test("periods: Indian financial year quarters, halves and years", () => {
  assert.deepEqual([P.periodFromKey("Q-2026-3").from, P.periodFromKey("Q-2026-3").to], ["2026-10-01", "2026-12-31"]);
  assert.deepEqual([P.periodFromKey("Q-2026-4").from, P.periodFromKey("Q-2026-4").to], ["2027-01-01", "2027-03-31"]);
  assert.deepEqual([P.periodFromKey("H-2026-2").from, P.periodFromKey("H-2026-2").to], ["2026-10-01", "2027-03-31"]);
  assert.deepEqual([P.periodFromKey("Y-2026").from, P.periodFromKey("Y-2026").to], ["2026-04-01", "2027-03-31"]);
  assert.equal(P.periodFromKey("M-2026-02").to, "2026-02-28");
  assert.equal(P.periodFromKey("bad"), null);
  assert.equal(P.periodContaining("QUARTER", "2026-12-04").key, "Q-2026-3");
  assert.equal(P.periodContaining("QUARTER", "2027-02-10").key, "Q-2026-4");
  assert.equal(P.periodContaining("HALF", "2026-05-01").key, "H-2026-1");
  assert.equal(P.previousPeriod(P.periodFromKey("Q-2026-1")).key, "Q-2025-4");
  assert.equal(P.previousPeriod(P.periodFromKey("M-2026-01")).key, "M-2025-12");
  assert.deepEqual(P.monthsOf(P.periodFromKey("Q-2026-4")), ["2027-01", "2027-02", "2027-03"]);
});

test("credit: seller full, helper half each (odd paisa to the seller), returns take back the same shares", () => {
  const bills = [
    { saleId: 1, branchId: 1, customerKey: "c1", sellerId: 10, helperId: null, valuePaise: 100000n, costPaise: 60000n, costMissing: false },
    { saleId: 2, branchId: 1, customerKey: "c1", sellerId: 10, helperId: 20, valuePaise: 100001n, costPaise: 50000n, costMissing: false },
    { saleId: 3, branchId: 2, customerKey: null, sellerId: null, helperId: 20, valuePaise: 50000n, costPaise: 0n, costMissing: true },
    { saleId: 4, branchId: 2, customerKey: "c2", sellerId: null, helperId: null, valuePaise: 70000n, costPaise: 30000n, costMissing: false },
  ];
  const byId = new Map(bills.map((b) => [b.saleId, b]));
  const returns = [{ saleId: 2, valuePaise: 20000n, costPaise: 10000n }];
  const s = P.scoreStaff(bills, returns, byId);
  assert.equal(s.get(10).netSales, 100000n + 50001n - 10000n);
  assert.equal(s.get(20).netSales, 50000n + 25000n - 10000n);
  assert.equal(s.get(10).bills, 2);
  assert.equal(s.get(10).repeatCustomers, 1, "c1 came back");
  assert.equal(s.get(20).costMissing, true);
  assert.equal(s.has(0), false);
  const br = P.branchSales(bills, returns, byId);
  assert.equal(br.get(2).netSales, 120000n, "owner's bill counts for the branch");
  assert.equal(P.ratio(500000n, 0n), null, "no cost means no ROI, not infinite");
  assert.equal(P.ratio(450000n, 150000n), 3);
  assert.equal(P.growthPct(200000n, 50000n, 1000000n), null, "base too small");
  assert.equal(P.growthPct(1500000n, 1000000n, 1000000n), 50);
});

test("awards: ties share, nobody qualifying says why", () => {
  const att = (o = {}) => ({ present: 25, half: 0, absent: 0, leave: 0, recorded: 30, ...o });
  const person = (id, name, sales, extra = {}) => ({
    employeeId: id, name, branchId: 1, active: true, cost: 1500000n, costEstimated: false, target: null, previousNetSales: 0n,
    attendance: att(), score: { employeeId: id, bills: 3, netSales: sales, margin: sales / 2n, costMissing: false, customers: 2, repeatCustomers: 0 }, ...extra,
  });
  const people = [
    person(1, "Asha", 5000000n, { target: 4000000n, previousNetSales: 2000000n }),
    person(2, "Ravi", 5000000n, { attendance: att({ absent: 1 }) }),
    person(3, "Hema", 1000000n, { attendance: att({ recorded: 10 }) }),
  ];
  const w = P.awardWinners(people, [{ id: 1, name: "Main Road", netSales: 9000000n, cost: 3000000n }, { id: 2, name: "ECIL", netSales: 1000000n, cost: 0n }], 30);
  const by = Object.fromEntries(w.map((x) => [x.key, x]));
  assert.deepEqual(by.BEST_PERFORMER.names, ["Asha", "Ravi"], "tie shares the award");
  assert.deepEqual(by.TARGET_ACHIEVER.names, ["Asha"]);
  assert.equal(by.TARGET_ACHIEVER.figure, "125% of target");
  assert.deepEqual(by.MOST_IMPROVED.names, ["Asha"]);
  assert.deepEqual(by.PERFECT_ATTENDANCE.names, ["Asha"], "Ravi absent once, Hema's record too short");
  assert.equal(by.CUSTOMER_FAVOURITE.names.length, 0);
  assert.ok(by.CUSTOMER_FAVOURITE.note);
  assert.deepEqual(by.BEST_BRANCH.names, ["Main Road"], "a branch with no staff cost is not compared");
  assert.equal(w.length, 7);
});

test("helper on a bill: none, a staff member, never the seller", async () => {
  const { parseHelper } = await import("../src/lib/sold-by-rules.ts");
  assert.equal(parseHelper("", { kind: "STAFF", employeeId: 3 }), null);
  assert.equal(parseHelper(null, { kind: "OWNER", employeeId: null }), null);
  assert.equal(parseHelper("E:4", { kind: "STAFF", employeeId: 3 }), 4);
  assert.equal(parseHelper("E:3", { kind: "STAFF", employeeId: 3 }), "same");
  assert.equal(parseHelper("E:4", { kind: "OWNER", employeeId: null }), 4);
  assert.equal(parseHelper("OWNER", { kind: "STAFF", employeeId: 3 }), "invalid");
});
