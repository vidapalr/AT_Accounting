/**
 * Project report for the bank (DPR) and CMA forms, worked out from the books and the owner's assumptions.
 * Pure: no database. Money is paise (bigint); rates are basis points (1% = 100) so nothing drifts.
 *
 * Year 0 is the actual position from the books; years 1..N are projections and are always shown as such.
 */

export type Actuals = {
  /** Months of trading the figures below cover (0 when the books have no sales yet). */
  months: number;
  from: string;
  to: string;
  /** Profit figures for those months (not scaled). */
  netSales: bigint;
  costOfGoods: bigint;
  /** Running costs without depreciation and interest. */
  runningExpenses: bigint;
  depreciation: bigint;
  interest: bigint;
  /** Position on `to`. */
  cashBank: bigint;
  receivables: bigint;
  inventory: bigint;
  otherCurrentAssets: bigint;
  fixedAssetsNet: bigint;
  otherAssets: bigint;
  payables: bigint;
  otherCurrentLiabilities: bigint;
  loans: bigint;
};

export type CostKind = "FIXED" | "WORKING";
export type CostLine = { label: string; amount: bigint; kind: CostKind };

/**
 * New branches opened over the projection years (owner, 9 Dec 2026: 10–15 branches in 3 years). A branch opened in
 * a year is counted for half that year (openings spread through the year), then a full year growing at the sales
 * growth rate. Branch partners may pay a share of the set-up and first stock (counted as their money brought in).
 */
export type Expansion = {
  /** New branches opened in projection year 1, 2, 3 ... */
  perYear: number[];
  setupCost: bigint;
  firstStock: bigint;
  /** Sales of one branch in its first full year. */
  yearSales: bigint;
  /** Rent, salaries, power of one branch, per month. */
  monthlyCosts: bigint;
  /** Share of set-up and first stock paid by the branch partner (basis points). */
  partnerShareBp: number;
};

/** Own manufacturing (owner, 9 Dec 2026: nighties and tops within 5 years). startYear 0 = no factory in the plan. */
export type Factory = {
  startYear: number;
  capex: bigint;
  /** Sales to outside buyers in the first full year. */
  yearSales: bigint;
  marginBp: number;
  monthlyCosts: bigint;
};

export const NO_EXPANSION: Expansion = { perYear: [], setupCost: 0n, firstStock: 0n, yearSales: 0n, monthlyCosts: 0n, partnerShareBp: 0 };
export const NO_FACTORY: Factory = { startYear: 0, capex: 0n, yearSales: 0n, marginBp: 2500, monthlyCosts: 0n };

export type PlanYear = {
  newBranches: number;
  branchesAtEnd: number;
  branchSales: bigint;
  branchCosts: bigint;
  setup: bigint;
  partnerMoney: bigint;
  factorySales: bigint;
  factoryCosts: bigint;
  factoryCapex: bigint;
};

/**
 * The plan year by year (1..n), pure. Openings in a year earn half a year; later years a full year grown by
 * `growthBp`. The factory starts in `startYear` (half a year), then grows the same way.
 */
export function planByYear(e: Expansion, f: Factory, n: number, growthBp: number): PlanYear[] {
  const out: PlanYear[] = [];
  let open = 0;
  for (let y = 1; y <= n; y++) {
    const fresh = Math.max(0, Math.min(100, Math.round(e.perYear[y - 1] ?? 0)));
    let sales = 0n;
    let costs = 0n;
    for (let k = 1; k <= y; k++) {
      const cohort = Math.max(0, Math.min(100, Math.round(e.perYear[k - 1] ?? 0)));
      if (!cohort) continue;
      const c = BigInt(cohort);
      if (k === y) {
        sales += (e.yearSales * c) / 2n;
        costs += e.monthlyCosts * 6n * c;
      } else {
        sales += grow(e.yearSales, growthBp, y - k - 1) * c;
        costs += e.monthlyCosts * 12n * c;
      }
    }
    open += fresh;
    const setup = e.setupCost * BigInt(fresh);
    const partnerMoney = bp((e.setupCost + e.firstStock) * BigInt(fresh), e.partnerShareBp);
    const fy = f.startYear > 0 && y >= f.startYear ? y - f.startYear : -1;
    out.push({
      newBranches: fresh, branchesAtEnd: open, branchSales: sales, branchCosts: costs, setup, partnerMoney,
      factorySales: fy < 0 ? 0n : fy === 0 ? f.yearSales / 2n : grow(f.yearSales, growthBp, fy - 1),
      factoryCosts: fy < 0 ? 0n : f.monthlyCosts * (fy === 0 ? 6n : 12n),
      factoryCapex: fy === 0 ? f.capex : 0n,
    });
  }
  return out;
}

export type Inputs = {
  purpose: string;
  /** TERM: repaid in monthly instalments. OD: an overdraft limit renewed every year, interest on the amount used. */
  loanKind?: "TERM" | "OD";
  /** OD only: average share of the limit in use (basis points; 10000 = fully used, the safe assumption). */
  odUseBp?: number;
  loanAmount: bigint;
  /** Yearly interest, basis points (11.5% = 1150). */
  rateBp: number;
  tenureMonths: number;
  /** Months at the start when only interest is paid. */
  moratoriumMonths: number;
  costLines: CostLine[];
  /** Owner's own money put into the project. */
  ownMoney: bigint;
  /** Extra yearly sales the project brings in its first year (new branch, new stock). */
  projectSales: bigint;
  /** Used only when the books have no sales yet. */
  firstYearSales: bigint | null;
  /** Used only when the books have no running costs yet. */
  monthlyRunningCosts: bigint | null;
  salesGrowthBp: number;
  expenseGrowthBp: number;
  /** null = what the books show. */
  grossMarginBp: number | null;
  depreciationBp: number;
  taxBp: number;
  years: number;
  stockDays: number | null;
  debtorDays: number | null;
  creditorDays: number | null;
  /** First day of projection year 1 (YYYY-MM-DD). */
  startsOn: string;
  expansion: Expansion;
  factory: Factory;
};

export type YearFigures = {
  label: string;
  projected: boolean;
  sales: bigint;
  costOfGoods: bigint;
  gross: bigint;
  expenses: bigint;
  ebitda: bigint;
  depreciation: bigint;
  interest: bigint;
  pbt: bigint;
  tax: bigint;
  pat: bigint;
  principal: bigint;
  // position at the end of the year
  fixedAssets: bigint;
  inventory: bigint;
  receivables: bigint;
  otherCurrentAssets: bigint;
  otherAssets: bigint;
  cash: bigint;
  totalAssets: bigint;
  netWorth: bigint;
  termLoan: bigint;
  otherLoans: bigint;
  payables: bigint;
  otherCurrentLiabilities: bigint;
  totalLiabilities: bigint;
  // cash flow for the year (projections only)
  flow: { profit: bigint; depreciation: bigint; workingCapital: bigint; capex: bigint; loanIn: bigint; ownIn: bigint; repaid: bigint; net: bigint } | null;
  // ratios (null = cannot be worked out: shown as "—")
  dscr: number | null;
  currentRatio: number | null;
  debtEquity: number | null;
  tolTnw: number | null;
  netMarginPct: number | null;
  breakEvenSales: bigint | null;
  // CMA form V (working capital gap, second method of lending)
  currentAssets: bigint;
  wcGap: bigint;
  ownMargin: bigint;
  mpbf: bigint;
};

export type RepaymentYear = { label: string; opening: bigint; interest: bigint; principal: bigint; closing: bigint };

export type Report = {
  emi: bigint;
  projectCost: bigint;
  fixedCost: bigint;
  workingCost: bigint;
  years: YearFigures[];
  plan: PlanYear[];
  repayment: RepaymentYear[];
  averageDscr: number | null;
  minimumDscr: number | null;
  baseNote: string;
  warnings: string[];
};

export const DEFAULT_INPUTS = {
  rateBp: 1100,
  tenureMonths: 60,
  moratoriumMonths: 6,
  salesGrowthBp: 1000,
  expenseGrowthBp: 700,
  depreciationBp: 1500,
  taxBp: 2500,
  years: 5,
} as const;

const DEFAULT_MARGIN_BP = 3000;

/** How many project-cost lines the form offers. */
export const COST_ROWS = 6;

/** x × bp / 10000, rounded to the nearest paisa. */
export function bp(x: bigint, rate: number): bigint {
  const r = BigInt(Math.round(rate));
  const n = x * r;
  const half = n >= 0n ? 5000n : -5000n;
  return (n + half) / 10000n;
}

function scale(x: bigint, num: number, den: number): bigint {
  if (den <= 0) return 0n;
  const n = x * BigInt(num);
  const d = BigInt(den);
  const half = (n >= 0n ? d : -d) / 2n;
  return (n + half) / d;
}

function ratio(a: bigint, b: bigint): number | null {
  if (b <= 0n) return null;
  return Math.round((Number(a) / Number(b)) * 100) / 100;
}

/** Monthly instalment that clears `principal` in `months` at `rateBp` a year (to the paisa). */
export function emiFor(principal: bigint, rateBp: number, months: number): bigint {
  if (principal <= 0n || months <= 0) return 0n;
  const r = rateBp / 10000 / 12;
  if (r === 0) return scale(principal, 1, months);
  const p = Number(principal);
  return BigInt(Math.round((p * r * (1 + r) ** months) / ((1 + r) ** months - 1)));
}

/** Month-by-month loan, totalled per year: interest only in the holiday months, then equal instalments. */
export function repaymentSchedule(loan: bigint, rateBp: number, tenureMonths: number, moratoriumMonths: number, years: number, labels: string[]): { emi: bigint; rows: RepaymentYear[] } {
  const holiday = Math.max(0, Math.min(moratoriumMonths, tenureMonths));
  const paying = Math.max(0, tenureMonths - holiday);
  const emi = emiFor(loan, rateBp, paying);
  const rows: RepaymentYear[] = [];
  let balance = loan;
  let month = 0;
  for (let y = 0; y < years; y++) {
    const opening = balance;
    let interest = 0n;
    let principal = 0n;
    for (let m = 0; m < 12; m++, month++) {
      if (balance <= 0n) break;
      const due = bp(balance, rateBp / 12);
      interest += due;
      if (month < holiday) continue;
      // last instalment (or a loan with no instalment months) clears what is left
      let part = emi - due;
      if (month === tenureMonths - 1 || part > balance || paying === 0) part = balance;
      if (part < 0n) part = 0n;
      principal += part;
      balance -= part;
    }
    rows.push({ label: labels[y] ?? `Year ${y + 1}`, opening, interest, principal, closing: balance });
  }
  return { emi, rows };
}

function grow(x: bigint, rate: number, times: number): bigint {
  let v = x;
  for (let i = 0; i < times; i++) v += bp(v, rate);
  return v;
}

function days(part: bigint, yearly: bigint): number | null {
  if (yearly <= 0n || part < 0n) return null;
  return Math.round((Number(part) / Number(yearly)) * 365);
}

/** "2027-28" style label for the year starting on `startsOn` plus `offset` years. */
export function yearLabel(startsOn: string, offset: number): string {
  const y = Number(startsOn.slice(0, 4)) + offset;
  return `${y}-${String((y + 1) % 100).padStart(2, "0")}`;
}

export function buildReport(a: Actuals, i: Inputs): Report {
  const warnings: string[] = [];
  const n = Math.max(1, Math.min(10, Math.round(i.years)));

  // Year 0: the actual year, scaled to twelve months when the books cover less.
  const months = Math.max(0, Math.min(12, a.months));
  const hasHistory = months > 0 && a.netSales > 0n;
  const baseSales = hasHistory ? scale(a.netSales, 12, months) : (i.firstYearSales ?? 0n);
  const baseCogs = hasHistory ? scale(a.costOfGoods, 12, months) : 0n;
  const baseExpenses = months > 0 && a.runningExpenses > 0n ? scale(a.runningExpenses, 12, months) : (i.monthlyRunningCosts ?? 0n) * 12n;
  const actualMarginBp = baseSales > 0n && hasHistory ? Number(((baseSales - baseCogs) * 10000n) / baseSales) : null;
  const marginBp = i.grossMarginBp ?? actualMarginBp ?? DEFAULT_MARGIN_BP;
  if (i.grossMarginBp === null && actualMarginBp === null) warnings.push(`No sales in the books yet: a ${DEFAULT_MARGIN_BP / 100}% gross margin is assumed. Type your own margin to change it.`);
  if (!hasHistory && !i.firstYearSales) warnings.push("No sales in the books yet and no first-year sales typed: the projections start from zero sales.");
  const baseNote = hasHistory
    ? months < 12
      ? `Actual figures cover ${months} month${months === 1 ? "" : "s"} (${a.from} to ${a.to}), scaled to a full year.`
      : `Actual figures cover the 12 months ${a.from} to ${a.to}.`
    : "The books have no sales yet: projections use the first-year figures you typed.";
  if (hasHistory && months < 12) warnings.push(`Only ${months} month${months === 1 ? "" : "s"} of trading in the books: the actual year is scaled up and may not show seasons.`);

  const stockDays = i.stockDays ?? (hasHistory ? days(a.inventory, baseCogs) : null) ?? 60;
  const debtorDays = i.debtorDays ?? (hasHistory ? days(a.receivables, baseSales) : null) ?? 0;
  const creditorDays = i.creditorDays ?? (hasHistory ? days(a.payables, baseCogs) : null) ?? 30;

  const fixedCost = i.costLines.filter((c) => c.kind === "FIXED").reduce((s, c) => s + c.amount, 0n);
  const workingCost = i.costLines.filter((c) => c.kind === "WORKING").reduce((s, c) => s + c.amount, 0n);
  const projectCost = fixedCost + workingCost;
  if (projectCost > 0n && i.loanAmount + i.ownMoney !== projectCost) {
    warnings.push(`Loan plus your own money (${rupees(i.loanAmount + i.ownMoney)}) is not equal to the project cost (${rupees(projectCost)}).`);
  }
  if (i.loanKind !== "OD" && i.loanAmount > 0n && i.tenureMonths <= i.moratoriumMonths) warnings.push("The interest-only months are as long as the loan: nothing would be repaid. Shorten the holiday or lengthen the loan.");

  const labels = Array.from({ length: n }, (_, k) => yearLabel(i.startsOn, k));
  const { emi, rows: repayment } = i.loanKind === "OD"
    ? odSchedule(i.loanAmount, i.rateBp, i.odUseBp ?? 10000, labels)
    : repaymentSchedule(i.loanAmount, i.rateBp, i.tenureMonths, i.moratoriumMonths, n, labels);

  // Year 0 position from the books; net worth is what is left, so it always balances.
  const totalAssets0 = a.cashBank + a.receivables + a.inventory + a.otherCurrentAssets + a.fixedAssetsNet + a.otherAssets;
  const outside0 = a.payables + a.otherCurrentLiabilities + a.loans;
  const year0: YearFigures = withRatios({
    label: hasHistory ? (months < 12 ? `Actual (${months} months, as a year)` : "Actual") : "Actual (no sales yet)",
    projected: false,
    sales: baseSales,
    costOfGoods: baseCogs,
    gross: baseSales - baseCogs,
    expenses: baseExpenses,
    ebitda: baseSales - baseCogs - baseExpenses,
    depreciation: months > 0 ? scale(a.depreciation, 12, months) : 0n,
    interest: months > 0 ? scale(a.interest, 12, months) : 0n,
    pbt: 0n, tax: 0n, pat: 0n, principal: 0n,
    fixedAssets: a.fixedAssetsNet,
    inventory: a.inventory,
    receivables: a.receivables,
    otherCurrentAssets: a.otherCurrentAssets,
    otherAssets: a.otherAssets,
    cash: a.cashBank,
    totalAssets: totalAssets0,
    netWorth: totalAssets0 - outside0,
    termLoan: 0n,
    otherLoans: a.loans,
    payables: a.payables,
    otherCurrentLiabilities: a.otherCurrentLiabilities,
    totalLiabilities: totalAssets0,
    flow: null,
  }, marginBp);
  year0.pbt = year0.ebitda - year0.depreciation - year0.interest;
  year0.pat = year0.pbt;
  year0.netMarginPct = year0.sales > 0n ? Math.round((Number(year0.pat) / Number(year0.sales)) * 1000) / 10 : null;

  const plan = planByYear(i.expansion ?? NO_EXPANSION, i.factory ?? NO_FACTORY, n, i.salesGrowthBp);
  const out: YearFigures[] = [year0];
  let prev = year0;
  for (let y = 1; y <= n; y++) {
    const p = plan[y - 1];
    const shopSales = grow(baseSales, i.salesGrowthBp, y) + grow(i.projectSales, i.salesGrowthBp, y - 1) + p.branchSales;
    const sales = shopSales + p.factorySales;
    const gross = bp(shopSales, marginBp) + bp(p.factorySales, (i.factory ?? NO_FACTORY).marginBp);
    const cogs = sales - gross;
    const expenses = grow(baseExpenses, i.expenseGrowthBp, y) + p.branchCosts + p.factoryCosts;
    const capex = (y === 1 ? fixedCost : 0n) + p.setup + p.factoryCapex;
    const depreciation = bp(prev.fixedAssets + capex, i.depreciationBp);
    const r = repayment[y - 1];
    const interest = r.interest;
    const pbt = gross - expenses - depreciation - interest;
    const tax = pbt > 0n ? bp(pbt, i.taxBp) : 0n;
    const pat = pbt - tax;

    const inventory = scale(cogs, stockDays, 365);
    const receivables = scale(sales, debtorDays, 365);
    const payables = scale(cogs, creditorDays, 365);
    const loanIn = y === 1 ? i.loanAmount : 0n;
    const ownIn = (y === 1 ? i.ownMoney : 0n) + p.partnerMoney;
    const workingCapital = (inventory - prev.inventory) + (receivables - prev.receivables) - (payables - prev.payables);
    const net = pat + depreciation - workingCapital - capex + loanIn + ownIn - r.principal;

    const fixedAssets = prev.fixedAssets + capex - depreciation;
    const cash = prev.cash + net;
    const netWorth = prev.netWorth + pat + ownIn;
    const termLoan = r.closing;
    const totalAssets = fixedAssets + inventory + receivables + prev.otherCurrentAssets + prev.otherAssets + cash;
    const totalLiabilities = netWorth + termLoan + prev.otherLoans + payables + prev.otherCurrentLiabilities;

    const row = withRatios({
      label: labels[y - 1],
      projected: true,
      sales, costOfGoods: cogs, gross, expenses,
      ebitda: gross - expenses, depreciation, interest, pbt, tax, pat, principal: r.principal,
      fixedAssets, inventory, receivables, otherCurrentAssets: prev.otherCurrentAssets, otherAssets: prev.otherAssets, cash, totalAssets,
      netWorth, termLoan, otherLoans: prev.otherLoans, payables, otherCurrentLiabilities: prev.otherCurrentLiabilities, totalLiabilities,
      flow: { profit: pat, depreciation, workingCapital: -workingCapital, capex: -capex, loanIn, ownIn, repaid: -r.principal, net },
    }, marginBp);
    if (cash < 0n) warnings.push(`Money would run short in ${row.label} (cash ${rupees(cash)}): more working capital or a smaller instalment is needed.`);
    if (netWorth <= 0n) warnings.push(`The business would owe more than it owns in ${row.label}.`);
    out.push(row);
    prev = row;
  }

  const dscrs = out.slice(1).map((y) => y.dscr).filter((d): d is number => d !== null);
  const averageDscr = dscrs.length ? Math.round((dscrs.reduce((s, d) => s + d, 0) / dscrs.length) * 100) / 100 : null;
  const minimumDscr = dscrs.length ? Math.min(...dscrs) : null;
  if (averageDscr !== null && averageDscr < 1.25) warnings.push(`Average DSCR is ${averageDscr.toFixed(2)}; banks usually want at least 1.25 (profit should cover instalments 1.25 times).`);

  return { emi, projectCost, fixedCost, workingCost, years: out, plan, repayment, averageDscr, minimumDscr, baseNote, warnings };
}

type Base = Omit<YearFigures, "dscr" | "currentRatio" | "debtEquity" | "tolTnw" | "netMarginPct" | "breakEvenSales" | "currentAssets" | "wcGap" | "ownMargin" | "mpbf">;

function withRatios(y: Base, marginBp: number): YearFigures {
  const currentAssets = y.cash + y.inventory + y.receivables + y.otherCurrentAssets;
  const currentLiabilities = y.payables + y.otherCurrentLiabilities;
  const debt = y.termLoan + y.otherLoans;
  const wcGap = currentAssets - currentLiabilities;
  const ownMargin = bp(currentAssets, 2500);
  const fixedCosts = y.expenses + y.depreciation + y.interest;
  return {
    ...y,
    dscr: y.projected ? ratio(y.pat + y.depreciation + y.interest, y.interest + y.principal) : null,
    currentRatio: ratio(currentAssets, currentLiabilities),
    debtEquity: ratio(debt, y.netWorth),
    tolTnw: ratio(debt + currentLiabilities, y.netWorth),
    netMarginPct: y.sales > 0n ? Math.round((Number(y.pat) / Number(y.sales)) * 1000) / 10 : null,
    breakEvenSales: marginBp > 0 ? scale(fixedCosts, 10000, marginBp) : null,
    currentAssets,
    wcGap,
    ownMargin,
    mpbf: wcGap - ownMargin > 0n ? wcGap - ownMargin : 0n,
  };
}

function rupees(p: bigint): string {
  const neg = p < 0n;
  const r = ((neg ? -p : p) + 50n) / 100n;
  return `${neg ? "-" : ""}₹${r.toLocaleString("en-IN")}`;
}

/** Inputs saved as JSON (bigints as strings) and read back; anything missing or wrong falls back to a default. */
export function inputsToJson(i: Inputs): string {
  return JSON.stringify(i, (_k, v) => (typeof v === "bigint" ? `${v}n` : v));
}

export function inputsFromJson(text: string | null | undefined, startsOn: string): Inputs {
  let raw: Record<string, unknown> = {};
  try { raw = text ? (JSON.parse(text) as Record<string, unknown>) : {}; } catch { raw = {}; }
  const money = (v: unknown): bigint | null => (typeof v === "string" && /^-?\d+n$/.test(v) ? BigInt(v.slice(0, -1)) : null);
  const num = (v: unknown, d: number): number => (typeof v === "number" && Number.isFinite(v) ? v : d);
  const maybe = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const lines = Array.isArray(raw.costLines) ? raw.costLines : [];
  return {
    purpose: typeof raw.purpose === "string" ? raw.purpose : "",
    loanAmount: money(raw.loanAmount) ?? 0n,
    loanKind: raw.loanKind === "OD" ? "OD" : "TERM",
    odUseBp: Math.max(0, Math.min(10000, num(raw.odUseBp, 10000))),
    rateBp: num(raw.rateBp, DEFAULT_INPUTS.rateBp),
    tenureMonths: num(raw.tenureMonths, DEFAULT_INPUTS.tenureMonths),
    moratoriumMonths: num(raw.moratoriumMonths, DEFAULT_INPUTS.moratoriumMonths),
    costLines: lines
      .map((l) => l as Record<string, unknown>)
      .map((l) => ({ label: String(l.label ?? ""), amount: money(l.amount) ?? 0n, kind: (l.kind === "WORKING" ? "WORKING" : "FIXED") as CostKind }))
      .filter((l) => l.label && l.amount > 0n),
    ownMoney: money(raw.ownMoney) ?? 0n,
    projectSales: money(raw.projectSales) ?? 0n,
    firstYearSales: money(raw.firstYearSales),
    monthlyRunningCosts: money(raw.monthlyRunningCosts),
    salesGrowthBp: num(raw.salesGrowthBp, DEFAULT_INPUTS.salesGrowthBp),
    expenseGrowthBp: num(raw.expenseGrowthBp, DEFAULT_INPUTS.expenseGrowthBp),
    grossMarginBp: maybe(raw.grossMarginBp),
    depreciationBp: num(raw.depreciationBp, DEFAULT_INPUTS.depreciationBp),
    taxBp: num(raw.taxBp, DEFAULT_INPUTS.taxBp),
    years: num(raw.years, DEFAULT_INPUTS.years),
    stockDays: maybe(raw.stockDays),
    debtorDays: maybe(raw.debtorDays),
    creditorDays: maybe(raw.creditorDays),
    startsOn: typeof raw.startsOn === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.startsOn) ? raw.startsOn : startsOn,
    expansion: readExpansion(raw.expansion, money, num),
    factory: readFactory(raw.factory, money, num),
  };
}

/** First 1 April after `today`: projection year 1 starts there. */
export function nextFinancialYearStart(today: string): string {
  const y = Number(today.slice(0, 4));
  return today.slice(5) < "04-01" ? `${y}-04-01` : `${y + 1}-04-01`;
}

function readExpansion(v: unknown, money: (v: unknown) => bigint | null, num: (v: unknown, d: number) => number): Expansion {
  if (!v || typeof v !== "object") return { ...NO_EXPANSION, perYear: [] };
  const o = v as Record<string, unknown>;
  return {
    perYear: Array.isArray(o.perYear) ? o.perYear.slice(0, 10).map((x) => Math.max(0, Math.min(100, Math.round(Number(x) || 0)))) : [],
    setupCost: money(o.setupCost) ?? 0n, firstStock: money(o.firstStock) ?? 0n, yearSales: money(o.yearSales) ?? 0n,
    monthlyCosts: money(o.monthlyCosts) ?? 0n, partnerShareBp: Math.max(0, Math.min(10000, num(o.partnerShareBp, 0))),
  };
}

function readFactory(v: unknown, money: (v: unknown) => bigint | null, num: (v: unknown, d: number) => number): Factory {
  if (!v || typeof v !== "object") return { ...NO_FACTORY };
  const o = v as Record<string, unknown>;
  return {
    startYear: Math.max(0, Math.min(10, Math.round(num(o.startYear, 0)))), capex: money(o.capex) ?? 0n, yearSales: money(o.yearSales) ?? 0n,
    marginBp: Math.max(0, Math.min(9500, num(o.marginBp, NO_FACTORY.marginBp))), monthlyCosts: money(o.monthlyCosts) ?? 0n,
  };
}

/**
 * An overdraft: the limit stays (renewed every year), nothing is repaid in instalments, and interest is paid each
 * year on the average amount used. Shown in the same table as a term loan so the report reads the same.
 */
export function odSchedule(limit: bigint, rateBp: number, useBp: number, labels: string[]): { emi: bigint; rows: RepaymentYear[] } {
  const used = bp(limit, useBp);
  return { emi: 0n, rows: labels.map((label) => ({ label, opening: limit, interest: bp(used, rateBp), principal: 0n, closing: limit })) };
}
