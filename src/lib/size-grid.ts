/**
 * Size-colour grid (tracker 3.15, footwear): one table per item, colours down the side, sizes across the top.
 * Used for buying (type how many of each) and for counting stock. Pure: no database.
 */

/** The most cells one grid may make at once (keeps a purchase readable). */
export const MAX_GRID_CELLS = 60;

/** Sizes or colours typed as a list: "6, 7, 8" or "6 7 8" or "Black / Brown". Same word twice counts once. */
export function parseList(text: string, max = 15): string[] {
  const parts = String(text ?? "")
    .split(/[,/\n]|\s{2,}|(?<=\d)\s+(?=\d)/)
    .map((p) => p.trim().replace(/\s+/g, " "))
    .filter(Boolean);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of parts) {
    const key = p.toLowerCase();
    if (seen.has(key) || p.length > 40) continue;
    seen.add(key);
    out.push(p);
    if (out.length >= max) break;
  }
  return out;
}

const LETTER_ORDER = ["XXS", "XS", "S", "M", "L", "XL", "XXL", "2XL", "XXXL", "3XL", "4XL", "5XL", "FREE"];

/** Sizes in the order people expect: numbers low to high (UK 6, 6.5, 7...), then S, M, L..., then the rest. */
export function sortSizes(sizes: string[]): string[] {
  const rank = (s: string): [number, number, string] => {
    const n = Number(s.replace(/^(uk|us|eu)\s*/i, ""));
    if (Number.isFinite(n) && s.trim() !== "") return [0, n, s];
    const i = LETTER_ORDER.indexOf(s.toUpperCase());
    return i >= 0 ? [1, i, s] : [2, 0, s.toLowerCase()];
  };
  return [...sizes].sort((a, b) => {
    const [ga, na, sa] = rank(a);
    const [gb, nb, sb] = rank(b);
    return ga - gb || na - nb || sa.localeCompare(sb);
  });
}

export type GridItem = { id: number; product: string; size: string | null; colour: string | null };
export type Grid<T extends GridItem> = { product: string; sizes: string[]; colours: string[]; cell: (colour: string, size: string) => T | undefined; items: T[] };

/** Items grouped into one grid per product. Items without a size or colour sit under "-". */
export function gridsOf<T extends GridItem>(items: T[]): Grid<T>[] {
  const byProduct = new Map<string, T[]>();
  for (const it of items) {
    const list = byProduct.get(it.product) ?? [];
    list.push(it);
    byProduct.set(it.product, list);
  }
  const key = (c: string, s: string) => `${c.toLowerCase()}|${s.toLowerCase()}`;
  return [...byProduct.entries()].map(([product, list]) => {
    const sizes = sortSizes([...new Set(list.map((i) => i.size?.trim() || "-"))]);
    const colours = [...new Set(list.map((i) => i.colour?.trim() || "-"))].sort((a, b) => a.localeCompare(b));
    const map = new Map(list.map((i) => [key(i.colour?.trim() || "-", i.size?.trim() || "-"), i]));
    return { product, sizes, colours, items: list, cell: (c: string, s: string) => map.get(key(c, s)) };
  });
}

export type GridCell = { size: string; colour: string; qty: number };

/**
 * The cells to buy: only those with a quantity above 0. Refuses (with a plain message) a quantity that is not a
 * number, too many cells, or nothing at all.
 */
export function cellsToBuy(sizes: string[], colours: string[], typed: Record<string, string>): { ok: true; cells: GridCell[] } | { ok: false; message: string } {
  if (sizes.length === 0) return { ok: false, message: "Type the sizes, for example 6, 7, 8, 9, 10." };
  const rows = colours.length ? colours : [""];
  if (sizes.length * rows.length > MAX_GRID_CELLS) return { ok: false, message: `That is more than ${MAX_GRID_CELLS} boxes. Split it into two items.` };
  const cells: GridCell[] = [];
  for (const colour of rows) {
    for (const size of sizes) {
      const raw = String(typed[`${colour}|${size}`] ?? "").trim();
      if (!raw) continue;
      if (!/^\d+(\.\d{1,3})?$/.test(raw)) return { ok: false, message: `${colour ? `${colour}, ` : ""}size ${size}: type a number.` };
      const qty = Number(raw);
      if (qty > 0) cells.push({ size, colour, qty });
    }
  }
  if (cells.length === 0) return { ok: false, message: "Type how many you bought in at least one box." };
  return { ok: true, cells };
}
