"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { saveBusinessSettings } from "@/lib/business-settings";
import { isMissingTable } from "@/lib/db-errors";
import { ROUND_STEPS, roundUpPrice, rupeesText } from "@/lib/pricing-rules";
import { cleanCodeWord } from "@/lib/price-code";
import { PRICE_SETTING_KEYS } from "@/lib/price-settings";

const PRICES = "/accounting/products/selling-prices";
const STICKERS = "/accounting/products/stickers";

const toPaise = (v: unknown): bigint | null => (v === null || v === undefined || !(Number(v) > 0) ? null : BigInt(Math.round(Number(v) * 100)));

/**
 * Worked-out prices (cost +30% / +100%) are rounded up to Rs 1, 5 or 10. With "round the prices already set", every
 * item's current minimum, usual and maximum price is rounded up too (items priced only by a stock move get their own
 * row, so the rounded price is what the bill and the sticker use).
 */
export async function savePriceRoundingAction(form: FormData) {
  const user = await requireAccess("products");
  const biz = user.legal_business_id;
  const step = Number(form.get("round_step"));
  if (!(ROUND_STEPS as readonly number[]).includes(step)) redirect(`${PRICES}?result=invalid`);
  await saveBusinessSettings(biz, { [PRICE_SETTING_KEYS.roundStep]: String(step) }, user.id);
  let changed = 0;
  if (form.get("round_existing") === "1" && step > 0) {
    try {
      const [latest] = await db.execute<RowDataPacket[]>(
        `SELECT tl.variant_id, tl.min_selling_price AS mn, tl.max_selling_price AS mx, tl.suggested_selling_price AS sg
           FROM acct_stock_transfer_lines tl JOIN acct_stock_transfers t ON t.id = tl.transfer_id AND t.legal_business_id = tl.legal_business_id
          WHERE tl.legal_business_id = ? AND t.status = 'RECEIVED' ORDER BY t.received_at DESC, t.id DESC`, [biz]);
      const [own] = await db.execute<RowDataPacket[]>(
        `SELECT variant_id, min_price AS mn, max_price AS mx, suggested_price AS sg FROM acct_selling_prices WHERE legal_business_id = ?`, [biz]);
      const current = new Map<number, { mn: bigint | null; mx: bigint | null; sg: bigint | null }>();
      for (const r of latest) if (!current.has(Number(r.variant_id))) current.set(Number(r.variant_id), { mn: toPaise(r.mn), mx: toPaise(r.mx), sg: toPaise(r.sg) });
      for (const r of own) {
        const base = current.get(Number(r.variant_id)) ?? { mn: null, mx: null, sg: null };
        current.set(Number(r.variant_id), { mn: toPaise(r.mn) ?? base.mn, mx: toPaise(r.mx) ?? base.mx, sg: toPaise(r.sg) ?? base.sg });
      }
      const conn = await db.getConnection();
      try {
        await conn.beginTransaction();
        for (const [variantId, p] of current) {
          const r = (x: bigint | null) => (x === null ? null : roundUpPrice(x, step));
          const mn = r(p.mn), mx = r(p.mx), sg = r(p.sg);
          if (mn === p.mn && mx === p.mx && sg === p.sg && own.some((o) => Number(o.variant_id) === variantId)) continue;
          await conn.execute(
            `INSERT INTO acct_selling_prices (legal_business_id, variant_id, min_price, max_price, suggested_price, updated_by) VALUES (?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE min_price = VALUES(min_price), max_price = VALUES(max_price), suggested_price = VALUES(suggested_price), updated_by = VALUES(updated_by)`,
            [biz, variantId, mn === null ? null : rupeesText(mn), mx === null ? null : rupeesText(mx), sg === null ? null : rupeesText(sg), user.id]);
          changed += 1;
        }
        await conn.execute(
          `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, 'PRICES_ROUNDED', 'BUSINESS', ?, ?)`,
          [biz, user.id, biz, JSON.stringify({ step, items: changed })]);
        await conn.commit();
      } catch (e) {
        await conn.rollback();
        throw e;
      } finally {
        conn.release();
      }
    } catch (e) {
      if (isMissingTable(e)) redirect(`${PRICES}?result=not-ready`);
      throw e;
    }
  }
  revalidatePath(PRICES);
  redirect(`${PRICES}?result=${changed > 0 ? `rounded-${changed}` : "rounding-saved"}`);
}

/** Stickers show the price, or the secret code made from the company's 10-letter word. */
export async function saveStickerPriceAction(form: FormData) {
  const user = await requireAccess("products");
  const shows = String(form.get("shows")) === "CODE" ? "CODE" : "PRICE";
  const raw = String(form.get("code_word") ?? "");
  const word = cleanCodeWord(raw);
  const back = String(form.get("back") ?? "").startsWith(STICKERS) ? String(form.get("back")) : STICKERS;
  const sep = back.includes("?") ? "&" : "?";
  if (shows === "CODE" && !word) redirect(`${back}${sep}error=${encodeURIComponent("The code word must be 10 letters with no letter twice, for example MAKEPROFIT.")}`);
  await saveBusinessSettings(user.legal_business_id, {
    [PRICE_SETTING_KEYS.stickerShows]: shows,
    ...(word ? { [PRICE_SETTING_KEYS.codeWord]: word } : {}),
  }, user.id);
  revalidatePath(STICKERS);
  redirect(`${back}${sep}saved=${encodeURIComponent(shows === "CODE" ? `Stickers now show the code (${word}) instead of the price. Scanning still brings the real price onto the bill.` : "Stickers now show the price.")}`);
}
