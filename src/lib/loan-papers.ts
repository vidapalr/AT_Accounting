/**
 * Papers for the bank (tracker 1.46, owner 9 Dec 2026): the usual list of papers a bank asks for a loan or an
 * overdraft, and the state of each: ready, missing, expiring or expired. Pure. The list is a starting set that
 * every company can add to ("a paper the bank asked for") or mark "not needed"; nothing about one company is
 * fixed here.
 */

export type PaperDef = {
  key: string;
  group: "Identity and registration" | "Licences and premises" | "Returns and statements" | "For the loan";
  name: string;
  hint: string;
  /** How many copies are usually asked for (3 years of returns ...). */
  need: number;
  /** True when the paper has an end date (licence, rent agreement): the line asks for it. */
  expires: boolean;
  /** Made by this app: open this page instead of uploading. */
  madeHere?: { label: string; href: string };
};

export const PAPERS: PaperDef[] = [
  { key: "KYC_PAN", group: "Identity and registration", name: "PAN card (business and owner)", hint: "Both, if the business has its own PAN", need: 1, expires: false },
  { key: "KYC_AADHAAR", group: "Identity and registration", name: "Owner's Aadhaar and photo", hint: "Masked copy is fine for most banks", need: 1, expires: false },
  { key: "ADDRESS_PROOF", group: "Identity and registration", name: "Address proof of the business", hint: "Electricity bill or rent agreement", need: 1, expires: false },
  { key: "GST_CERT", group: "Identity and registration", name: "GST registration certificate", hint: "", need: 1, expires: false },
  { key: "UDYAM", group: "Identity and registration", name: "Udyam (MSME) certificate", hint: "", need: 1, expires: false },
  { key: "PARTNER_DEED", group: "Identity and registration", name: "Partnership deed or company papers", hint: "Only if not a proprietorship", need: 1, expires: false },
  { key: "SHOP_LICENCE", group: "Licences and premises", name: "Shop and establishment licence", hint: "One per shop", need: 1, expires: true },
  { key: "TRADE_LICENCE", group: "Licences and premises", name: "Trade licence (municipality)", hint: "One per shop", need: 1, expires: true },
  { key: "OTHER_LICENCE", group: "Licences and premises", name: "Other licences (drug, food, fire)", hint: "Only where the business needs them", need: 1, expires: true },
  { key: "RENT_AGREEMENT", group: "Licences and premises", name: "Rent agreements of shops and warehouse", hint: "One per place", need: 1, expires: true },
  { key: "ITR", group: "Returns and statements", name: "Income tax returns with computation", hint: "Last 3 years", need: 3, expires: false },
  { key: "BALANCE_SHEETS", group: "Returns and statements", name: "Balance sheet and profit statement (CA signed)", hint: "Last 3 years", need: 3, expires: false },
  { key: "BANK_STATEMENTS", group: "Returns and statements", name: "Bank statements of all accounts", hint: "Last 12 months", need: 1, expires: false },
  { key: "GST_RETURNS", group: "Returns and statements", name: "GST returns (GSTR-3B)", hint: "Last 12 months", need: 1, expires: false },
  { key: "NET_WORTH", group: "For the loan", name: "Net worth statement of the owner (CA)", hint: "Usually not older than a year", need: 1, expires: true },
  { key: "PROPERTY", group: "For the loan", name: "Property papers (if offered as security)", hint: "Sale deed, tax receipt, encumbrance", need: 1, expires: false },
  { key: "QUOTATIONS", group: "For the loan", name: "Quotations for what the loan will buy", hint: "Fit-out, machines, stock", need: 1, expires: false },
  { key: "DPR", group: "For the loan", name: "Project report (DPR)", hint: "", need: 1, expires: false, madeHere: { label: "Bank project report", href: "/accounting/bank-report" } },
  { key: "STOCK_STATEMENT", group: "For the loan", name: "Stock statement at cost", hint: "", need: 1, expires: false, madeHere: { label: "Stock value list", href: "/accounting/stock-value" } },
  { key: "MONTHLY_PACK", group: "For the loan", name: "Monthly statement for the bank", hint: "After the loan starts", need: 1, expires: false, madeHere: { label: "Monthly bank pack", href: "/accounting/bank-pack" } },
];

export type PaperLine = {
  id: number;
  paperKey: string;
  customName: string | null;
  documentId: number | null;
  documentName: string | null;
  periodLabel: string | null;
  expiresOn: string | null;
  notNeeded: boolean;
  note: string | null;
};

export type PaperState = "READY" | "MISSING" | "PART" | "EXPIRING" | "EXPIRED" | "NOT_NEEDED" | "MADE_HERE";

export type PaperRow = {
  key: string;
  group: string;
  name: string;
  hint: string;
  need: number;
  expires: boolean;
  madeHere?: { label: string; href: string };
  lines: (PaperLine & { daysLeft: number | null })[];
  have: number;
  state: PaperState;
};

/** Whole days from `today` to `day` (negative when past). */
export function daysBetween(today: string, day: string): number {
  return Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);
}

/**
 * The checklist: each standard paper (in order) and each paper the company added, with its lines and state.
 * - Not needed wins. Made by the app: ready by itself (open it there).
 * - A line counts only with a document. An expired line does not count; one expiring within `soonDays` counts but
 *   marks the paper "expiring".
 * - Fewer counting lines than needed: PART (some) or MISSING (none).
 */
export function checklist(lines: PaperLine[], today: string, soonDays = 30): PaperRow[] {
  const defs: PaperDef[] = [...PAPERS];
  for (const l of lines) {
    if (l.paperKey === "CUSTOM" && l.customName && !defs.some((d) => d.key === `CUSTOM:${l.customName}`)) {
      defs.push({ key: `CUSTOM:${l.customName}`, group: "For the loan", name: l.customName, hint: "Asked for by the bank", need: 1, expires: l.expiresOn !== null });
    }
  }
  return defs.map((d) => {
    const mine = lines
      .filter((l) => (l.paperKey === "CUSTOM" ? `CUSTOM:${l.customName}` : l.paperKey) === d.key)
      .map((l) => ({ ...l, daysLeft: l.expiresOn ? daysBetween(today, l.expiresOn) : null }));
    const counting = mine.filter((l) => !l.notNeeded && l.documentId !== null && (l.daysLeft === null || l.daysLeft >= 0));
    const expiredAll = mine.some((l) => l.documentId !== null && l.daysLeft !== null && l.daysLeft < 0);
    let state: PaperState;
    if (mine.some((l) => l.notNeeded)) state = "NOT_NEEDED";
    else if (d.madeHere && counting.length === 0) state = "MADE_HERE";
    else if (counting.length >= d.need) state = counting.some((l) => l.daysLeft !== null && l.daysLeft <= soonDays) ? "EXPIRING" : "READY";
    else if (counting.length > 0) state = "PART";
    else state = expiredAll ? "EXPIRED" : "MISSING";
    return { ...d, lines: mine.filter((l) => !l.notNeeded), have: counting.length, state };
  });
}

export type ChecklistSummary = { total: number; ready: number; missing: number; expiring: number; expired: number };

export function summary(rows: PaperRow[]): ChecklistSummary {
  const needed = rows.filter((r) => r.state !== "NOT_NEEDED");
  return {
    total: needed.length,
    ready: needed.filter((r) => r.state === "READY" || r.state === "MADE_HERE" || r.state === "EXPIRING").length,
    missing: needed.filter((r) => r.state === "MISSING" || r.state === "PART").length,
    expiring: needed.filter((r) => r.state === "EXPIRING").length,
    expired: needed.filter((r) => r.state === "EXPIRED").length,
  };
}

/** The paper key from the form: a standard one, or CUSTOM with a name. Null when not valid. */
export function paperKeyOf(raw: string, customName: string): { key: string; customName: string | null } | null {
  if (raw === "CUSTOM") {
    const n = customName.trim().slice(0, 150);
    return n.length >= 3 ? { key: "CUSTOM", customName: n } : null;
  }
  return PAPERS.some((p) => p.key === raw) ? { key: raw, customName: null } : null;
}
