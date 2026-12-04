/**
 * Secret price code on stickers (owner's customer, 4 Dec 2026): the sticker shows letters instead of the price;
 * staff read it and tell the customer, and the scanner still brings the real price onto the bill.
 * The company chooses a 10-letter word with no letter twice; its letters stand for 1, 2, ... 9, 0.
 * Example with BLACKHORSE (B=1 L=2 A=3 C=4 K=5 H=6 O=7 R=8 S=9 E=0): Rs 165 -> "BHK", Rs 1,200 -> "BLEE". Pure.
 */

export const SUGGESTED_CODE_WORD = "BLACKHORSE";

/** A usable code word: exactly 10 different letters (upper-cased). Returns the clean word or null. */
export function cleanCodeWord(word: string): string | null {
  const w = word.trim().toUpperCase().replace(/\s+/g, "");
  if (!/^[A-Z]{10}$/.test(w)) return null;
  return new Set(w).size === 10 ? w : null;
}

/** Price in rupees (paise dropped by rounding) as code letters; null without a usable word. */
export function priceToCode(price: number, word: string): string | null {
  const w = cleanCodeWord(word);
  if (!w || !Number.isFinite(price) || price < 0) return null;
  return String(Math.round(price)).split("").map((d) => w[(Number(d) + 9) % 10]).join("");
}

/** Code letters back to rupees (for a staff member who forgets); null if a letter is not in the word. */
export function codeToPrice(code: string, word: string): number | null {
  const w = cleanCodeWord(word);
  const c = code.trim().toUpperCase();
  if (!w || !/^[A-Z]+$/.test(c)) return null;
  let digits = "";
  for (const ch of c) {
    const i = w.indexOf(ch);
    if (i < 0) return null;
    digits += String((i + 1) % 10);
  }
  return Number(digits);
}
