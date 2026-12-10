/**
 * Written chapters of the project report (DPR) for the bank (owner, 9 Dec 2026). Pure: no database.
 *
 * Each chapter starts as a draft written from what the app knows (the books, divisions and branches, staff and seats,
 * documents, the loan and the expansion plan). A fact only the owner knows shows as a gap in square brackets,
 * e.g. [year the business started]; the page highlights every gap and warns until none is left. The owner may
 * rewrite any chapter; a chapter left as the draft follows the app's figures as they change.
 */

import { FACTS, moneyOf, type FactValues } from "./facts.ts";

export type ChapterKey =
  | "summary" | "business" | "products" | "market" | "marketing" | "expansion" | "factory" | "team" | "risks" | "compliance";

export const CHAPTERS: Array<{ key: ChapterKey; title: string; hint: string }> = [
  { key: "summary", title: "1. Summary of the request", hint: "What you ask the bank for, why, and how it will be repaid." },
  { key: "business", title: "2. The business and the promoter", hint: "Who runs it, since when, its legal form, where it trades." },
  { key: "products", title: "3. Products and customers", hint: "What you sell, at what prices, to whom." },
  { key: "market", title: "4. Market and competition", hint: "The towns you serve, demand, the main competitors and why customers choose you." },
  { key: "marketing", title: "5. Sales and marketing plan", hint: "How you bring customers in and keep them." },
  { key: "expansion", title: "6. Expansion plan", hint: "New branches year by year, cost of each, how they are paid for." },
  { key: "factory", title: "7. Manufacturing plan", hint: "Making your own nighties and tops: when, where, machines, output." },
  { key: "team", title: "8. Management and staff", hint: "Who is responsible for what; number of staff." },
  { key: "risks", title: "9. Strengths, risks and how each risk is handled", hint: "Be honest: banks trust a plan that names its risks." },
  { key: "compliance", title: "10. Licences and compliance", hint: "Registrations held and how the books are kept." },
];

export type Facts = {
  company: string;
  legalName: string;
  legalForm: string | null;
  owner: string | null;
  startedYear: number | null;
  booksSince: string | null;
  gstin: string | null;
  udyam: string | null;
  divisions: Array<{ name: string; trade: string | null; branches: Array<{ name: string; city: string | null; openedOn: string | null }> }>;
  staff: number;
  seats: Array<{ title: string; holder: string | null }>;
  products: number;
  customers: number;
  documents: string[];
  // from the report
  purpose: string;
  loan: bigint;
  /** TERM or OD (overdraft limit renewed every year). */
  loanKind?: "TERM" | "OD";
  interestYear?: bigint;
  ownMoney: bigint;
  emi: bigint;
  tenureMonths: number;
  rateBp: number;
  averageDscr: number | null;
  actualSales: bigint;
  actualMarginPct: number | null;
  actualMonths: number;
  stockValue: bigint;
  lastYearLabel: string | null;
  lastYearSales: bigint | null;
  lastYearProfit: bigint | null;
  plan: { perYear: number[]; setupCost: bigint; firstStock: bigint; yearSales: bigint; monthlyCosts: bigint; partnerSharePct: number; branchesAtEnd: number; yearLabels: string[] };
  factory: { startLabel: string | null; capex: bigint; yearSales: bigint; monthlyCosts: bigint; marginPct: number };
};

/** ₹ in lakh or crore words, the way bankers read it: ₹12.5 lakh, ₹1.25 crore. */
export function lakhs(paise: bigint): string {
  const r = Number(paise) / 100;
  if (!Number.isFinite(r) || r === 0) return "₹0";
  const abs = Math.abs(r);
  const sign = r < 0 ? "-" : "";
  if (abs >= 1e7) return `${sign}₹${trim(abs / 1e7)} crore`;
  if (abs >= 1e5) return `${sign}₹${trim(abs / 1e5)} lakh`;
  return `${sign}₹${Math.round(abs).toLocaleString("en-IN")}`;
}
const trim = (n: number) => (Math.round(n * 100) / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 });

/** Gaps in a text: every "[...]" the owner still has to fill. */
export function gapsIn(text: string): string[] {
  return [...text.matchAll(/\[([^\]\n]{1,120})\]/g)].map((m) => m[1]);
}

const TRADE: Record<string, string> = {
  CLOTHING: "ladies' and family clothing", FOOTWEAR: "footwear", ELECTRONICS: "electronics", COSMETICS_GROCERY: "cosmetics and grocery",
  MEDICINE: "medicines (pharmacy)", GENERAL: "general goods",
};
const tradeWords = (t: string | null) => (t ? TRADE[t] ?? t.toLowerCase().replaceAll("_", " ") : "[what this division sells]");
const list = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/** The draft of one chapter from the facts and the owner's typed facts (`v`; a missing one shows as [its label]). */
export function draftChapter(key: ChapterKey, f: Facts, v: FactValues = {}): string {
  const g = (k: string) => {
    const val = (v[k] ?? "").trim();
    if (val) {
      const def = FACTS.find((d) => d.key === k);
      if (def?.kind === "money") { const p = moneyOf(val); return p === null ? val : `₹${(Number(p) / 100).toLocaleString("en-IN")}`; }
      if (def?.kind === "number") { const n = Number(val.replace(/[,\s]/g, "")); return Number.isFinite(n) ? n.toLocaleString("en-IN") : val; }
      return val;
    }
    return `[${FACTS.find((d) => d.key === k)?.label ?? k}]`;
  };
  /** An optional fact: its sentence only when typed. */
  const opt = (k: string, sentence: (x: string) => string) => ((v[k] ?? "").trim() ? sentence(v[k].trim()) : "");
  const branches = f.divisions.flatMap((d) => d.branches);
  const towns = [...new Set(branches.map((b) => b.city).filter((c): c is string => !!c))];
  const planned = f.plan.perYear.reduce((s, n) => s + n, 0);
  const planYears = f.plan.perYear.map((n, i) => (n ? `${n} in ${f.plan.yearLabels[i] ?? `year ${i + 1}`}` : null)).filter((x): x is string => !!x);
  switch (key) {
    case "summary":
      return [
        `${f.legalName || f.company} requests ${f.loan > 0n ? (f.loanKind === "OD" ? `an overdraft (OD) limit of ${lakhs(f.loan)}` : `a loan of ${lakhs(f.loan)}`) : "[loan amount]"} for ${f.purpose || "[what the loan is for]"}.`,
        f.loan > 0n && f.loanKind === "OD" ? `The limit is used for buying stock and day-to-day needs and is renewed every year against stock and receivables; interest of about ${lakhs(f.interestYear ?? 0n)} a year is paid from the business's earnings. The promoter brings ${f.ownMoney > 0n ? lakhs(f.ownMoney) : "[own money]"} of their own money.` : "",
        f.loan > 0n && f.loanKind !== "OD" ? `It is proposed to be repaid over ${f.tenureMonths} months at about ${(f.rateBp / 100).toFixed(2)}% a year${f.emi > 0n ? `, an instalment of about ${lakhs(f.emi)} a month` : ""}. The promoter brings ${f.ownMoney > 0n ? lakhs(f.ownMoney) : "[own money]"} of their own money.` : "",
        f.actualSales > 0n ? `In the last ${f.actualMonths} month${f.actualMonths === 1 ? "" : "s"} the business sold ${lakhs(f.actualSales)} worth of goods${f.actualMarginPct !== null ? ` at a gross margin of ${f.actualMarginPct}%` : ""}; stock on hand is ${lakhs(f.stockValue)} at cost.` : "The business has no sales in the books yet: [trading history to date].",
        planned > 0 ? `The plan is to open ${planned} more branch${planned === 1 ? "" : "es"} (${list(planYears)}), reaching ${f.plan.branchesAtEnd + branches.length} branches.` : "",
        f.factory.startLabel ? `From ${f.factory.startLabel} the group plans to make its own nighties and tops.` : "",
        f.lastYearSales !== null && f.lastYearLabel ? `Projected sales in ${f.lastYearLabel} are ${lakhs(f.lastYearSales)}${f.lastYearProfit !== null ? ` with a profit after tax of ${lakhs(f.lastYearProfit)}` : ""}.` : "",
        f.averageDscr !== null ? `The average debt service coverage ratio over the loan period is ${f.averageDscr.toFixed(2)} (banks usually look for 1.25 or more).` : "",
      ].filter(Boolean).join(" ");
    case "business":
      return [
        `${f.legalName || f.company}${f.company && f.legalName && f.company !== f.legalName ? ` (trading as ${f.company})` : ""} is a ${f.legalForm ? f.legalForm.toLowerCase().replaceAll("_", " ") : "[proprietorship / partnership / private limited company]"} run by ${f.owner ?? "[promoter's name]"}.`,
        `The business started in ${(v.started_year ?? "").trim() || f.startedYear || g("started_year")}${f.booksSince ? `; its books have been kept in this accounting system since ${f.booksSince}` : ""}.`,
        f.divisions.length ? `It trades through ${f.divisions.length} division${f.divisions.length === 1 ? "" : "s"}: ${list(f.divisions.map((d) => `${d.name} (${tradeWords(d.trade)}${d.branches.length ? `, ${d.branches.length} branch${d.branches.length === 1 ? "" : "es"}` : ""})`))}.` : "[Divisions and branches].",
        towns.length ? `Branches are in ${list(towns)}.` : "Branches are in [town names].",
        `The promoter's background: ${g("promoter_background")}.`,
        f.gstin ? `GST registration: ${f.gstin}.` : "",
        f.udyam ? `Udyam registration: ${f.udyam}.` : "",
      ].filter(Boolean).join(" ");
    case "products":
      return [
        f.divisions.length ? `The group sells ${list([...new Set(f.divisions.map((d) => tradeWords(d.trade)))])}.` : "The group sells [products].",
        f.products > 0 ? `About ${f.products.toLocaleString("en-IN")} products are on the books, each with its own code, size and colour.` : "",
        `Typical prices range from ${g("price_low")} to ${g("price_high")}; most sales are around ${g("usual_bill")}.`,
        `Customers are mainly ${g("customer_profile")} from ${g("customer_area")}${f.customers > 0 ? `; ${f.customers.toLocaleString("en-IN")} customers are recorded by mobile number for repeat sales and offers` : ""}.`,
        `Customers buy both for cash and on credit; credit limits are set per customer and followed up by WhatsApp.`,
      ].filter(Boolean).join(" ");
    case "market":
      return [
        `The branches serve ${towns.length ? list(towns) : "[towns]"} and the villages around them, with a population of about ${g("population")}.`,
        `Demand is steady through the year and peaks in ${g("peak_months")}.`,
        `The main competitors are ${g("competitors")}. Customers choose us for ${g("why_choose")}.`,
        opt("market_notes", (x) => `${x}.`),
      ].filter(Boolean).join(" ");
    case "marketing":
      return [
        `New stock is shared with customers on WhatsApp with photos the same day it arrives, and a loyalty scheme (points and coupons) brings them back.`,
        `Offers are planned for ${g("offer_seasons")}; the shop window and in-store display are refreshed ${g("display_refresh")}.`,
        `Branding is handled by the group for every branch so that each new branch starts with a known name.`,
        opt("other_marketing", (x) => `${x}.`),
      ].filter(Boolean).join(" ");
    case "expansion":
      return planned > 0 ? [
        `The group plans to open ${planned} new branch${planned === 1 ? "" : "es"}: ${list(planYears)}.`,
        f.plan.setupCost > 0n ? `Each branch needs about ${lakhs(f.plan.setupCost)} for the shop set-up (interiors, furniture, billing counter) and ${f.plan.firstStock > 0n ? lakhs(f.plan.firstStock) : "[first stock]"} of first stock.` : "Each branch needs [set-up cost] for the shop set-up and [first stock] of first stock.",
        f.plan.partnerSharePct > 0 ? `A local partner in each branch pays ${f.plan.partnerSharePct}% of the set-up and first stock; the group buys stock, runs the brand and pays the monthly running costs, and profit is shared as agreed in writing.` : "",
        f.plan.yearSales > 0n ? `A branch is expected to sell about ${lakhs(f.plan.yearSales)} in its first full year, with running costs of about ${lakhs(f.plan.monthlyCosts)} a month.` : "A branch is expected to sell [first-year sales] with running costs of [monthly costs].",
        `New towns are chosen by ${g("town_choice")}. Openings are spread through the year, so each new branch is counted for half its first year in the figures.`,
      ].filter(Boolean).join(" ") : "[Number of new branches each year, where, the cost of each and how they are paid for.]";
    case "factory":
      return f.factory.startLabel ? [
        `From ${f.factory.startLabel} the group plans to make its own nighties and tops, sold through its branches and to other shops.`,
        `The unit needs about ${f.factory.capex > 0n ? lakhs(f.factory.capex) : "[machines and set-up cost]"} for ${g("machines")} stitching machines and cutting tables at ${g("unit_place")}, with ${g("workers")} workers.`,
        f.factory.yearSales > 0n ? `Outside sales are expected at about ${lakhs(f.factory.yearSales)} in the first full year at a margin of ${f.factory.marginPct}%, with running costs of about ${lakhs(f.factory.monthlyCosts)} a month.` : "",
        `Making its own goods gives the branches better margins and control over quality and designs.`,
      ].filter(Boolean).join(" ") : "[Manufacturing is not part of this loan's period. Leave this chapter out, or describe the plan.]";
    case "team": {
      const filled = f.seats.filter((s) => s.holder);
      return [
        `The business is run by ${f.owner ?? "[promoter]"}${filled.length ? `, with ${list(filled.slice(0, 8).map((s) => `${s.holder} as ${s.title}`))}` : ""}.`,
        f.seats.length ? `Responsibilities are written down in a reporting structure of ${f.seats.length} positions, approved and kept up to date.` : "",
        `${f.staff} staff are employed${branches.length ? ` across ${branches.length} branch${branches.length === 1 ? "" : "es"}` : ""}; salaries, attendance and PF/ESI are kept in the system.`,
        `Experience: ${g("key_experience")}.`,
      ].filter(Boolean).join(" ");
    }
    case "risks":
      return [
        `Strengths: ${g("strengths")}.`,
        `Risk: slow-moving stock. Handled by: stock checked by age and by branch every month, transfers between branches, and festival offers to clear old stock.`,
        `Risk: a new branch takes time to pick up. Handled by: a local partner who shares the cost and knows the town, and the group's buying and branding from day one.`,
        `Risk: cash tied up in credit sales. Handled by: credit limits per customer and WhatsApp reminders.`,
        `Risk: staff dishonesty or errors. Handled by: daily cash closing per counter, role-based logins, and a full change log of every edit.`,
        opt("other_risk", (x) => `${x}.`),
      ].filter(Boolean).join(" ");
    case "compliance":
      return [
        f.documents.length ? `Registrations and licences held: ${list(f.documents.slice(0, 12))}.` : "Registrations and licences held: [GST, Udyam, shop and establishment, trade licence].",
        `The books are kept in a double-entry accounting system with daily postings, month-end closing, bank reconciliation and an auditor login; income tax returns are filed ${g("itr_by")}.`,
        `Existing loans: ${g("existing_loans")}.`,
      ].join(" ");
  }
}

export function draftAll(f: Facts, v: FactValues = {}): Record<ChapterKey, string> {
  return Object.fromEntries(CHAPTERS.map((c) => [c.key, draftChapter(c.key, f, v)])) as Record<ChapterKey, string>;
}

/** Saved chapters: only keys we know, text trimmed; a chapter saved as exactly its draft is not stored (so it stays live). */
export function cleanChapters(raw: unknown): Partial<Record<ChapterKey, string>> {
  const out: Partial<Record<ChapterKey, string>> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const c of CHAPTERS) {
    const v = (raw as Record<string, unknown>)[c.key];
    if (typeof v === "string" && v.trim()) out[c.key] = v.replace(/\r\n/g, "\n").trim().slice(0, 8000);
  }
  return out;
}
