import "server-only";

import { businessSettings } from "@/lib/business-settings";
import { markupsFrom, roundStepFrom, type Markups } from "@/lib/pricing-rules";
import { cleanCodeWord } from "@/lib/price-code";

export const PRICE_SETTING_KEYS = { roundStep: "price_round_step", minMarkup: "price_min_markup_pct", maxMarkup: "price_max_markup_pct", stickerShows: "sticker_price_mode", codeWord: "price_code_word" } as const;

/** A company's markups and how it rounds worked-out prices, and what its stickers show (the price, or a secret code). */
export async function priceSettings(businessId: number): Promise<{ roundStep: number; markups: Markups; stickerShows: "PRICE" | "CODE"; codeWord: string | null }> {
  const s = await businessSettings(businessId, Object.values(PRICE_SETTING_KEYS)).catch(() => ({} as Record<string, string>));
  const codeWord = cleanCodeWord(s[PRICE_SETTING_KEYS.codeWord] ?? "");
  return {
    roundStep: roundStepFrom(s[PRICE_SETTING_KEYS.roundStep] ?? ""),
    markups: markupsFrom(s[PRICE_SETTING_KEYS.minMarkup] ?? "", s[PRICE_SETTING_KEYS.maxMarkup] ?? ""),
    stickerShows: s[PRICE_SETTING_KEYS.stickerShows] === "CODE" && codeWord ? "CODE" : "PRICE",
    codeWord,
  };
}
