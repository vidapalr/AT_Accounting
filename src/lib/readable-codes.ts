/**
 * Readable codes (owner, 4 Dec 2026). Pure, so the phone app can use them too.
 *
 * Paper numbers: COMPANY_DIVISION_BRANCH_MMYY_SERIAL, with _P for purchases and _R for customer returns:
 *   ABG_AT_MR_1226_0009      sale bill 9 of December 2026 at branch MR
 *   ABG_AT_MR_1226_0012_P    purchase
 *   ABG_AT_MR_1226_0003_R    customer return
 * The serial starts again at 0001 each month (the month is in the number, so numbers never repeat).
 *
 * SKUs: item name, size, colour and the supplier's short code: Kurta, M, Red from Srujana Boutique -> KURTA-M-RED-SR.
 */

export type PaperKind = "SALE" | "PURCHASE" | "SALE_RETURN";
export const PAPER_SUFFIX: Record<PaperKind, string> = { SALE: "", PURCHASE: "P", SALE_RETURN: "R" };
export const SERIAL_WIDTH = 4;

/** 2026-12-04 -> "1226". */
export function monthCode(date: string): string {
  if (!/^\d{4}-\d{2}-\d{2}/.test(date)) throw new Error("A paper needs a date (YYYY-MM-DD).");
  return `${date.slice(5, 7)}${date.slice(2, 4)}`;
}

/** The part before the serial: ABG_AT_MR_1226. */
export function paperBase(company: string, division: string, branch: string, date: string): string {
  return `${company}_${division}_${branch}_${monthCode(date)}`;
}

/** The full number from its base and serial. */
export function paperNumber(base: string, serial: number, kind: PaperKind): string {
  const suffix = PAPER_SUFFIX[kind];
  return `${base}_${String(serial).padStart(SERIAL_WIDTH, "0")}${suffix ? `_${suffix}` : ""}`;
}

/** A database pattern (REGEXP) for numbers of this base and kind, to find the highest serial already used. */
export function paperPattern(base: string, kind: PaperKind): string {
  const suffix = PAPER_SUFFIX[kind];
  return `^${base}_[0-9]{${SERIAL_WIDTH}}${suffix ? `_${suffix}` : ""}$`;
}

const COLOURS: Record<string, string> = {
  BLACK: "BLK", WHITE: "WHT", RED: "RED", GREEN: "GRN", BLUE: "BLU", YELLOW: "YEL", PINK: "PNK", ORANGE: "ORG",
  PURPLE: "PUR", VIOLET: "VLT", GREY: "GRY", GRAY: "GRY", BROWN: "BRN", MAROON: "MRN", NAVY: "NVY", NAVYBLUE: "NVY",
  BEIGE: "BGE", GOLD: "GLD", GOLDEN: "GLD", SILVER: "SLV", CREAM: "CRM", MULTI: "MUL", MULTICOLOUR: "MUL", MULTICOLOR: "MUL",
  OLIVE: "OLV", PEACH: "PCH", MAGENTA: "MAG", TEAL: "TEL", SKYBLUE: "SKY", WINE: "WIN", RANI: "RAN", MUSTARD: "MUS",
};

const letters = (t: string) => t.toUpperCase().replace(/[^A-Z0-9]/g, "");

/**
 * Item name to at most 12 letters: one word as it is up to 8 (KURTA); more words: 4 letters of the first and 3 of each
 * next (Silk saree -> SILKSAR, Kanchi pattu saree -> KANCPATSAR), so similar names stay apart.
 */
export function namePart(name: string): string {
  const words = name.split(/\s+/).map(letters).filter(Boolean);
  if (words.length === 0) return "ITEM";
  if (words.length === 1) return words[0].slice(0, 8);
  return (words[0].slice(0, 4) + words.slice(1).map((w) => w.slice(0, 3)).join("")).slice(0, 12);
}

/** Colour to 3 letters (Red -> RED, Black -> BLK, Sky blue -> SKY); unknown colours use their first 3 letters. */
export function colourPart(colour: string): string {
  const c = letters(colour);
  if (!c) return "";
  return COLOURS[c] ?? c.slice(0, 3);
}

/** Size as written, letters and numbers only, at most 6 (Free size -> FREESI is cut to FREE when it starts so). */
export function sizePart(size: string): string {
  const s = letters(size);
  if (s.startsWith("FREE")) return "FREE";
  return s.slice(0, 6);
}

/** Supplier short code: the saved one (2 to 4 letters), else the first two letters of the name. */
export function supplierPart(name: string | null, saved: string | null): string {
  const s = letters(saved ?? "").replace(/[0-9]/g, "");
  if (s.length >= 2) return s.slice(0, 4);
  const n = letters(name ?? "").replace(/[0-9]/g, "");
  return n.length >= 2 ? n.slice(0, 2) : "";
}

/** KURTA-M-RED-SR (empty parts are left out). The caller adds -2, -3 … when it is already taken. */
export function skuBase(p: { name: string; size?: string | null; colour?: string | null; supplier?: string }): string {
  return [namePart(p.name), sizePart(p.size ?? ""), colourPart(p.colour ?? ""), p.supplier ?? ""].filter(Boolean).join("-").slice(0, 50);
}

/** The first free SKU: the base itself, or base-2, base-3 … given the SKUs already taken that start with it. */
export function freeSku(base: string, taken: string[]): string {
  const used = new Set(taken.map((t) => t.toUpperCase()));
  if (!used.has(base)) return base;
  for (let i = 2; i < 10000; i += 1) if (!used.has(`${base}-${i}`)) return `${base}-${i}`;
  throw new Error("No free SKU left for this item.");
}
