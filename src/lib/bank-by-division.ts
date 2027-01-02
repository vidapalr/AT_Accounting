/**
 * Author: Ravi Shanker Vidapalapati
 * Created (2 Jan 2027, owner 2 Jan 13:31: "the same canarabank or sbi bank current accounts will be used for the
 * deposits or payments for all the divisions how to handle the cash balances"): each of the group's own bank accounts
 * and cash drawers, split by the division whose records moved the money. Pure (the loader is loadBankByDivision in
 * held-by-place-data.ts), so the rules are tested.
 *
 * Every books line already carries its division (a chit payment is Abhiram Chits, a sale is Abhiram Textiles), so one
 * Canara account shows how much of its balance belongs to each division. The parts always add up to the account's
 * balance in the books: a line with no division is shown as "No division" and never dropped. A part below zero means
 * that division has used more of this account than came in for it (another division's money is covering it).
 */

export type AccountDivisionLine = { accountId: number; accountName: string; divisionId: number | null; debit: bigint; credit: bigint };
export type AccountSplit = {
  accountId: number; accountName: string; total: bigint;
  parts: Array<{ divisionId: number | null; name: string; held: bigint }>;
};

/** One row per account (by name), its parts per division (by name, "No division" last) and the account's total. */
export function splitByDivision(lines: AccountDivisionLine[], divisionNames: Map<number, string>): AccountSplit[] {
  const byAccount = new Map<number, { name: string; parts: Map<number | null, bigint> }>();
  for (const l of lines) {
    const a = byAccount.get(l.accountId) ?? { name: l.accountName, parts: new Map<number | null, bigint>() };
    a.parts.set(l.divisionId, (a.parts.get(l.divisionId) ?? 0n) + l.debit - l.credit);
    byAccount.set(l.accountId, a);
  }
  const nameOf = (id: number | null) => (id === null ? "No division" : divisionNames.get(id) ?? `Division ${id}`);
  return [...byAccount.entries()]
    .map(([accountId, a]) => {
      const parts = [...a.parts.entries()]
        .filter(([, held]) => held !== 0n)
        .map(([divisionId, held]) => ({ divisionId, name: nameOf(divisionId), held }))
        .sort((x, y) => (x.divisionId === null ? 1 : y.divisionId === null ? -1 : x.name.localeCompare(y.name)));
      return { accountId, accountName: a.name, parts, total: parts.reduce((t, p) => t + p.held, 0n) };
    })
    .sort((x, y) => x.accountName.localeCompare(y.accountName));
}
