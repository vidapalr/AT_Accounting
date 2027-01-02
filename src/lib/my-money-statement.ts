/**
 * Author: Ravi Shanker Vidapalapati
 * Created (2 Jan 2027, owner 2 Jan 14:29 "under my money we need to create a one statement for all the expenses and
 * income for all the banks. We need to analyse the spending as well by types and show as reports in pie and bar
 * graphs"): one statement across every personal account and card, and the spending analysis. Pure (the lines come
 * from loadPersonalMoney), so every rule is tested.
 *
 * The statement: every line of every account between two dates, oldest first, each with its account and what kind of
 * money it was. The total at the start (every account's balance the day before) plus every line equals the total at
 * the end; the screen says so when it does not (it never hides a gap). Money moved between two of my accounts shows on
 * both (out of one, into the other) and is not income or spending.
 * The analysis: spending by kind (the category typed; the interest part of an EMI is "Loan interest", as the month
 * figures already count it), money in by kind, and both month by month.
 */
import { entryEffect, type EntryKind } from "./personal-money.ts";

export type StatementKind = "INCOME" | "SPENT" | "LOAN" | "INVESTMENT" | "BUSINESS" | "BETWEEN_MINE" | "START" | "OTHER";
export const STATEMENT_KIND_WORDS: Record<StatementKind, string> = {
  INCOME: "Money in", SPENT: "Spent", LOAN: "Loans and EMIs", INVESTMENT: "Investments", BUSINESS: "With the business",
  BETWEEN_MINE: "Between my accounts", START: "Start balance", OTHER: "Other",
};

type Line = { date: string; label: string; amount: bigint; balance: bigint; entryId: number | null; fromBusiness: boolean; startSet?: boolean };
type Entry = { id: number; date: string; kind: EntryKind; amount: bigint; interest: bigint; category: string | null };
type Account = { id: number; name: string; openingBalance: bigint };

export type CombinedLine = { date: string; accountId: number; account: string; label: string; kind: StatementKind; moneyIn: bigint; moneyOut: bigint };
export type CombinedStatement = {
  lines: CombinedLine[];
  start: bigint; end: bigint; moneyIn: bigint; moneyOut: bigint;
  /** Per kind: money in and out in the period. */
  byKind: Array<{ kind: StatementKind; moneyIn: bigint; moneyOut: bigint }>;
  /** start + in - out - end; zero when everything agrees. */
  gap: bigint;
};

function kindOf(l: Line, entries: Map<number, Entry>): StatementKind {
  if (l.startSet) return "START";
  if (l.fromBusiness) return "BUSINESS";
  const e = l.entryId !== null ? entries.get(l.entryId) : undefined;
  switch (e?.kind) {
    case "INCOME": return "INCOME";
    case "EXPENSE": return "SPENT";
    case "TRANSFER": return "BETWEEN_MINE";
    case "LOAN_GIVEN": case "LOAN_TAKEN": case "LOAN_RECEIVED": case "LOAN_PAID": return "LOAN";
    case "INVEST": case "REDEEM": return "INVESTMENT";
    case "ADJUST_IN": case "ADJUST_OUT": return "START";
    default: return "OTHER"; // an entry not found is still shown and counted, never dropped
  }
}

/** An account's balance at the end of `day` (its statement lines are newest first); the opening when nothing before. */
function balanceAt(lines: Line[], opening: bigint, day: string): bigint {
  for (const l of lines) if (l.date <= day) return l.balance;
  return opening;
}

const dayBefore = (iso: string) => new Date(Date.parse(`${iso}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);

export function combinedStatement(accounts: Account[], statements: Map<number, Line[]>, entryList: Entry[], from: string, to: string): CombinedStatement {
  const entries = new Map(entryList.map((e) => [e.id, e]));
  const lines: CombinedLine[] = [];
  let start = 0n, end = 0n;
  for (const a of accounts) {
    const st = statements.get(a.id) ?? [];
    start += balanceAt(st, a.openingBalance, dayBefore(from));
    end += balanceAt(st, a.openingBalance, to);
    for (const l of st) {
      if (l.date < from || l.date > to) continue;
      lines.push({ date: l.date, accountId: a.id, account: a.name, label: l.label, kind: kindOf(l, entries), moneyIn: l.amount > 0n ? l.amount : 0n, moneyOut: l.amount < 0n ? -l.amount : 0n });
    }
  }
  lines.sort((x, y) => x.date.localeCompare(y.date) || x.account.localeCompare(y.account));
  const moneyIn = lines.reduce((t, l) => t + l.moneyIn, 0n);
  const moneyOut = lines.reduce((t, l) => t + l.moneyOut, 0n);
  const kinds = new Map<StatementKind, { moneyIn: bigint; moneyOut: bigint }>();
  for (const l of lines) {
    const k = kinds.get(l.kind) ?? { moneyIn: 0n, moneyOut: 0n };
    k.moneyIn += l.moneyIn; k.moneyOut += l.moneyOut;
    kinds.set(l.kind, k);
  }
  const order = Object.keys(STATEMENT_KIND_WORDS) as StatementKind[];
  return {
    lines, start, end, moneyIn, moneyOut,
    byKind: order.filter((k) => kinds.has(k)).map((k) => ({ kind: k, ...(kinds.get(k) as { moneyIn: bigint; moneyOut: bigint }) })),
    gap: start + moneyIn - moneyOut - end,
  };
}

// -------------------------------------------------------------------------------- spending analysis

export type Amounts = Array<{ label: string; amount: bigint }>;

/** Spending and money in by kind between two dates (largest first), with their totals. */
export function byKind(entries: Entry[], from: string, to: string): { spent: Amounts; income: Amounts; spentTotal: bigint; incomeTotal: bigint } {
  const spent = new Map<string, bigint>(), income = new Map<string, bigint>();
  for (const e of entries) {
    if (e.date < from || e.date > to) continue;
    const fx = entryEffect(e.kind, e.amount, e.interest);
    if (fx.expense > 0n) {
      const c = e.kind === "LOAN_PAID" ? "Loan interest" : e.category ?? "Other";
      spent.set(c, (spent.get(c) ?? 0n) + fx.expense);
    }
    if (fx.income > 0n) {
      const c = e.kind === "LOAN_RECEIVED" ? "Interest on loans given" : e.category ?? "Other income";
      income.set(c, (income.get(c) ?? 0n) + fx.income);
    }
  }
  const sorted = (m: Map<string, bigint>) => [...m].map(([label, amount]) => ({ label, amount })).sort((a, b) => (b.amount > a.amount ? 1 : b.amount < a.amount ? -1 : a.label.localeCompare(b.label)));
  const total = (m: Map<string, bigint>) => [...m.values()].reduce((t, v) => t + v, 0n);
  return { spent: sorted(spent), income: sorted(income), spentTotal: total(spent), incomeTotal: total(income) };
}

/** Spending and money in for each of the `count` months ending with `lastMonth` (YYYY-MM), oldest first; empty months are zero. */
export function byMonth(entries: Entry[], lastMonth: string, count: number): Array<{ month: string; spent: bigint; income: bigint }> {
  const [y, m] = lastMonth.split("-").map(Number);
  const months = Array.from({ length: count }, (_, i) => new Date(Date.UTC(y, m - 1 - (count - 1 - i), 1)).toISOString().slice(0, 7));
  const out = new Map(months.map((k) => [k, { month: k, spent: 0n, income: 0n }]));
  for (const e of entries) {
    const row = out.get(e.date.slice(0, 7));
    if (!row) continue;
    const fx = entryEffect(e.kind, e.amount, e.interest);
    row.spent += fx.expense; row.income += fx.income;
  }
  return months.map((k) => out.get(k) as { month: string; spent: bigint; income: bigint });
}
