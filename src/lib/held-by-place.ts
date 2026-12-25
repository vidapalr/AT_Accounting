/**
 * Author: Ravi Shanker Vidapalapati
 * Created (19 Dec 2026, tracker 1.74, owner 19 Dec 13:13 "add a 'Branch 2 money held by the group' line"): how much of
 * each place's money is sitting in the group's own bank accounts and cash drawers. Pure: no database (the loader is
 * held-by-place-data.ts), so every rule is tested.
 *
 * It reads only the books (posted entries; an entry that was reversed, and its reversal, are left out), and only the
 * lines on the group's own money accounts (business bank accounts and cash drawers; never an investor's bank). Each
 * line already carries the place (division / branch) of the record it came from. Per place:
 *  - took in: sales receipts, customer payments, refunds received and any other money into the group's accounts;
 *  - investor money in / paid to investors: investor receipts and payments (capital back, profit);
 *  - owner in / owner out: the owner's own money put in or taken (including cash taken at closing);
 *  - paid for the place: supplier bills, expenses, salaries, refunds and anything else paid out;
 *  - moved between the group's accounts (drawer to bank): normally nets to nothing.
 * Held by the group = everything in minus everything out. Above zero: the group holds that place's money. Below zero:
 * the group has paid more for the place than came in for it.
 */
/** `reversal`: the line reverses an earlier entry of `sourceType`, so it takes the amount off that entry's column. */
export type HeldLine = { divisionId: number | null; branchId: number | null; sourceType: string | null; debit: bigint; credit: bigint; reversal?: boolean };

export type Held = {
  tookIn: bigint; investorIn: bigint; ownerIn: bigint;
  paidFor: bigint; paidInvestors: bigint; ownerOut: bigint;
  moved: bigint; held: bigint;
  /** Of paidFor: supplier bills paid (review D37-01, 25 Dec 2026; the investment counts these through the stock). */
  paidBills: bigint;
};
export const NO_HELD: Held = { tookIn: 0n, investorIn: 0n, ownerIn: 0n, paidFor: 0n, paidInvestors: 0n, ownerOut: 0n, moved: 0n, held: 0n, paidBills: 0n };
const BILLS = new Set(["PURCHASE_PAYMENT"]);

const INVESTOR = new Set(["FUNDING_RECEIPT"]);
const OWNER = new Set(["OWNER_MONEY", "CASH_TAKEN"]);
const MOVES = new Set(["CASH_DEPOSIT", "CHANGE_SETTLEMENT"]);

/** Adds one books line (on a group money account) to a place's figures. */
export function addLine(h: Held, l: HeldLine): Held {
  const t = l.sourceType ?? "";
  const n = { ...h, held: h.held + l.debit - l.credit };
  // Review D25-08 (20 Dec 2026): a reversal's credit undoes money in, its debit undoes money out, in the same column.
  const inn = l.reversal ? -l.credit : l.debit;
  const out = l.reversal ? -l.debit : l.credit;
  if (MOVES.has(t)) n.moved += l.debit - l.credit;
  else if (INVESTOR.has(t)) { n.investorIn += inn; n.paidInvestors += out; }
  else if (OWNER.has(t)) { n.ownerIn += inn; n.ownerOut += out; }
  else { n.tookIn += inn; n.paidFor += out; if (BILLS.has(t)) n.paidBills += out; }
  return n;
}

export type PlaceNames = { divisions: { id: number; name: string }[]; branches: { id: number; name: string; divisionId: number | null }[] };
export type HeldRow = { key: string; label: string; level: "GROUP" | "DIVISION" | "BRANCH"; own: Held; total: Held };

const sum = (a: Held, b: Held): Held => ({
  tookIn: a.tookIn + b.tookIn, investorIn: a.investorIn + b.investorIn, ownerIn: a.ownerIn + b.ownerIn,
  paidFor: a.paidFor + b.paidFor, paidInvestors: a.paidInvestors + b.paidInvestors, ownerOut: a.ownerOut + b.ownerOut,
  moved: a.moved + b.moved, held: a.held + b.held, paidBills: a.paidBills + b.paidBills,
});

/**
 * Rows for the screen: the whole group first, then each division followed by its branches. "own" is what was booked
 * at that level itself (a division-level bill, say); "total" includes the branches under it. A line naming a branch
 * goes to that branch, under the branch's own division (never lost if the line's division is missing).
 */
export function heldRows(lines: HeldLine[], places: PlaceNames, groupName: string): HeldRow[] {
  const own = new Map<string, Held>();
  const branchDiv = new Map(places.branches.map((b) => [b.id, b.divisionId]));
  for (const l of lines) {
    const key = l.branchId !== null ? `b${l.branchId}` : l.divisionId !== null ? `d${l.divisionId}` : "g";
    own.set(key, addLine(own.get(key) ?? NO_HELD, l));
  }
  const rows: HeldRow[] = [];
  let groupTotal = own.get("g") ?? NO_HELD;
  const divIds = new Set<number>(places.divisions.map((d) => d.id));
  // Places named in the books but not in the lists (deleted or another set-up) still show, so nothing is dropped.
  for (const k of own.keys()) if (k.startsWith("d")) divIds.add(Number(k.slice(1)));
  const branchIds = new Set<number>(places.branches.map((b) => b.id));
  for (const k of own.keys()) if (k.startsWith("b")) branchIds.add(Number(k.slice(1)));
  const divName = new Map(places.divisions.map((d) => [d.id, d.name]));
  const brName = new Map(places.branches.map((b) => [b.id, b.name]));
  const divRows: HeldRow[] = [];
  const orphanBranches: HeldRow[] = [];
  for (const d of [...divIds].sort((a, b) => a - b)) {
    const dOwn = own.get(`d${d}`) ?? NO_HELD;
    let dTotal = dOwn;
    const children: HeldRow[] = [];
    for (const b of [...branchIds].sort((x, y) => x - y)) {
      if ((branchDiv.get(b) ?? null) !== d) continue;
      const bOwn = own.get(`b${b}`) ?? NO_HELD;
      dTotal = sum(dTotal, bOwn);
      children.push({ key: `b${b}`, label: brName.get(b) ?? `Branch ${b}`, level: "BRANCH", own: bOwn, total: bOwn });
    }
    groupTotal = sum(groupTotal, dTotal);
    divRows.push({ key: `d${d}`, label: divName.get(d) ?? `Division ${d}`, level: "DIVISION", own: dOwn, total: dTotal }, ...children);
  }
  for (const b of [...branchIds].sort((x, y) => x - y)) {
    const d = branchDiv.get(b);
    if (d !== undefined && d !== null && divIds.has(d)) continue;
    const bOwn = own.get(`b${b}`) ?? NO_HELD;
    groupTotal = sum(groupTotal, bOwn);
    orphanBranches.push({ key: `b${b}`, label: brName.get(b) ?? `Branch ${b}`, level: "BRANCH", own: bOwn, total: bOwn });
  }
  rows.push({ key: "g", label: groupName, level: "GROUP", own: own.get("g") ?? NO_HELD, total: groupTotal }, ...divRows, ...orphanBranches);
  return rows;
}
