/**
 * Author: Ravi Shanker Vidapalapati
 * Created (2 Jan 2027, owner 2 Jan 14:29, tracker 2.x branch handling): what a division needs before it can work,
 * by what it does. Pure, so every list is tested.
 * - Shops (clothing, footwear, electronics, grocery, medicine, general): a branch, a stock location, a cash account,
 *   product groups and products (as before).
 * - Chit funds: a branch, a cash account, a business bank account, a staff web address, a chit group, and a group with
 *   every ticket named. No stock and no products.
 * - Construction: a branch, a cash account, a business bank account, a staff web address (contracts join the list
 *   when its screens come). No stock and no products.
 * A count that cannot be known yet (its database step not run) is never taken as done or as zero: it says which step
 * is needed.
 */
import { asTrade } from "./trade-types.ts";

export type ReadinessCounts = {
  branches: number; locations: number; cashAccounts: number; banks: number; categories: number; products: number;
  /** null: the table or column is not there yet (database step not run). */
  webAddress: number | null; chitGroups: number | null; chitGroupsNamed: number | null;
};
export type ReadinessStep = { done: boolean; label: string; href: string; n: number | null; todo: string };

const step = (label: string, href: string, n: number | null, needs?: string): ReadinessStep =>
  n === null
    ? { done: false, label, href, n: null, todo: `needs the database step ${needs ?? ""}`.trim() }
    : { done: n > 0, label, href, n, todo: "add one" };

export function readinessSteps(trade: string, c: ReadinessCounts): ReadinessStep[] {
  const t = asTrade(trade);
  const common = [
    step("A branch", "/branches", c.branches),
    step("A cash account", "/accounting/cash-accounts", c.cashAccounts),
  ];
  if (t === "CHITS" || t === "CONSTRUCTION") {
    const list = [
      ...common,
      step("A business bank account", "/accounting/bank-accounts", c.banks),
      step("Staff web address", "/divisions", c.webAddress, "160"),
    ];
    if (t === "CHITS") {
      list.push(step("A chit group", "/chits", c.chitGroups, "159"));
      list.push({ ...step("All tickets named in a group", "/chits", c.chitGroupsNamed, "159"), todo: c.chitGroupsNamed === null ? "needs the database step 159" : "name every ticket" });
    }
    return list;
  }
  return [
    step("A branch (shop)", "/branches", c.branches),
    step("A stock location (warehouse or shop)", "/branches", c.locations),
    step("A cash account", "/accounting/cash-accounts", c.cashAccounts),
    step("Product groups", "/accounting/product-categories", c.categories),
    step("Products", "/accounting/products", c.products),
  ];
}
