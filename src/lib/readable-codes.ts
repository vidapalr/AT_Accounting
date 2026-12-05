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

/**
 * A branch's letters for paper numbers and codes, from its name (owner, 4 Dec 2026: "Srujana boutique" -> SB, not BR
 * from "BR-001"). Tries the first letters of the first two words, then of three words, then the first two letters, then
 * the first letter with each later letter; `taken` = letters other branches of the same division already use.
 */
export function branchLetters(name: string, taken: string[] = []): string {
  const used = new Set(taken.map((t) => t.toUpperCase()));
  const words = name.toUpperCase().split(/[^A-Z]+/).filter(Boolean);
  const all = words.join("");
  const tries: string[] = [];
  if (words.length >= 2) tries.push(words[0][0] + words[1][0]);
  if (words.length >= 3) tries.push(words[0][0] + words[1][0] + words[2][0]);
  if (all.length >= 2) tries.push(all.slice(0, 2));
  if (all.length < 2) tries.push("BR");
  for (let i = 1; i < all.length; i += 1) tries.push(all[0] + all[i]);
  for (let i = 1; i < all.length; i += 1) tries.push(all.slice(0, 2) + all[i]);
  const pick = tries.find((t) => t.length >= 2 && !used.has(t));
  if (pick) return pick;
  for (let n = 2; n < 100; n += 1) {
    const t = `${(all || "BR").slice(0, 2)}${n}`.replace(/[0-9]/g, (d) => "ABCDEFGHIJ"[Number(d)]);
    if (!used.has(t)) return t;
  }
  return (all || "BR").slice(0, 2);
}

/** Letters for every branch of one division, oldest branch first, so each keeps its letters when more are added. */
export function divisionBranchLetters(branches: Array<{ id: number; name: string; saved?: string | null }>): Map<number, string> {
  const out = new Map<number, string>();
  const taken: string[] = [];
  // Letters the owner chose come first, so no derived letters can take them.
  for (const b of branches) {
    const s = (b.saved ?? "").toUpperCase().replace(/[^A-Z]/g, "");
    if (s.length >= 2) { out.set(b.id, s.slice(0, 4)); taken.push(s.slice(0, 4)); }
  }
  for (const b of [...branches].sort((x, y) => x.id - y.id)) {
    if (out.has(b.id)) continue;
    const l = branchLetters(b.name, taken);
    out.set(b.id, l);
    taken.push(l);
  }
  return out;
}

/** The smallest free ledger code for a new cash drawer: 1001-1099 first (cash), then up to 1999. */
export function freeCashCode(used: string[]): string {
  const set = new Set(used);
  for (let n = 1001; n <= 1999; n += 1) if (!set.has(String(n))) return String(n);
  throw new Error("No free cash ledger code left between 1001 and 1999.");
}

/**
 * Letters for every division of a company (paper numbers, codes), oldest first: letters the owner saved, else the
 * first two letters of the name as before, else other letters when another division already has them
 * (owner, 5 Dec 2026: two divisions must never share letters).
 */
export function companyDivisionLetters(divisions: Array<{ id: number; name: string; saved?: string | null }>): Map<number, string> {
  const out = new Map<number, string>();
  const taken: string[] = [];
  for (const d of divisions) {
    const s = (d.saved ?? "").toUpperCase().replace(/[^A-Z]/g, "");
    if (s.length >= 2) { out.set(d.id, s.slice(0, 4)); taken.push(s.slice(0, 4)); }
  }
  for (const d of [...divisions].sort((x, y) => x.id - y.id)) {
    if (out.has(d.id)) continue;
    const plain = d.name.toUpperCase().replace(/[^A-Z]/g, "");
    const first = plain.length >= 2 ? plain.slice(0, 2) : "";
    const l = first && !taken.includes(first) ? first : branchLetters(d.name, taken);
    out.set(d.id, l);
    taken.push(l);
  }
  return out;
}
