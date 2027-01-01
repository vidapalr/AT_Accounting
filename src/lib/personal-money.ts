/**
 * The owner's personal money: pure rules, money in paise (bigint). Easy to test.
 *
 * An account's balance = opening balance + every entry's effect on it. For a credit card the balance
 * is below zero while money is owed on it (spending on the card takes it further below zero;
 * paying the card bill is a transfer into it).
 */

export type EntryKind = "INCOME" | "EXPENSE" | "TRANSFER" | "LOAN_GIVEN" | "LOAN_TAKEN" | "LOAN_RECEIVED" | "LOAN_PAID" | "INVEST" | "REDEEM" | "ADJUST_IN" | "ADJUST_OUT";

/** Money that moved between your accounts and the business (recorded once, on the business side). */
export type BusinessLink = "PUT_INTO_BUSINESS" | "TAKEN_FROM_BUSINESS" | "BUSINESS_EXPENSE_PAID" | "SUPPLIER_BILL_PAID" | "SHOP_CASH_TAKEN_HOME";

export const ENTRY_WORDS: Record<EntryKind, string> = {
  INCOME: "Money in", EXPENSE: "Spent", TRANSFER: "Moved between my accounts",
  LOAN_GIVEN: "Lent to someone", LOAN_TAKEN: "Borrowed", LOAN_RECEIVED: "Loan repaid to me", LOAN_PAID: "Loan / EMI paid",
  INVEST: "Invested", REDEEM: "Investment taken out",
  ADJUST_IN: "Balance set for the start", ADJUST_OUT: "Balance set for the start",
};

export const LINK_WORDS: Record<BusinessLink, string> = {
  PUT_INTO_BUSINESS: "Put into the business",
  TAKEN_FROM_BUSINESS: "Taken from the business",
  BUSINESS_EXPENSE_PAID: "Business expense paid from this account",
  SUPPLIER_BILL_PAID: "Supplier bill paid from this account",
  SHOP_CASH_TAKEN_HOME: "Shop cash taken home",
};

export const INCOME_CATEGORIES = ["Salary from business", "Drawings from business", "Rent received", "Interest", "Agriculture", "Gift received", "Other income"];
export const EXPENSE_CATEGORIES = ["Household", "Groceries", "Fuel and transport", "School and college fees", "Medical", "House rent", "Electricity and bills", "Phone and internet", "Insurance", "Shopping", "Travel", "Gifts and functions", "Taxes", "Other"];

export type Effect = { account: bigint; toAccount: bigint; loan: bigint; invested: bigint; income: bigint; expense: bigint };

/** What one personal entry does to the account, the second account, a loan, an investment and the month's income / spending. */
export function entryEffect(kind: EntryKind, amount: bigint, interest = 0n): Effect {
  const e: Effect = { account: 0n, toAccount: 0n, loan: 0n, invested: 0n, income: 0n, expense: 0n };
  const principal = amount - interest;
  switch (kind) {
    case "INCOME": e.account = amount; e.income = amount; break;
    case "EXPENSE": e.account = -amount; e.expense = amount; break;
    case "TRANSFER": e.account = -amount; e.toAccount = amount; break;
    case "LOAN_GIVEN": e.account = -amount; e.loan = amount; break;
    case "LOAN_TAKEN": e.account = amount; e.loan = amount; break;
    case "LOAN_RECEIVED": e.account = amount; e.loan = -principal; e.income = interest; break;
    case "LOAN_PAID": e.account = -amount; e.loan = -principal; e.expense = interest; break;
    case "INVEST": e.account = -amount; e.invested = amount; break;
    case "REDEEM": e.account = amount; e.invested = -amount; break;
    // Tracker 1.77 (21 Dec 2026): the one line that sets an account to its real balance for the start date.
    // It moves the balance only: never income, spending, a loan or an investment.
    case "ADJUST_IN": e.account = amount; break;
    case "ADJUST_OUT": e.account = -amount; break;
  }
  return e;
}

/** What a business-linked movement does to your account. */
export function linkEffect(link: BusinessLink, amount: bigint): bigint {
  return link === "TAKEN_FROM_BUSINESS" || link === "SHOP_CASH_TAKEN_HOME" ? amount : -amount;
}

/** The next date a day of the month falls on, from today (the 31st becomes the month's last day). */
export function nextDayOfMonth(day: number, todayIso: string): string {
  const [y, m, d] = todayIso.split("-").map(Number);
  const make = (yy: number, mm: number) => {
    const last = new Date(Date.UTC(yy, mm, 0)).getUTCDate();
    return `${yy}-${String(mm).padStart(2, "0")}-${String(Math.min(day, last)).padStart(2, "0")}`;
  };
  const thisMonth = make(y, m);
  if (Number(thisMonth.slice(8)) >= d) return thisMonth;
  return m === 12 ? make(y + 1, 1) : make(y, m + 1);
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (1 Jan 2027, owner 1 Jan 13:01 "18th is bill date and payment date will be following 20 days"): when a
 * card's bill is due. Before: only a fixed day of the month (so "20 days after the 18th", which falls on the 7th to
 * the 10th, had to be typed as one day). Now: either a day of the month, or a number of days after each bill date.
 */
export type DueRule = { day: number | null; afterDays: number | null };
const addDays = (iso: string, n: number) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export function dueOnFor(billOn: string, rule: DueRule): string {
  if (rule.afterDays) return addDays(billOn, rule.afterDays);
  return rule.day ? dayOfMonthAfter(rule.day, billOn) : billOn;
}

/** The last bill date on or before a day (the bill day falls back to the month's last day in short months). */
function lastBillOn(billDay: number, todayIso: string): string {
  const next = nextDayOfMonth(billDay, todayIso);
  if (next === todayIso) return next;
  const [y, m] = todayIso.split("-").map(Number);
  const prev = m === 1 ? `${y - 1}-12-01` : `${y}-${String(m - 1).padStart(2, "0")}-01`;
  return nextDayOfMonth(billDay, prev);
}

/**
 * A credit card: what is owed, what can still be spent, and the next due date.
 * Change (1 Jan 2027), Ravi Shanker Vidapalapati: Before: the next due was the next "due day" of a month. Now: with
 * "days after the bill", it is the last bill's due date while that is still ahead (or today), else the next bill's.
 */
export function cardStatus(balance: bigint, limit: bigint | null, rule: DueRule & { billDay?: number | null }, todayIso: string): { owed: bigint; available: bigint | null; nextDue: string | null } {
  const owed = balance < 0n ? -balance : 0n;
  let nextDue: string | null = null;
  if (rule.afterDays && rule.billDay) {
    const last = dueOnFor(lastBillOn(rule.billDay, todayIso), rule);
    nextDue = last >= todayIso ? last : dueOnFor(dayOfMonthAfter(rule.billDay, lastBillOn(rule.billDay, todayIso)), rule);
  } else if (rule.day) nextDue = nextDayOfMonth(rule.day, todayIso);
  return { owed, available: limit === null ? null : limit - owed, nextDue };
}

/** Net worth: money in accounts (cards subtract what is owed) + loans you gave + investments - loans you took. */
export function netWorth(p: { accounts: bigint; loansGiven: bigint; loansTaken: bigint; investments: bigint }): bigint {
  return p.accounts + p.loansGiven + p.investments - p.loansTaken;
}

const dayAfter = (iso: string) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };
/** The first date on the given day of the month strictly after `iso`. */
export const dayOfMonthAfter = (day: number, iso: string) => nextDayOfMonth(day, dayAfter(iso));

/**
 * `startSet` (review D28-03, 21 Dec 2026): the line that set the card to its real balance for the My money start. It
 * moves the balance but is neither money spent on the card nor a payment or refund.
 */
export type CardLine = { date: string; amount: bigint; startSet?: boolean };
export type BillCycle<T extends CardLine> = {
  from: string; billOn: string; dueOn: string;
  openingOwed: bigint; spent: bigint; credits: bigint;
  /** The start correction inside this cycle (0 if none): the bill of such a cycle is not known from the app alone. */
  startSet: bigint;
  /**
   * Review D28-03 follow-up (21 Dec 2026): false for a bill dated at or before the My money start (or whose cycle holds
   * the start line). Its amount is not worked out by the app: the card's own bill is the only source. billAmount and
   * stillDue of such a cycle are not to be shown as what is due.
   */
  known: boolean;
  /** What the bill asked for on the bill date (never below zero). */
  billAmount: bigint;
  /** Payments and refunds after the bill date, until the next bill. */
  paidSince: bigint;
  stillDue: bigint;
  lines: T[];
};
export type OpenCycle<T extends CardLine> = { from: string; nextBillOn: string; spent: bigint; credits: bigint; startSet: bigint; owedNow: bigint; lines: T[] };

/**
 * A credit card's statement grouped by bill cycle. Lines oldest first; a card balance is below zero while owed.
 * A cycle runs from the day after one bill date to the next bill date. Payments made after a bill date
 * count against that bill first.
 */
export function billCycles<T extends CardLine>(p: { lines: T[]; opening: bigint; openingDate: string | null; billDay: number; dueDay: number | null; dueAfterDays?: number | null; today: string; keep?: number; startDate?: string | null }): { past: BillCycle<T>[]; open: OpenCycle<T> } {
  const start = p.openingDate ?? p.lines[0]?.date ?? p.today;
  const lines = [...p.lines].sort((a, b) => a.date.localeCompare(b.date));
  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (21 Dec 2026, review D31 / D28-03 retest): Before: a bill counted as "from before the start" only when the
   * card had a correcting start line, so a card whose balance already matched (no line) had its earlier bill worked out
   * as if known. Now: the confirmed My money start date decides (startDate): every cycle that began before it is not
   * worked out. Without a start date, a start line (if any) still marks it, as before.
   */
  const startLine = lines.filter((l) => l.startSet).reduce<string | null>((m, l) => (m === null || l.date > m ? l.date : m), null);
  const boundary = p.startDate ?? (startLine ? dayAfter(startLine) : null);
  const bills: string[] = [];
  for (let b = nextDayOfMonth(p.billDay, start); b <= p.today && bills.length < 240; b = dayOfMonthAfter(p.billDay, b)) bills.push(b);

  let bal = p.opening;
  let i = 0;
  const take = (to: string) => {
    const got: T[] = [];
    let spent = 0n, credits = 0n, startSet = 0n;
    while (i < lines.length && lines[i].date <= to) {
      const l = lines[i++];
      got.push(l); bal += l.amount;
      // Review D28-03 (21 Dec 2026): the start correction is neither spending nor a payment. Before: +300 counted as
      // ₹300 paid, and a negative one as spending.
      if (l.startSet) startSet += l.amount;
      else if (l.amount < 0n) spent += -l.amount; else credits += l.amount;
    }
    return { got, spent, credits, startSet };
  };
  const owed = (b: bigint) => (b < 0n ? -b : 0n);

  const past: BillCycle<T>[] = [];
  let from = start;
  for (const billOn of bills) {
    const openingOwed = owed(bal);
    const t = take(billOn);
    past.push({
      // Change (1 Jan 2027): "days after the bill" is counted from each bill date (dueOnFor).
      from, billOn, dueOn: dueOnFor(billOn, { day: p.dueDay, afterDays: p.dueAfterDays ?? null }),
      openingOwed, spent: t.spent, credits: t.credits, startSet: t.startSet, billAmount: owed(bal), paidSince: 0n, stillDue: 0n, lines: t.got.reverse(),
      known: boundary === null || from >= boundary,
    });
    from = dayAfter(billOn);
  }
  const t = take("9999-12-31");
  const open: OpenCycle<T> = {
    from, nextBillOn: bills.length ? dayOfMonthAfter(p.billDay, bills[bills.length - 1]) : nextDayOfMonth(p.billDay, start),
    spent: t.spent, credits: t.credits, startSet: t.startSet, owedNow: owed(bal), lines: t.got.reverse(),
  };
  for (let k = 0; k < past.length; k++) {
    past[k].paidSince = k + 1 < past.length ? past[k + 1].credits : open.credits;
    const left = past[k].billAmount - past[k].paidSince;
    // A bill from before the start is not worked out: nothing is shown as still due from it.
    past[k].stillDue = past[k].known && left > 0n ? left : 0n;
  }
  return { past: past.reverse().slice(0, p.keep ?? 12), open };
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (1 Jan 2027, owner 1 Jan 13:16 "this card will be used by my brother ... we need to show as brother
 * liability"): which money moves fit which loan. Money lent more (LOAN_GIVEN) or received back (LOAN_RECEIVED) fits a
 * loan given; money borrowed more (LOAN_TAKEN) or paid (LOAN_PAID) fits a loan taken. The loan must be open. Before:
 * only "repaid" and "paid" could name a loan, and its direction and status were not checked, so an EMI could be put
 * against money lent, or against a closed loan.
 */
export function loanMoveProblem(kind: EntryKind, loan: { direction: "GIVEN" | "TAKEN"; status: string } | null): string | null {
  const wants = kind === "LOAN_GIVEN" || kind === "LOAN_RECEIVED" ? "GIVEN" : kind === "LOAN_TAKEN" || kind === "LOAN_PAID" ? "TAKEN" : null;
  if (!wants) return null;
  if (!loan) return "Choose the loan.";
  if (loan.status !== "OPEN") return "That loan is closed. Open it again on the Loans tab first.";
  if (loan.direction !== wants) return wants === "GIVEN" ? "That is a loan you took: use \"Pay\" or \"Borrowed more\" on it." : "That is money you lent: use \"Received\" or \"Lent more\" on it.";
  return null;
}
