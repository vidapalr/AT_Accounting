// Author: Ravi Shanker Vidapalapati
// Created (20 Dec 2026, tracker 1.74 part 2): the owner's branches through branchInvestment and splitByPayer (pure).
// Changed (20 Dec 2026, owner 18:53 "numbers are mixed"): rebuilt on who actually paid; Srujana and Iland Villa cases.
import test from "node:test";
import assert from "node:assert/strict";
import { branchInvestment, NO_STOCK, shareText, splitByPayer } from "../src/lib/branch-investment.ts";
import { NO_HELD } from "../src/lib/held-by-place.ts";

const R = (r) => BigInt(r) * 100n;
const node = (t) => ({ key: "B2", label: "Branch", level: 2, divisionId: 1, branchId: 2, stillIn: 0n, people: [], own: [],
  totals: { ownerIn: 0n, ownerBack: 0n, investorsIn: 0n, investorsBack: 0n, profitPaid: 0n, ...t } });
const held = (x = {}) => { const h = { ...NO_HELD, ...x }; return { ...h, held: h.tookIn + h.investorIn + h.ownerIn - h.paidFor - h.paidInvestors - h.ownerOut + h.moved }; };

test("stock from one bill is split by who paid it; the parts add up exactly; unpaid is owed, nobody's investment", () => {
  // Srujana's bill: ₹2,41,550, paid ₹1,16,815 from the investor's bank, ₹1,24,735 still owed.
  const f = splitByPayer(R(241550), { total: R(241550), group: 0n, investor: R(116815), owner: 0n });
  assert.deepEqual(f, { cost: R(241550), group: 0n, investor: R(116815), owner: 0n, owed: R(124735) });
  const g = splitByPayer(R(100), { total: R(300), group: R(100), investor: R(100), owner: 0n });
  assert.equal(g.group + g.investor + g.owner + g.owed, R(100));
  assert.deepEqual(splitByPayer(R(5), { total: 0n, group: 0n, investor: 0n, owner: 0n }), { cost: R(5), group: 0n, investor: 0n, owner: 0n, owed: R(5) });
});

test("Srujana: investor paid straight from their bank; the group holds only the ₹4,100 in its accounts; 100% investor, no group investment", () => {
  const b = branchInvestment(node({ investorsIn: R(1001500), investorsBack: R(4000) }), held({ tookIn: R(8100), paidInvestors: R(4000) }),
    splitByPayer(R(241550), { total: R(241550), group: 0n, investor: R(116815), owner: 0n }));
  assert.equal(b.available, R(4100));
  assert.equal(b.groupPaid, 0n);
  assert.equal(b.groupHolds, R(4100)); assert.equal(b.groupBeyond, 0n);
  assert.equal(b.stock.owed, R(124735));
  assert.equal(shareText(b.investorShareBp), "100.00%"); assert.equal(shareText(b.groupShareBp), "0.00%");
});

test("Branch 2: the investor's ₹99,000 paid into the group bank; the group pays the ₹20,000 saree bill: from Branch 2's own money, 99 / 1", () => {
  const b = branchInvestment(node({ investorsIn: R(99000), ownerIn: R(1000) }), held({ investorIn: R(99000), ownerIn: R(1000) }),
    splitByPayer(R(20000), { total: R(20000), group: R(20000), investor: 0n, owner: 0n }));
  assert.equal(b.groupPaid, R(20000)); assert.equal(b.groupHolds, R(80000)); assert.equal(b.capitalDueToInvestor, R(80000));
  assert.equal(shareText(b.investorShareBp), "99.00%");
});

test("Branch 2's money ran out: the group's own ₹20,000 is its investment (82.50% / 17.50%)", () => {
  const b = branchInvestment(node({ investorsIn: R(99000), ownerIn: R(1000) }), held({ investorIn: R(99000), ownerIn: R(1000), paidFor: R(100000) }),
    splitByPayer(R(20000), { total: R(20000), group: R(20000), investor: 0n, owner: 0n }));
  assert.equal(b.groupBeyond, R(20000)); assert.equal(b.groupStillIn, R(21000));
  assert.equal(shareText(b.investorShareBp), "82.50%"); assert.equal(shareText(b.groupShareBp), "17.50%");
});

test("Iland Villa: paid back more than put in is flagged and left out of the shares, never a negative share", () => {
  const b = branchInvestment(node({ investorsIn: R(85800), investorsBack: R(150000), ownerIn: R(3550) }), held({ tookIn: R(452168), ownerIn: R(3550) }), NO_STOCK);
  assert.equal(b.investorOverPaid, true);
  assert.equal(b.investorShareBp, 0);
  assert.equal(b.groupShareBp, 10000);
});

test("nothing in: shares '—', never divided by zero; shares always add up to 100.00%", () => {
  const none = branchInvestment(node({}), NO_HELD, NO_STOCK);
  assert.equal(shareText(none.investorShareBp), "—");
  const b = branchInvestment(node({ investorsIn: R(1) }), held({ paidFor: R(3) }), NO_STOCK);
  assert.equal((b.investorShareBp ?? 0) + (b.groupShareBp ?? 0), 10000);
});

// Added 24 Dec 2026 (owner 18:39; his choice "Investment moves with the stock", at cost). Ravi Shanker Vidapalapati.
test("owner's case: Branch 1's investor paid for 100 sarees (₹1,00,000); 40 sold; 60 (₹60,000) moved to Branch 2: the investment moves with them", async () => {
  const { fundingByBranch } = await import("../src/lib/branch-investment.ts");
  const R = (r) => BigInt(r) * 100n;
  const got = fundingByBranch([
    { kind: "IN", date: "2026-12-01", seq: 0, branch: 1, funding: { cost: R(100000), group: 0n, investor: R(100000), owner: 0n, owed: 0n } },
    { kind: "MOVE", date: "2026-12-10", seq: 5, from: 1, to: 2, cost: R(60000) },
  ]);
  assert.deepEqual(got.get(1), { cost: R(40000), group: 0n, investor: R(40000), owner: 0n, owed: 0n });
  assert.deepEqual(got.get(2), { cost: R(60000), group: 0n, investor: R(60000), owner: 0n, owed: 0n });
});

test("moves keep each payer's share, chain on (1 → 2 → 3), and never take more than the sender holds", async () => {
  const { fundingByBranch } = await import("../src/lib/branch-investment.ts");
  const got = fundingByBranch([
    // Same day: the move out (seq 1) is handled after the stock coming in, whatever order they are listed in.
    { kind: "MOVE", date: "2026-12-05", seq: 1, from: 1, to: 2, cost: 5000n },
    { kind: "IN", date: "2026-12-05", seq: 0, branch: 1, funding: { cost: 10000n, group: 6000n, investor: 3000n, owner: 0n, owed: 1000n } },
    { kind: "MOVE", date: "2026-12-06", seq: 2, from: 2, to: 3, cost: 2500n },
    { kind: "BACK", date: "2026-12-07", seq: 3, branch: 3, cost: 500n },
    { kind: "MOVE", date: "2026-12-08", seq: 4, from: 1, to: 2, cost: 999999n }, // more than Branch 1 holds: only what it holds moves
  ]);
  assert.deepEqual(got.get(1), { cost: 0n, group: 0n, investor: 0n, owner: 0n, owed: 0n });
  assert.deepEqual(got.get(2), { cost: 7500n, group: 4500n, investor: 2250n, owner: 0n, owed: 750n });
  assert.deepEqual(got.get(3), { cost: 2000n, group: 1200n, investor: 600n, owner: 0n, owed: 200n });
  const total = [...got.values()].reduce((s, f) => s + f.cost, 0n);
  assert.equal(total, 9500n, "nothing made or lost by moving: 10,000 in, 500 sent back to the warehouse");
});
