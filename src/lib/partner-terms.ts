/**
 * Partner branch terms on a profit-linked agreement for one branch (owner, 8 Dec 2026). Pure: no database.
 * Saved in the agreement version's terms (so every amendment keeps them) and printed in the agreement.
 *
 *  - stock_markup_pct: group's markup on the cost of stock the branch sells (0–20%, e.g. 3–5).
 *  - sales_fee_pct: group's share of the branch's sales, taken before operating profit (0–20%, e.g. 2).
 *  - first_stock_share_pct: the partner's share of the branch's first stock (0–100%, e.g. 25).
 *  - partner_pays_setup: the partner pays the shop set-up (makeover, advance/deposit).
 *  - group_pays_running_costs: the group pays the monthly running costs.
 *  - money_stays: the partner's money stays in the business until he leaves; he may take some out and put it back.
 * Losses are shared in the same ratio as profit (owner, 8 Dec 2026).
 */

export type PartnerTerms = {
  stock_markup_pct: string;
  sales_fee_pct: string;
  first_stock_share_pct: string;
  partner_pays_setup: boolean;
  group_pays_running_costs: boolean;
  money_stays: boolean;
};

export const SAME_RATIO_LOSS = "Profit and loss are shared in the same ratio as the profit share.";

const pct = (raw: string, max: number): string | null => {
  const s = raw.trim();
  if (s === "") return "0";
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(s)) return null;
  const n = Number(s);
  return n >= 0 && n <= max ? String(n) : null;
};

/** Read the partner branch boxes. Null = nothing ticked or typed (not a partner branch); "invalid" = a bad number. */
export function readPartnerTerms(get: (name: string) => string): PartnerTerms | null | "invalid" {
  if (get("partner_branch") !== "1") return null;
  const markup = pct(get("stock_markup_pct"), 20);
  const fee = pct(get("sales_fee_pct"), 20);
  const share = pct(get("first_stock_share_pct"), 100);
  if (markup === null || fee === null || share === null) return "invalid";
  return {
    stock_markup_pct: markup, sales_fee_pct: fee, first_stock_share_pct: share,
    partner_pays_setup: get("partner_pays_setup") === "1",
    group_pays_running_costs: get("group_pays_running_costs") === "1",
    money_stays: get("money_stays") === "1",
  };
}

/** The terms from saved agreement terms, or null when the agreement has none. */
export function partnerTermsOf(terms: Record<string, unknown>): PartnerTerms | null {
  if (!terms || terms.partner_branch !== true) return null;
  const s = (v: unknown) => (v === null || v === undefined ? "0" : String(v));
  return {
    stock_markup_pct: s(terms.stock_markup_pct), sales_fee_pct: s(terms.sales_fee_pct), first_stock_share_pct: s(terms.first_stock_share_pct),
    partner_pays_setup: terms.partner_pays_setup === true, group_pays_running_costs: terms.group_pays_running_costs === true, money_stays: terms.money_stays !== false,
  };
}

/** The clauses for the agreement document, in plain words, numbered by the caller. Only the terms chosen. */
export function partnerClauses(t: PartnerTerms, ctx: { company: string; partner: string; branch: string; sharePct: string; basis: string }): string[] {
  const out: string[] = [];
  if (t.partner_pays_setup) out.push(`${ctx.partner} pays for the setting up of the ${ctx.branch} branch: the shop makeover and the advance or deposit for the premises. These are recorded as ${ctx.partner}'s money brought into the branch.`);
  if (Number(t.first_stock_share_pct) > 0) out.push(`${ctx.partner} pays ${t.first_stock_share_pct}% of the price of the branch's first stock; ${ctx.company} pays the rest. The amount paid is recorded as ${ctx.partner}'s money brought into the branch.`);
  out.push(`${ctx.company} buys the stock for the branch, manages the brand and marketing${t.group_pays_running_costs ? ", and pays the branch's monthly running costs (rent, salaries, power and other operating expenses)" : ""}.`);
  if (Number(t.stock_markup_pct) > 0) out.push(`For buying and supplying stock, ${ctx.company} adds ${t.stock_markup_pct}% to the purchase cost of every item the branch sells. This amount belongs to ${ctx.company} and is deducted before the branch's profit is worked out.`);
  if (Number(t.sales_fee_pct) > 0) out.push(`For its operating support, ${ctx.company} receives ${t.sales_fee_pct}% of the branch's sales (bills less returns and discounts). This amount belongs to ${ctx.company} and is deducted before the branch's operating profit is worked out.`);
  out.push(`The branch's ${ctx.basis.toLowerCase()}, after the amounts above, is shared: ${ctx.sharePct} to ${ctx.partner} and the rest to ${ctx.company}. ${SAME_RATIO_LOSS} A loss is carried forward and set off against later profit.`);
  if (t.money_stays) out.push(`${ctx.partner}'s money stays in the business until ${ctx.partner} leaves the partnership of the branch. If there is a need, ${ctx.partner} may take part of it out and put it back later; every such movement is recorded and shown on ${ctx.partner}'s statement.`);
  out.push(`The figures are taken from ${ctx.company}'s books, which ${ctx.partner} may see for the branch on the investor statement at any time.`);
  return out;
}
