/**
 * The facts only the owner knows, typed once beside the chapters (owner, 10 Dec 2026), and the checks that flag a
 * figure the moment it disagrees with the books or with another figure. Pure: used by the page, the browser
 * (instant flags) and the save action (the same checks again, so nothing wrong is saved).
 *
 * Errors must be fixed before saving (a price range upside down, a year in the future). Warnings show both numbers
 * (yours and the books') and need a tick "I have checked this figure"; changing the figure takes the tick off.
 */

export type FactKind = "year" | "money" | "number" | "text";

export type FactDef = { key: string; label: string; kind: FactKind; chapter: string; hint?: string; optional?: boolean };

/** In chapter order. The label is also how the gap reads in a chapter: [label]. */
export const FACTS: FactDef[] = [
  { key: "started_year", label: "year the business started", kind: "year", chapter: "business" },
  { key: "promoter_background", label: "promoter's background", kind: "text", chapter: "business", hint: "Education, years in retail, other businesses" },
  { key: "price_low", label: "lowest price", kind: "money", chapter: "products", hint: "Cheapest item usually sold (₹)" },
  { key: "price_high", label: "highest price", kind: "money", chapter: "products", hint: "Costliest item usually sold (₹)" },
  { key: "usual_bill", label: "usual bill value", kind: "money", chapter: "products", hint: "A typical customer bill (₹)" },
  { key: "customer_profile", label: "who the customers are", kind: "text", chapter: "products", hint: "e.g. ladies 25–50, middle income, families" },
  { key: "customer_area", label: "where customers come from", kind: "text", chapter: "products", hint: "Town and nearby villages" },
  { key: "population", label: "population served", kind: "number", chapter: "market", hint: "Town plus nearby villages, approximate" },
  { key: "peak_months", label: "busiest months", kind: "text", chapter: "market", hint: "Festivals and wedding season" },
  { key: "competitors", label: "main competitors", kind: "text", chapter: "market", hint: "Two or three in each town" },
  { key: "why_choose", label: "why customers choose you", kind: "text", chapter: "market", hint: "Price, range, trust, service, location" },
  { key: "market_notes", label: "other market facts", kind: "text", chapter: "market", optional: true, hint: "New housing, colleges, offices nearby" },
  { key: "offer_seasons", label: "offer seasons", kind: "text", chapter: "marketing", hint: "When you run offers" },
  { key: "display_refresh", label: "how often the display changes", kind: "text", chapter: "marketing", hint: "e.g. every week" },
  { key: "other_marketing", label: "other marketing plans", kind: "text", chapter: "marketing", optional: true, hint: "Social media, tie-ups, home delivery" },
  { key: "town_choice", label: "how new towns are chosen", kind: "text", chapter: "expansion", hint: "Population, competition, a known local partner" },
  { key: "machines", label: "number of stitching machines", kind: "number", chapter: "factory" },
  { key: "workers", label: "number of factory workers", kind: "number", chapter: "factory" },
  { key: "unit_place", label: "place and size of the unit", kind: "text", chapter: "factory" },
  { key: "key_experience", label: "experience of key people", kind: "text", chapter: "team" },
  { key: "strengths", label: "main strengths", kind: "text", chapter: "risks", hint: "Years in trade, loyal customers, buying power" },
  { key: "other_risk", label: "other risk and how it is handled", kind: "text", chapter: "risks", optional: true },
  { key: "itr_by", label: "who files the income tax returns", kind: "text", chapter: "compliance", hint: "e.g. regularly, by our CA" },
  { key: "existing_loans", label: "existing loans and repayment record", kind: "text", chapter: "compliance", hint: "Write 'None' if there are none" },
];

export type FactValues = Record<string, string>;

/** What the books say, to compare the owner's figures with. Null = not known (no sales yet). */
export type BookRefs = {
  thisYear: number;
  booksStartYear: number | null;
  averageBillPaise: bigint | null;
  billCount: number;
};

export type Flag = { key: string; level: "error" | "warn"; text: string };

const rupees = (p: bigint) => `₹${(Number(p) / 100).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;

/** A money figure typed in rupees ("1,200" or "1200.50") to paise; null when empty or not a number. */
export function moneyOf(v: string | undefined): bigint | null {
  const s = String(v ?? "").replace(/[,\s₹]/g, "");
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(s)) return null;
  return BigInt(Math.round(Number(s) * 100));
}

const whole = (v: string | undefined): number | null => {
  const s = String(v ?? "").replace(/[,\s]/g, "");
  return /^\d{1,12}$/.test(s) ? Number(s) : null;
};

/** Keep only known facts, trimmed and short. */
export function cleanFacts(raw: unknown): FactValues {
  const out: FactValues = {};
  if (!raw || typeof raw !== "object") return out;
  for (const f of FACTS) {
    const v = (raw as Record<string, unknown>)[f.key];
    if (typeof v === "string" && v.trim()) out[f.key] = v.trim().slice(0, f.kind === "text" ? 600 : 20);
  }
  return out;
}

/** Every flag for the facts as typed. Empty fields are not flagged (they stay as gaps). */
export function checkFacts(v: FactValues, refs: BookRefs): Flag[] {
  const flags: Flag[] = [];
  const has = (k: string) => (v[k] ?? "").trim() !== "";
  for (const f of FACTS) {
    if (!has(f.key)) continue;
    if (f.kind === "money" && moneyOf(v[f.key]) === null) flags.push({ key: f.key, level: "error", text: `${cap(f.label)}: type a number of rupees, e.g. 1200.` });
    if ((f.kind === "number" || f.kind === "year") && whole(v[f.key]) === null) flags.push({ key: f.key, level: "error", text: `${cap(f.label)}: type a whole number.` });
  }
  const year = whole(v.started_year);
  if (year !== null) {
    if (year < 1900 || year > refs.thisYear) flags.push({ key: "started_year", level: "error", text: `The year must be between 1900 and ${refs.thisYear}.` });
    else if (refs.booksStartYear !== null && year > refs.booksStartYear) flags.push({ key: "started_year", level: "error", text: `The books already have entries from ${refs.booksStartYear}, before ${year}. Check the year.` });
  }
  const low = moneyOf(v.price_low);
  const high = moneyOf(v.price_high);
  const bill = moneyOf(v.usual_bill);
  if (low !== null && high !== null && low > high) flags.push({ key: "price_high", level: "error", text: `The highest price (${rupees(high)}) is below the lowest (${rupees(low)}).` });
  if (low !== null && low === 0n) flags.push({ key: "price_low", level: "error", text: "The lowest price cannot be ₹0." });
  if (bill !== null && refs.averageBillPaise !== null && refs.averageBillPaise > 0n && refs.billCount >= 20) {
    const a = refs.averageBillPaise;
    if (bill * 10n > a * 13n || bill * 10n < a * 7n) {
      flags.push({ key: "usual_bill", level: "warn", text: `Your usual bill ${rupees(bill)} differs by more than 30% from the books' average bill ${rupees(a)} (${refs.billCount.toLocaleString("en-IN")} bills). Check it, or explain it in the chapter.` });
    }
  }
  const pop = whole(v.population);
  if (pop !== null && pop < 1000) flags.push({ key: "population", level: "warn", text: `A population of ${pop.toLocaleString("en-IN")} is very small for a town. Check the number.` });
  const machines = whole(v.machines);
  const workers = whole(v.workers);
  if (machines !== null && workers !== null && machines > 0 && workers < machines / 2) {
    flags.push({ key: "workers", level: "warn", text: `${workers} workers for ${machines} machines: most machines would stand idle. Check both numbers.` });
  }
  return flags;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The plan's own figures against the books (section 4 and 5 inputs and assumptions). All warnings. */
export type PlanRefs = {
  actualMarginPct: number | null;
  actualSalesPerBranchYear: bigint | null;
  actualCostsPerBranchMonth: bigint | null;
};
export type PlanFigures = {
  marginPct: number;
  salesGrowthPct: number;
  branchYearSales: bigint;
  branchMonthlyCosts: bigint;
  newBranches: number;
  partnerSharePct: number;
  factoryMarginPct: number;
  factoryStarts: boolean;
  dscr: number | null;
  loan: bigint;
  projectCost: bigint;
};

export function checkPlan(p: PlanFigures, r: PlanRefs): Flag[] {
  const flags: Flag[] = [];
  if (r.actualMarginPct !== null && Math.abs(p.marginPct - r.actualMarginPct) > 5) {
    flags.push({ key: "plan_margin", level: "warn", text: `The gross margin used (${p.marginPct}%) differs from the books' ${r.actualMarginPct}% by more than 5 points.` });
  }
  if (p.salesGrowthPct > 25) flags.push({ key: "plan_growth", level: "warn", text: `Sales growing ${p.salesGrowthPct}% every year is high; banks question anything above about 15–20%.` });
  if (p.newBranches > 0 && r.actualSalesPerBranchYear !== null && r.actualSalesPerBranchYear > 0n && p.branchYearSales > 0n) {
    const a = r.actualSalesPerBranchYear;
    if (p.branchYearSales * 2n > a * 3n) flags.push({ key: "plan_branch_sales", level: "warn", text: `A new branch selling ${rupees(p.branchYearSales)} in its first year is more than 1.5 times what your branches sell now (${rupees(a)} a year each).` });
    if (p.branchYearSales * 2n < a) flags.push({ key: "plan_branch_sales", level: "warn", text: `A new branch selling ${rupees(p.branchYearSales)} in its first year is less than half what your branches sell now (${rupees(a)} a year each). Check it.` });
  }
  if (p.newBranches > 0 && r.actualCostsPerBranchMonth !== null && r.actualCostsPerBranchMonth > 0n && p.branchMonthlyCosts > 0n) {
    const a = r.actualCostsPerBranchMonth;
    if (p.branchMonthlyCosts * 10n < a * 6n) flags.push({ key: "plan_branch_costs", level: "warn", text: `Running costs of ${rupees(p.branchMonthlyCosts)} a month per new branch are well below what branches cost now (${rupees(a)} a month each).` });
  }
  if (p.newBranches > 0 && p.branchMonthlyCosts === 0n) flags.push({ key: "plan_branch_costs", level: "warn", text: "New branches have no running costs in the plan: add rent, salaries and power." });
  if (p.newBranches > 0 && p.branchYearSales === 0n) flags.push({ key: "plan_branch_sales", level: "warn", text: "New branches have no sales in the plan: add the first-year sales of one branch." });
  if (p.partnerSharePct > 50) flags.push({ key: "plan_partner", level: "warn", text: `Partners paying ${p.partnerSharePct}% of set-up and first stock is more than half. Check it.` });
  if (p.factoryStarts && p.factoryMarginPct > 45) flags.push({ key: "plan_factory_margin", level: "warn", text: `A factory margin of ${p.factoryMarginPct}% is high for garments; banks usually see 20–35%.` });
  if (p.dscr !== null && p.dscr < 1.25) flags.push({ key: "plan_dscr", level: "warn", text: `Average repayment cover (DSCR) is ${p.dscr.toFixed(2)}, below the 1.25 most banks ask for.` });
  if (p.loan > 0n && p.projectCost > 0n && p.loan > p.projectCost) flags.push({ key: "plan_loan", level: "warn", text: `The loan (${rupees(p.loan)}) is more than the cost of the project (${rupees(p.projectCost)}).` });
  return flags;
}

/**
 * Which warnings still need the tick. A tick is kept with the exact wording of the warning it answered, which holds
 * both numbers, so changing either number brings the warning back.
 */
export function unconfirmed(flags: Flag[], confirmed: Record<string, string>): Flag[] {
  return flags.filter((f) => f.level === "warn" && confirmed[f.key] !== f.text);
}
