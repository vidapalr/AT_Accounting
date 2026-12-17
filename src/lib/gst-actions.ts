"use server";

import { audit } from "@/lib/audit";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { db } from "@/lib/db";
import { requireAccess, requireGroupOwner, requireGroupWideChange } from "@/lib/auth";
import { GSTIN_PATTERN, GST_STATES, parseRate, validHsn } from "@/lib/gst";
import { isMissingColumn } from "@/lib/db-errors";
import { recordGstPaymentCore } from "@/lib/gst/payment-save";

const STATUSES = new Set(["NOT_REGISTERED", "REGULAR", "COMPOSITION"]);

/** Owner only. Saves the GST choices. Nothing on invoices changes yet. */
export async function saveGstSettingsAction(formData: FormData) {
  const user = await requireGroupOwner();
  const status = String(formData.get("status") ?? "");
  const gstin = String(formData.get("gstin") ?? "").trim().toUpperCase();
  const stateCode = String(formData.get("state_code") ?? "");
  // Selling prices always include GST (the tag price is what the customer pays).
  const inclusive = "1";
  const effective = String(formData.get("effective_date") ?? "");
  const compRate = String(formData.get("composition_rate") ?? "1").trim();

  const registered = status !== "NOT_REGISTERED";
  if (
    !STATUSES.has(status) ||
    (registered && !GSTIN_PATTERN.test(gstin)) ||
    (registered && gstin.slice(0, 2) !== stateCode) ||
    (stateCode !== "" && !GST_STATES.some(s => s.code === stateCode)) ||
    (registered && !/^\d{4}-\d{2}-\d{2}$/.test(effective)) ||
    !/^\d{1,2}(\.\d{1,2})?$/.test(compRate)
  ) {
    redirect("/accounting/gst-settings?result=invalid");
  }

  const values: Array<[string, string]> = [
    ["gst_status", status],
    ["gst_gstin", registered ? gstin : ""],
    ["gst_state_code", stateCode],
    ["gst_prices_inclusive", inclusive],
    ["gst_effective_date", registered ? effective : ""],
    ["gst_composition_rate", compRate],
  ];
  const [oldRows] = await db.query<import("mysql2").RowDataPacket[]>(
    `SELECT setting_key, setting_value FROM acct_business_settings WHERE legal_business_id = ? AND setting_key IN (?)`, [user.legal_business_id, values.map(([k]) => k)]);
  const before = Object.fromEntries(oldRows.map((r) => [String(r.setting_key), String(r.setting_value)]));
  const changed = values.filter(([k, v]) => (before[k] ?? "") !== v).map(([k, v]) => ({ setting: k, before: before[k] ?? null, after: v }));
  if (changed.length) await audit(db, { businessId: user.legal_business_id, userId: user.id, action: "GST_SETTINGS_CHANGED", subject: "BUSINESS", subjectId: user.legal_business_id, details: { changed } });
  for (const [key, value] of values) {
    await db.execute(
      `INSERT INTO acct_business_settings (legal_business_id, setting_key, setting_value, updated_by)
       VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value), updated_by = VALUES(updated_by)`,
      [user.legal_business_id, key, value, user.id]
    );
  }
  revalidatePath("/accounting/gst-settings");
  redirect("/accounting/gst-settings?result=saved");
}

/** Save HSN code, GST rate and the price rule (higher rate above a price per piece) for many products at once. */
export async function saveProductGstAction(formData: FormData) {
  const user = await requireGroupWideChange("products", "/accounting/products/gst");
  type Entry = { hsn?: string; rate?: string; high?: string; limit?: string };
  const updates = new Map<number, Entry>();

  for (const [key, raw] of formData.entries()) {
    const m = /^(hsn|rate|high|limit)_(\d+)$/.exec(key);
    if (!m) continue;
    const id = Number(m[2]);
    const entry = updates.get(id) ?? {};
    entry[m[1] as keyof Entry] = String(raw).trim();
    updates.set(id, entry);
  }

  const rows: Array<[string | null, string | null, string | null, string | null, number]> = [];
  for (const [id, { hsn = "", rate = "", high = "", limit = "" }] of updates) {
    const parsed = parseRate(rate);
    const parsedHigh = parseRate(high);
    const limitOk = limit === "" || /^\d{1,9}(\.\d{1,2})?$/.test(limit);
    // A price rule needs both the higher rate and the price.
    if (!validHsn(hsn) || !parsed.ok || !parsedHigh.ok || !limitOk || (high === "") !== (limit === "")) redirect("/accounting/products/gst?result=invalid");
    rows.push([hsn === "" ? null : hsn, parsed.rate, parsedHigh.rate, limit === "" ? null : limit, id]);
  }

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    for (const [hsn, rate, high, limit, id] of rows) {
      await conn.execute(
        `UPDATE acct_products SET hsn_code = ?, gst_rate = ? WHERE id = ? AND legal_business_id = ?`,
        [hsn, rate, id, user.legal_business_id]
      );
      await conn
        .execute(`UPDATE acct_products SET gst_rate_high = ?, gst_price_limit = ? WHERE id = ? AND legal_business_id = ?`, [high, limit, id, user.legal_business_id])
        .catch((e) => {
          if (!isMissingColumn(e)) throw e; // migration 090 not run: the price rule is kept for later
        });
    }
    await audit(conn, { businessId: user.legal_business_id, userId: user.id, action: "PRODUCT_GST_SAVED", subject: "BUSINESS", subjectId: user.legal_business_id });
    await conn.commit();
  } catch {
    await conn.rollback();
    redirect("/accounting/products/gst?result=failed");
  } finally {
    conn.release();
  }
  revalidatePath("/accounting/products/gst");
  redirect("/accounting/products/gst?result=saved");
}

/**
 * Garments and made-ups (HSN starting 61, 62 or 63): 5% up to Rs 2,500 a piece, 18% above.
 * Fills only products with such an HSN code; other products are left as they are.
 */
export async function applyGarmentRuleAction() {
  const user = await requireGroupWideChange("products", "/accounting/products/gst");
  try {
    await audit(db, { businessId: user.legal_business_id, userId: user.id, action: "GST_GARMENT_RULE_APPLIED", subject: "BUSINESS", subjectId: user.legal_business_id });
    await db.execute(
      `UPDATE acct_products SET gst_rate = 5, gst_rate_high = 18, gst_price_limit = 2500
        WHERE legal_business_id = ? AND (hsn_code LIKE '61%' OR hsn_code LIKE '62%' OR hsn_code LIKE '63%')`,
      [user.legal_business_id]
    );
  } catch (e) {
    if (isMissingColumn(e)) redirect("/accounting/products/gst?result=needs-090");
    throw e;
  }
  revalidatePath("/accounting/products/gst");
  redirect("/accounting/products/gst?result=garments");
}

const GST_PAGE = "/accounting/gst";

/**
 * Record the GST paid for a return period. The amounts are worked out again here from the period's
 * bills, purchases and expenses, so the books always match the return; only the date, the account,
 * the challan number and any interest or late fee are typed.
 */
export async function recordGstPaymentAction(formData: FormData) {
  const user = await requireAccess("tax");
  const ym = String(formData.get("ym") ?? "");
  const back = `${GST_PAGE}?ym=${encodeURIComponent(ym)}`;
  // Review D18 (17 Dec 2026): the save is recordGstPaymentCore (gst/payment-save.ts), tested on a real database.
  const r = await recordGstPaymentCore(user, formData);
  if (!r.ok) redirect(`${back}&error=${encodeURIComponent(r.message)}`);
  revalidatePath(GST_PAGE);
  redirect(`${back}&saved=${encodeURIComponent(r.message)}`);
}

/** Take back a GST payment entered by mistake (its journal is reversed by the ledger sync). */
export async function cancelGstPaymentAction(formData: FormData) {
  const user = await requireAccess("tax");
  const ym = String(formData.get("ym") ?? "");
  const id = Number(formData.get("id"));
  const [r] = await db.execute(`UPDATE acct_gst_payments SET status = 'CANCELLED' WHERE legal_business_id = ? AND id = ? AND status <> 'CANCELLED'`, [user.legal_business_id, id]);
  if (Number((r as { affectedRows?: number }).affectedRows ?? 0) > 0) {
    await audit(db, { businessId: user.legal_business_id, userId: user.id, action: "GST_PAYMENT_CANCELLED", subject: "GST_PAYMENT", subjectId: id });
  }
  revalidatePath(GST_PAGE);
  redirect(`${GST_PAGE}?ym=${encodeURIComponent(ym)}&saved=${encodeURIComponent("Payment removed.")}`);
}
