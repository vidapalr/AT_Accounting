/**
 * Author: Ravi Shanker Vidapalapati
 * Created (20 Dec 2026, tracker 1.74 part 2, owner 20 Dec 18:07): how much each person, and the group, has in one
 * branch. Pure, no database. It only shows figures; it changes no agreement.
 * Change (20 Dec 2026, owner 18:53 "the numbers are mixed, not correct"): rebuilt on who actually paid.
 * Before: the investor's money paid straight from their own bank was added in but what it paid for was never taken
 * off, and stock sent to the branch was taken off in full even when the supplier was not yet paid, so the "own money
 * position" was wrong (Srujana: ₹7,60,050). Now:
 *  - the group side compares only money in the group's own bank and cash: what came in for the branch there (sales,
 *    investor and your money paid in, less what the group paid to investors) against what the group paid for the
 *    branch there (its bills, expenses and deposits) plus the group-paid part of the stock sent from the warehouse;
 *  - stock sent from the warehouse is traced to its supplier bills (oldest pieces first) and split by who paid those
 *    bills: the group, the investor, you, or still owed to the supplier (owed is nobody's investment);
 *  - investor money paid back above what was put in for the branch is never shown as a negative share: it is flagged.
 * Rules decided by the owner: group money counts only beyond the branch's own and investor money (20 Dec 18:07);
 * stock is bought into the warehouse and sent to branches (no direct buying yet).
 */
import type { PlaceNode } from "./capital-by-place.ts";
import type { Held } from "./held-by-place.ts";

/** Stock sent to the branch at cost, split by who paid its supplier bills. */
export type StockFunding = { cost: bigint; group: bigint; investor: bigint; owner: bigint; owed: bigint };
export const NO_STOCK: StockFunding = { cost: 0n, group: 0n, investor: 0n, owner: 0n, owed: 0n };

export type BranchInvestment = {
  investorIn: bigint; investorBack: bigint; investorStillIn: bigint;
  /** True when more was paid back for this branch than was put in for it: check where the money in was booked. */
  investorOverPaid: boolean;
  ownerIn: bigint; ownerBack: bigint; ownerStillIn: bigint;
  /** In the group's own bank and cash, for this branch. */
  salesIn: bigint; investorInViaGroup: bigint; ownerInViaGroup: bigint; paidToInvestorsByGroup: bigint;
  available: bigint;
  groupPaidBills: bigint; stock: StockFunding; groupPaid: bigint;
  groupBeyond: bigint; groupHolds: bigint;
  capitalDueToInvestor: bigint; leftAfterCapital: bigint;
  groupStillIn: bigint; total: bigint;
  investorShareBp: number | null; groupShareBp: number | null;
};

const max0 = (v: bigint) => (v > 0n ? v : 0n);
const min = (a: bigint, b: bigint) => (a < b ? a : b);

export function branchInvestment(node: PlaceNode, held: Held, stock: StockFunding): BranchInvestment {
  const t = node.totals;
  const investorStillIn = t.investorsIn - t.investorsBack;
  const ownerStillIn = t.ownerIn - t.ownerBack;
  const salesIn = held.tookIn + held.moved;
  const available = salesIn + held.investorIn + held.ownerIn - held.ownerOut - held.paidInvestors;
  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (25 Dec 2026, review D37-01): supplier bills paid by the group are counted once, through the stock they
   * bought (traced lot by lot to wherever it is now). Before: a bill for stock bought straight into the branch was
   * counted twice, as money the branch paid out and again as the group's part of its stock (₹10,000 showed ₹20,000).
   * A bill paid before its stock is received counts once the stock arrives.
   */
  const groupPaid = held.paidFor - held.paidBills + stock.group;
  const groupBeyond = max0(groupPaid - available);
  const groupHolds = max0(available - groupPaid);
  const capitalDueToInvestor = min(groupHolds, max0(investorStillIn));
  const groupStillIn = max0(ownerStillIn) + groupBeyond;
  const total = max0(investorStillIn) + groupStillIn;
  // Investor rounded down, the group gets the rest: the two always add up to 100.00%.
  const investorShareBp = total > 0n ? Number((max0(investorStillIn) * 10000n) / total) : null;
  return {
    investorIn: t.investorsIn, investorBack: t.investorsBack, investorStillIn, investorOverPaid: investorStillIn < 0n,
    ownerIn: t.ownerIn, ownerBack: t.ownerBack, ownerStillIn,
    salesIn, investorInViaGroup: held.investorIn, ownerInViaGroup: held.ownerIn - held.ownerOut, paidToInvestorsByGroup: held.paidInvestors,
    available, groupPaidBills: held.paidFor - held.paidBills, stock, groupPaid, groupBeyond, groupHolds,
    capitalDueToInvestor, leftAfterCapital: groupHolds - capitalDueToInvestor,
    groupStillIn, total, investorShareBp, groupShareBp: investorShareBp === null ? null : 10000 - investorShareBp,
  };
}

/**
 * Splits `cost` of stock from one bill by who paid that bill: paid amounts by group, investor and you, against the
 * bill's total (after returns). Unpaid is the rest. Rounded down per payer; the rest goes to "owed", so the parts add
 * up to the cost exactly. A bill paid more than its total is split by what was paid.
 */
export function splitByPayer(cost: bigint, bill: { total: bigint; group: bigint; investor: bigint; owner: bigint }): StockFunding {
  const paid = bill.group + bill.investor + bill.owner;
  const base = bill.total > paid ? bill.total : paid;
  if (base <= 0n) return { cost, group: 0n, investor: 0n, owner: 0n, owed: cost };
  const group = (cost * bill.group) / base;
  const investor = (cost * bill.investor) / base;
  const owner = (cost * bill.owner) / base;
  return { cost, group, investor, owner, owed: cost - group - investor - owner };
}

export function addFunding(a: StockFunding, b: StockFunding): StockFunding {
  return { cost: a.cost + b.cost, group: a.group + b.group, investor: a.investor + b.investor, owner: a.owner + b.owner, owed: a.owed + b.owed };
}

/** "82.50%" from basis points; "—" when there is nothing to share. */
export const shareText = (bp: number | null) => (bp === null ? "—" : `${Math.floor(bp / 100)}.${String(bp % 100).padStart(2, "0")}%`);
