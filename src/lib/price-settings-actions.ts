"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireGroupWideChange } from "@/lib/auth";
import { saveBusinessSettings } from "@/lib/business-settings";
import { isMissingTable } from "@/lib/db-errors";
import { autoBand, averageCostPaise, markupProblem, ROUND_STEPS, roundUpPrice, rupeesText } from "@/lib/pricing-rules";
import { cleanCodeWord } from "@/lib/price-code";
import { PRICE_SETTING_KEYS } from "@/lib/price-settings";

const PRICES = "/accounting/products/selling-prices";
const STICKERS = "/accounting/products/stickers";

const toPaise = (v: unknown): bigint | null => (v === null || v === undefined || !(Number(v) > 0) ? null : BigInt(Math.round(Number(v) * 100)));

/**
 * How prices are worked out: minimum and maximum markup on cost (+1% handling) and the rounding step. With "all items
 * now", every item's minimum and maximum is worked out again from its average stock cost with these markups, and its
 * usual price is rounded up (an item with no stock keeps its prices, rounded). The new prices are written as the
 * item's own prices, so bills, stickers and stock moves use them. New stock always uses the new markups.
 */
export async function savePriceRulesAction(form: FormData) {
  const user = await requireGroupWideChange("products", PRICES);
  const biz = user.legal_business_id;
  const step = Number(form.get("round_step"));
  const minText = String(form.get("min_pct") ?? "").trim();
  const maxText = String(form.get("max_pct") ?? "").trim();
  const problem = markupProblem(minText, maxText);
  if (problem) redirect(`${PRICES}?result=markup&why=${encodeURIComponent(problem)}`);
  if (!(ROUND_STEPS as readonly number[]).includes(step)) redirect(`${PRICES}?result=invalid`);
  const markups = { minPct: Number(minText), maxPct: Number(maxText) };
  await saveBusinessSettings(biz, {
    [PRICE_SETTING_KEYS.roundStep]: String(step),
    [PRICE_SETTING_KEYS.minMarkup]: String(markups.minPct),
    [PRICE_SETTING_KEYS.maxMarkup]: String(markups.maxPct),
  }, user.id);
  let changed = 0;
  if (form.get("apply_all") === "1") {
    try {
      const [latest] = await db.execute<RowDataPacket[]>(
        `SELECT tl.variant_id, tl.min_selling_price AS mn, tl.max_selling_price AS mx, tl.suggested_selling_price AS sg
           FROM acct_stock_transfer_lines tl JOIN acct_stock_transfers t ON t.id = tl.transfer_id AND t.legal_business_id = tl.legal_business_id
          WHERE tl.legal_business_id = ? AND t.status = 'RECEIVED' ORDER BY t.received_at DESC, t.id DESC`, [biz]);
      const [own] = await db.execute<RowDataPacket[]>(
        `SELECT variant_id, min_price AS mn, max_price AS mx, suggested_price AS sg FROM acct_selling_prices WHERE legal_business_id = ?`, [biz]);
      // Average cost of what is in stock now, per item (all places together).
      const [costs] = await db.execute<RowDataPacket[]>(
        `SELECT variant_id, CAST(SUM(quantity_change) AS CHAR) AS qty,
                CAST(SUM(CASE WHEN quantity_change > 0 THEN total_cost ELSE -total_cost END) AS CHAR) AS value
           FROM acct_stock_movements WHERE legal_business_id = ? GROUP BY variant_id`, [biz]);
      const costOf = new Map<number, bigint>();
      for (const c of costs) {
        const paise = averageCostPaise(String(c.value), String(c.qty));
        if (paise) costOf.set(Number(c.variant_id), paise);
      }
      const current = new Map<number, { mn: bigint | null; mx: bigint | null; sg: bigint | null }>();
      for (const r of latest) if (!current.has(Number(r.variant_id))) current.set(Number(r.variant_id), { mn: toPaise(r.mn), mx: toPaise(r.mx), sg: toPaise(r.sg) });
      for (const r of own) {
        const base = current.get(Number(r.variant_id)) ?? { mn: null, mx: null, sg: null };
        current.set(Number(r.variant_id), { mn: toPaise(r.mn) ?? base.mn, mx: toPaise(r.mx) ?? base.mx, sg: toPaise(r.sg) ?? base.sg });
      }
      for (const id of costOf.keys()) if (!current.has(id)) current.set(id, { mn: null, mx: null, sg: null });
      const conn = await db.getConnection();
      try {
        await conn.beginTransaction();
        for (const [variantId, p] of current) {
          const r = (x: bigint | null) => (x === null ? null : roundUpPrice(x, step));
          const cost = costOf.get(variantId);
          const band = cost ? autoBand(cost, step, markups) : null;
          const sg = r(p.sg);
          // Like at buying: the usual price always sits inside the band (the band widens to fit it).
          let mn = band ? band.min : r(p.mn);
          let mx = band ? band.max : r(p.mx);
          if (sg !== null && mn !== null && sg < mn) mn = sg;
          if (sg !== null && mx !== null && sg > mx) mx = sg;
          if (mn === p.mn && mx === p.mx && sg === p.sg) continue;
          await conn.execute(
            `INSERT INTO acct_selling_prices (legal_business_id, variant_id, min_price, max_price, suggested_price, updated_by) VALUES (?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE min_price = VALUES(min_price), max_price = VALUES(max_price), suggested_price = VALUES(suggested_price), updated_by = VALUES(updated_by)`,
            [biz, variantId, mn === null ? null : rupeesText(mn), mx === null ? null : rupeesText(mx), sg === null ? null : rupeesText(sg), user.id]);
          changed += 1;
        }
        await conn.execute(
          `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, 'PRICES_WORKED_OUT_AGAIN', 'BUSINESS', ?, ?)`,
          [biz, user.id, biz, JSON.stringify({ step, ...markups, items: changed })]);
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
  redirect(`${PRICES}?result=${changed > 0 ? `rounded-${changed}` : "rules-saved"}`);
}

/** Stickers show the price, or the secret code made from the company's 10-letter word. */
export async function saveStickerPriceAction(form: FormData) {
  const user = await requireGroupWideChange("products", "/accounting/products/stickers");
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
