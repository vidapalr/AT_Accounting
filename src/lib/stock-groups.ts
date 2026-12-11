/**
 * Stock totals by product group (owner, 11 Dec 2026): "how many 3 piece sets do we have, cotton and designer
 * together", and the same for sarees and every other main group, with the sub-groups under it. Pure.
 *
 * Rules:
 * - Product groups have two levels: a main group and its sub-groups. An item in a sub-group counts for the
 *   sub-group and its main group; an item put straight in a main group that also has sub-groups shows as
 *   "Not in a sub-group" under it, so the sub-groups always add up to the main group.
 * - Items with no group, or a group that was removed, go under "No group" so nothing is missed.
 * - An item below zero at a place (sold before its bill was entered) is left out of the totals and counted.
 */

export type GroupItem = { variantId: number; categoryId: number | null; qtyMilli: bigint; costPaise: bigint; sellUnitPaise: bigint | null };
export type Category = { id: number; name: string; parentId: number | null };

export type GroupLine = {
  key: string;
  name: string;
  items: number; // different items (SKUs) in stock
  qtyMilli: bigint;
  costPaise: bigint;
  sellPaise: bigint;
  noPrice: number; // items in stock with no selling price
};

export type MainGroup = GroupLine & { subs: GroupLine[] };
export type GroupReport = { groups: MainGroup[]; total: GroupLine; minusItems: number };

const line = (key: string, name: string): GroupLine => ({ key, name, items: 0, qtyMilli: 0n, costPaise: 0n, sellPaise: 0n, noPrice: 0 });

/** Selling value of a quantity in thousandths, rounded to the paisa. */
const sellValue = (unit: bigint, qtyMilli: bigint) => (unit * qtyMilli + 500n) / 1000n;

export function groupTotals(items: GroupItem[], categories: Category[]): GroupReport {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const mains = new Map<string, MainGroup>();
  const total = line("ALL", "All stock");
  let minusItems = 0;
  // An item at several places is one item: count it once per line.
  const seen = new Map<string, Set<number>>();
  const bump = (l: GroupLine, it: GroupItem) => {
    const set = seen.get(l.key) ?? new Set<number>();
    if (!set.has(it.variantId)) {
      set.add(it.variantId);
      l.items += 1;
      if (it.sellUnitPaise === null) l.noPrice += 1;
    }
    seen.set(l.key, set);
    l.qtyMilli += it.qtyMilli;
    l.costPaise += it.costPaise;
    if (it.sellUnitPaise !== null) l.sellPaise += sellValue(it.sellUnitPaise, it.qtyMilli);
  };

  for (const it of items) {
    if (it.qtyMilli < 0n) { minusItems += 1; continue; }
    if (it.qtyMilli === 0n) continue;
    const cat = it.categoryId === null ? undefined : byId.get(it.categoryId);
    const parent = cat?.parentId != null ? byId.get(cat.parentId) : undefined;
    const main = !cat ? { key: "none", name: "No group" } : parent ? { key: `c${parent.id}`, name: parent.name } : cat.parentId != null ? { key: `c${cat.id}`, name: cat.name } : { key: `c${cat.id}`, name: cat.name };
    const sub = cat && parent ? { key: `c${cat.id}`, name: cat.name } : cat && cat.parentId == null ? { key: `c${cat.id}-own`, name: "Not in a sub-group" } : null;
    const m = mains.get(main.key) ?? { ...line(main.key, main.name), subs: [] };
    mains.set(main.key, m);
    bump(m, it);
    bump(total, it);
    if (sub) {
      let s = m.subs.find((x) => x.key === sub.key);
      if (!s) { s = line(sub.key, sub.name); m.subs.push(s); }
      bump(s, it);
    }
  }
  const byQty = (a: GroupLine, b: GroupLine) => (b.qtyMilli !== a.qtyMilli ? (b.qtyMilli > a.qtyMilli ? 1 : -1) : a.name.localeCompare(b.name));
  const groups = [...mains.values()].map((m) => {
    // A main group whose only line is "Not in a sub-group" needs no sub-lines.
    const subs = m.subs.length === 1 && m.subs[0].key.endsWith("-own") ? [] : m.subs.sort((a, b) => (a.key.endsWith("-own") ? 1 : b.key.endsWith("-own") ? -1 : byQty(a, b)));
    return { ...m, subs };
  });
  groups.sort((a, b) => (a.key === "none" ? 1 : b.key === "none" ? -1 : byQty(a, b)));
  return { groups, total, minusItems };
}

/** 12500n -> "12.5"; 3000n -> "3" (pieces are whole numbers almost always). */
export function qtyText(qtyMilli: bigint): string {
  const whole = qtyMilli / 1000n;
  const frac = qtyMilli % 1000n;
  if (frac === 0n) return whole.toLocaleString("en-IN");
  return `${whole.toLocaleString("en-IN")}.${String(frac < 0n ? -frac : frac).padStart(3, "0").replace(/0+$/, "")}`;
}
