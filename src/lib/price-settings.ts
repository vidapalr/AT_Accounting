import "server-only";

import { businessSettings } from "@/lib/business-settings";
import { roundStepFrom } from "@/lib/pricing-rules";
import { cleanCodeWord } from "@/lib/price-code";

export const PRICE_SETTING_KEYS = { roundStep: "price_round_step", stickerShows: "sticker_price_mode", codeWord: "price_code_word" } as const;

/** How a company rounds worked-out prices, and what its stickers show (the price, or a secret code). */
export async function priceSettings(businessId: number): Promise<{ roundStep: number; stickerShows: "PRICE" | "CODE"; codeWord: string | null }> {
  const s = await businessSettings(businessId, Object.values(PRICE_SETTING_KEYS)).catch(() => ({} as Record<string, string>));
  const codeWord = cleanCodeWord(s[PRICE_SETTING_KEYS.codeWord] ?? "");
  return {
    roundStep: roundStepFrom(s[PRICE_SETTING_KEYS.roundStep] ?? ""),
    stickerShows: s[PRICE_SETTING_KEYS.stickerShows] === "CODE" && codeWord ? "CODE" : "PRICE",
    codeWord,
  };
}
