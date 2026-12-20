// Author: Ravi Shanker Vidapalapati
// Created (20 Dec 2026, tracker 1.74 part 2): the owner's Branch 2 example through branchInvestment (pure).
import test from "node:test";
import assert from "node:assert/strict";
import { branchInvestment, shareText } from "../src/lib/branch-investment.ts";
import { NO_HELD } from "../src/lib/held-by-place.ts";

const R = (r) => BigInt(r) * 100n; // rupees to paise
const node = (t) => ({ key: "B2", label: "Branch 2", level: 2, divisionId: 1, branchId: 2, stillIn: 0n, people: [], own: [],
  totals: { ownerIn: 0n, ownerBack: 0n, investorsIn: 0n, investorsBack: 0n, profitPaid: 0n, ...t } });
// Money held by the group, made of its parts: trading in/out, investor and owner money through the group's bank.
const held = (x = {}) => { const h = { ...NO_HELD, ...x }; return { ...h, held: h.tookIn + h.investorIn + h.ownerIn - h.paidFor - h.paidInvestors - h.ownerOut + h.moved }; };

test("investor ₹99,000 into the group bank, group ₹1,000; 20 sarees (₹20,000) sent from the warehouse: paid from Branch 2's own money, shares stay 99/1", () => {
  const b = branchInvestment(node({ investorsIn: R(99000), ownerIn: R(1000) }), held({ investorIn: R(99000), ownerIn: R(1000) }), { inCost: R(20000), outCost: 0n });
  assert.equal(b.position, R(80000));
  assert.equal(b.groupBeyond, 0n);
  assert.equal(b.groupHolds, R(80000));
  assert.equal(b.capitalDueToInvestor, R(80000), "capital back first, up to what the group holds");
  assert.equal(b.groupStillIn, R(1000));
  assert.equal(shareText(b.investorShareBp), "99.00%"); assert.equal(shareText(b.groupShareBp), "1.00%");
});

test("the investor paid the supplier straight from their own bank: still the investor's money, so no group investment", () => {
  const b = branchInvestment(node({ investorsIn: R(99000), ownerIn: R(1000) }), held({ ownerIn: R(1000) }), { inCost: R(20000), outCost: 0n });
  assert.equal(b.position, R(80000)); assert.equal(b.groupBeyond, 0n);
  assert.equal(b.groupHolds, R(1000), "only the ₹1,000 is really in the group's accounts");
  assert.equal(shareText(b.investorShareBp), "99.00%");
});

test("Branch 2's money ran out and the group paid ₹20,000 of stock from its own money: that is the group's investment (82.50% / 17.50%)", () => {
  // Investor ₹99,000 and group ₹1,000 were already spent on Branch 2's bills (₹1,00,000); then ₹20,000 of stock arrives.
  const b = branchInvestment(node({ investorsIn: R(99000), ownerIn: R(1000) }), held({ investorIn: R(99000), ownerIn: R(1000), paidFor: R(100000) }), { inCost: R(20000), outCost: 0n });
  assert.equal(b.position, -R(20000));
  assert.equal(b.groupBeyond, R(20000));
  assert.equal(b.groupStillIn, R(21000));
  assert.equal(b.total, R(120000));
  assert.equal(shareText(b.investorShareBp), "82.50%"); assert.equal(shareText(b.groupShareBp), "17.50%");
});

test("stock sent back takes it off; capital paid back lowers the investor's money still in; nothing in -> '—', never divided by zero", () => {
  const b = branchInvestment(node({ investorsIn: R(99000), investorsBack: R(9000), profitPaid: R(1000) }), held({ investorIn: R(99000), paidInvestors: R(10000), paidFor: R(95000) }), { inCost: R(20000), outCost: R(5000) });
  assert.equal(b.position, -R(21000), "₹99,000 − ₹95,000 bills + ₹90,000 still in − ... = trading −₹95,000 + ₹90,000 − ₹1,000 profit − ₹20,000 + ₹5,000");
  assert.equal(b.investorStillIn, R(90000)); assert.equal(b.groupStillIn, R(21000));
  const none = branchInvestment(node({}), NO_HELD, { inCost: 0n, outCost: 0n });
  assert.equal(none.investorShareBp, null); assert.equal(shareText(none.groupShareBp), "—");
  assert.equal(none.capitalDueToInvestor, 0n);
});

test("shares always add up to 100.00%", () => {
  const b = branchInvestment(node({ investorsIn: R(1) }), held({ paidFor: R(3) }), { inCost: 0n, outCost: 0n });
  assert.equal((b.investorShareBp ?? 0) + (b.groupShareBp ?? 0), 10000);
});
