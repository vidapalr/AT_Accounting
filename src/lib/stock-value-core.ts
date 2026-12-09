/**
 * Stock value list (owner, 9 Dec 2026). Pure: no database. Money in paise, quantities in thousandths.
 *
 * Values offered, each always printed under its own name:
 *  - COST: what the stock cost (weighted average per item and place, as in the books). The bank copy always has it.
 *  - LATEST: quantity × the latest buying price of the item (today's buying price; real and checkable).
 *  - SELLING: quantity × the selling price set for the item.
 *  - MARKUP: cost plus a chosen % (10% to start), changeable per item. For the owner's own planning or a partner;
 *    never called the stock value.
 */

export type ValueKind = "COST" | "LATEST" | "SELLING" | "MARKUP";

export const VALUE_WORDS: Record<ValueKind, string> = {
  COST: "Value at cost",
  LATEST: "Value at today's buying price",
  SELLING: "Value at selling price",
  MARKUP: "Cost + added % (not the stock value)",
};

export type PlaceItem = {
  variantId: number;
  sku: string;
  name: string;
  placeId: number;
  placeName: string;
  qtyMilli: bigint;
  /** Book value of what is on hand at that place (in-costs minus out-costs). */
  costPaise: bigint;
  /** Latest buying price per piece, or null when never bought (opening stock without a bill). */
  latestUnitPaise: bigint | null;
  /** Selling price per piece, or null when none is set. */
  sellUnitPaise: bigint | null;
};

export type ValueRow = {
  key: string;
  variantId: number;
  sku: string;
  name: string;
  place: string;
  qtyMilli: bigint;
  costPaise: bigint;
  unitCostPaise: bigint | null;
  latestPaise: bigint | null;
  sellingPaise: bigint | null;
  /** Below zero on the books (sold before the purchase was entered): shown, but left out of every total. */
  minus: boolean;
};

const div = (a: bigint, b: bigint) => (b === 0n ? 0n : (a * 2n + b) / (2n * b)); // rounded, a,b >= 0

/** Price per piece × quantity (in thousandths), rounded to the paisa. */
export function times(unitPaise: bigint, qtyMilli: bigint): bigint {
  return div(unitPaise * qtyMilli, 1000n);
}

/** Cost per piece from value and quantity; null when there is nothing on hand. */
export function unitCost(costPaise: bigint, qtyMilli: bigint): bigint | null {
  return qtyMilli > 0n && costPaise >= 0n ? div(costPaise * 1000n, qtyMilli) : null;
}

/** A value plus a percentage in basis points (1000 = 10%), rounded to the paisa. */
export function plusPercent(paise: bigint, bp: number): bigint {
  return div(paise * BigInt(10000 + Math.round(bp)), 10000n);
}

/**
 * Rows for the list. "company" adds every shop and warehouse together into one line per item (stock is valued at
 * what it cost the business, so moving it between places changes nothing); "place" keeps one line per item and place.
 */
export function valueRows(items: PlaceItem[], mode: "company" | "place"): ValueRow[] {
  const map = new Map<string, ValueRow>();
  const prices = new Map<string, { latest: bigint | null; sell: bigint | null }>(); // per item, the same at every place
  for (const it of items) {
    if (it.qtyMilli === 0n && it.costPaise === 0n) continue;
    const key = mode === "company" ? String(it.variantId) : `${it.variantId}:${it.placeId}`;
    const row = map.get(key) ?? {
      key, variantId: it.variantId, sku: it.sku, name: it.name, place: mode === "company" ? "All places" : it.placeName,
      qtyMilli: 0n, costPaise: 0n, unitCostPaise: null, latestPaise: null, sellingPaise: null, minus: false,
    };
    row.qtyMilli += it.qtyMilli;
    row.costPaise += it.costPaise;
    map.set(key, row);
    prices.set(key, { latest: it.latestUnitPaise, sell: it.sellUnitPaise });
  }
  const out: ValueRow[] = [];
  for (const r of map.values()) {
    if (r.qtyMilli === 0n && r.costPaise === 0n) continue;
    const p = prices.get(r.key)!;
    r.minus = r.qtyMilli < 0n;
    if (r.minus) r.costPaise = 0n;
    r.unitCostPaise = unitCost(r.costPaise, r.qtyMilli);
    r.latestPaise = !r.minus && p.latest !== null ? times(p.latest, r.qtyMilli) : null;
    r.sellingPaise = !r.minus && p.sell !== null ? times(p.sell, r.qtyMilli) : null;
    out.push(r);
  }
  return out.sort((a, b) => a.name.localeCompare(b.name) || a.sku.localeCompare(b.sku) || a.place.localeCompare(b.place));
}

/**
 * The marked-up value of a row: cost plus the % for all, unless that row has its own figure typed in.
 * A typed figure below cost is allowed (a damaged lot) but never below zero.
 */
export function markupValue(row: Pick<ValueRow, "costPaise" | "minus" | "key">, bp: number, overrides: Record<string, bigint>): bigint {
  if (row.minus) return 0n;
  const own = overrides[row.key];
  if (own !== undefined) return own < 0n ? 0n : own;
  return plusPercent(row.costPaise, bp);
}

export type Totals = { qtyMilli: bigint; cost: bigint; latest: bigint; selling: bigint; markup: bigint; minusRows: number; noLatest: number; noSelling: number };

/**
 * Totals of the list. Rows below zero are left out; a row with no latest buying price counts at cost in the
 * latest total, and a row with no selling price counts nothing in the selling total (both are counted, so the
 * paper can say how many).
 */
export function totals(rows: ValueRow[], bp: number, overrides: Record<string, bigint>): Totals {
  const t: Totals = { qtyMilli: 0n, cost: 0n, latest: 0n, selling: 0n, markup: 0n, minusRows: 0, noLatest: 0, noSelling: 0 };
  for (const r of rows) {
    if (r.minus) { t.minusRows++; continue; }
    t.qtyMilli += r.qtyMilli;
    t.cost += r.costPaise;
    if (r.latestPaise === null) { t.noLatest++; t.latest += r.costPaise; } else t.latest += r.latestPaise;
    if (r.sellingPaise === null) t.noSelling++; else t.selling += r.sellingPaise;
    t.markup += markupValue(r, bp, overrides);
  }
  return t;
}

/** Read the % typed for all items ("10", "7.5"): basis points, 0 to 100%. Null when it is not a number in range. */
export function parsePercent(raw: string): number | null {
  const s = raw.trim();
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(s)) return null;
  const bp = Math.round(Number(s) * 100);
  return bp >= 0 && bp <= 10000 ? bp : null;
}

/** Which values a copy shows. The bank copy always has cost; the marked-up value never goes alone. */
export function copyColumns(chosen: ValueKind[], forBank: boolean): ValueKind[] {
  const set = new Set<ValueKind>(chosen);
  if (forBank || set.has("MARKUP") || set.size === 0) set.add("COST");
  return (["COST", "LATEST", "SELLING", "MARKUP"] as ValueKind[]).filter((k) => set.has(k));
}
