/**
 * Author: Ravi Shanker Vidapalapati
 * Created (20 Dec 2026, tracker 1.74 part 2, owner 20 Dec 18:07): how much each person, and the group, has in one
 * branch. Pure, no database: built from "Money in each place" (owner and investor money by place,
 * capital-by-place.ts), "Money held by the group" (held-by-place.ts) and the stock sent to and from the branch at
 * cost. It only shows figures; it changes no agreement.
 *
 * Rules decided by the owner:
 *  - the group's payments count as the group's investment in a branch only BEYOND the branch's own money and the
 *    investor's money (20 Dec 18:07);
 *  - stock is bought into the warehouse and then sent to the branches (no direct buying yet), so stock sent to a
 *    branch counts as the branch using that much money, at its cost; stock sent back counts the other way.
 *
 * The branch's own money position = its trading money in the group's accounts (sales and other money in, less what
 * was paid for it) + investor money still in + owner money still in (by any route: through the group's bank or paid
 * straight from their own account) - profit paid to investors - stock received at cost + stock sent back at cost.
 * (When every investor and owner payment goes through the group's accounts this equals "Money held by the group"
 * less the stock.) Above zero: the group is holding
 * the branch's money; investor capital is due back first, then profit. Below zero: the group has put that much of its
 * own money in, beyond the branch's money; that is the group's extra investment.
 */
import type { PlaceNode } from "./capital-by-place.ts";
import type { Held } from "./held-by-place.ts";

export type StockFlow = { inCost: bigint; outCost: bigint };

export type BranchInvestment = {
  investorIn: bigint; investorBack: bigint; investorStillIn: bigint;
  ownerIn: bigint; ownerBack: bigint; ownerStillIn: bigint;
  held: bigint; trading: bigint; profitPaid: bigint; stockIn: bigint; stockOut: bigint;
  /** The branch's own money position (see the header). */
  position: bigint;
  /** Group money put in beyond the branch's own and investor money (position below zero). */
  groupBeyond: bigint;
  /** Branch money the group is actually holding in its accounts: the position above zero, but never more than the
   *  money really in the group's accounts for the branch (investor money paid straight to a supplier is not there). */
  groupHolds: bigint;
  /** Of what the group holds: investor capital due back first, then what is left. */
  capitalDueToInvestor: bigint;
  leftAfterCapital: bigint;
  /** Money still in: investor, and the group (owner money still in + the extra beyond the branch's money). */
  groupStillIn: bigint;
  total: bigint;
  /** Shares from money still in, in hundredths of a percent; null when nothing is in (shown as "—", never divided by 0). */
  investorShareBp: number | null;
  groupShareBp: number | null;
};

const max0 = (v: bigint) => (v > 0n ? v : 0n);
const min = (a: bigint, b: bigint) => (a < b ? a : b);

export function branchInvestment(node: PlaceNode, held: Held, stock: StockFlow): BranchInvestment {
  const t = node.totals;
  const investorStillIn = t.investorsIn - t.investorsBack;
  const ownerStillIn = t.ownerIn - t.ownerBack;
  const trading = held.tookIn - held.paidFor + held.moved;
  const position = trading + investorStillIn + ownerStillIn - t.profitPaid - stock.inCost + stock.outCost;
  const groupBeyond = max0(-position);
  const groupHolds = max0(min(position, held.held));
  const capitalDueToInvestor = min(groupHolds, max0(investorStillIn));
  const groupStillIn = max0(ownerStillIn) + groupBeyond;
  const total = max0(investorStillIn) + groupStillIn;
  // Basis points rounded down for the investor; the group gets the rest, so the two always add up to 100.00%.
  const investorShareBp = total > 0n ? Number((max0(investorStillIn) * 10000n) / total) : null;
  return {
    investorIn: t.investorsIn, investorBack: t.investorsBack, investorStillIn,
    ownerIn: t.ownerIn, ownerBack: t.ownerBack, ownerStillIn,
    held: held.held, trading, profitPaid: t.profitPaid, stockIn: stock.inCost, stockOut: stock.outCost,
    position, groupBeyond, groupHolds, capitalDueToInvestor, leftAfterCapital: groupHolds - capitalDueToInvestor,
    groupStillIn, total, investorShareBp, groupShareBp: investorShareBp === null ? null : 10000 - investorShareBp,
  };
}

/** "82.50%" from basis points; "—" when there is nothing to share. */
export const shareText = (bp: number | null) => (bp === null ? "—" : `${Math.floor(bp / 100)}.${String(bp % 100).padStart(2, "0")}%`);
