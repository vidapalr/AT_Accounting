/**
 * Group charges on a partner branch (owner, 8 Dec 2026). Pure: no database.
 *
 * The group buys the stock and runs the brand for a partner branch, so before the branch's profit is shared:
 *  - a markup on the cost of the stock the branch sold (e.g. 3–5%) goes to the group, lowering the branch's gross profit;
 *  - a share of the branch's sales (e.g. 2%) goes to the group, lowering its operating and net profit.
 * The books keep stock at its true cost (the company's own stock value and profit do not change); the charges
 * apply only where the branch's profit is shared, and every partner statement shows them.
 * Sales here are the branch's bills less returns and discounts (what customers really paid for).
 */

export type GroupCharges = { markupBp: number; feeBp: number };
export const NO_CHARGES: GroupCharges = { markupBp: 0, feeBp: 0 };

export type BranchFigures = { sales: bigint; discounts: bigint; costOfGoods: bigint; gross: bigint; operating: bigint; net: bigint };

const part = (x: bigint, bp: number) => {
  if (bp <= 0 || x <= 0n) return 0n;
  const n = x * BigInt(Math.round(bp));
  return (n + 5000n) / 10000n;
};

/** The two charges for a branch's figures (never negative: no charge on a negative cost or sales). */
export function chargesOn(f: BranchFigures, c: GroupCharges): { markup: bigint; fee: bigint } {
  return { markup: part(f.costOfGoods, c.markupBp), fee: part(f.sales - f.discounts, c.feeBp) };
}

/** The branch's profit at each level after the group's charges. */
export function afterCharges(f: BranchFigures, c: GroupCharges): { gross: bigint; operating: bigint; net: bigint; markup: bigint; fee: bigint } {
  const { markup, fee } = chargesOn(f, c);
  return { gross: f.gross - markup, operating: f.operating - markup - fee, net: f.net - markup - fee, markup, fee };
}

/** Read "4", "3.5" (percent) from saved terms into basis points, 0 to 20%; anything else is no charge. */
export function chargeBp(v: unknown): number {
  const s = String(v ?? "").trim();
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(s)) return 0;
  const bp = Math.round(Number(s) * 100);
  return bp <= 2000 ? bp : 0;
}
