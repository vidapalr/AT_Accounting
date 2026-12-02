import "server-only";

import { randomBytes } from "node:crypto";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { shopBaseUrl } from "@/lib/shop-url";
import { normalizePhone, whatsappLink } from "@/lib/whatsapp/core";
import { autoSendSettings } from "@/lib/wa-auto";
import { sendWhatsAppTemplate, sendWhatsAppTextDetailed } from "@/lib/bot/send";
import { explainWhatsAppError, maskPhone } from "@/lib/bot/wa-errors";
import { getBrand } from "@/lib/brand";
import { inr2 as inr } from "@/lib/format";

type Row = RowDataPacket & Record<string, string | number | null>;

export type BillSendResult = { url?: string; sent?: boolean; note?: string; error?: string };

/** The private link token of a bill, made once. */
export async function shareToken(businessId: number, saleId: number, userId: number | null): Promise<string> {
  const read = async () =>
    (await db.execute<Row[]>(`SELECT token FROM acct_invoice_shares WHERE legal_business_id = ? AND sale_id = ?`, [businessId, saleId]))[0][0];
  const existing = await read();
  if (existing) return String(existing.token);
  await db.execute(
    `INSERT IGNORE INTO acct_invoice_shares (legal_business_id, sale_id, token, created_by) VALUES (?, ?, ?, ?)`,
    [businessId, saleId, randomBytes(16).toString("hex"), userId]
  );
  return String((await read())!.token);
}

/**
 * Send one bill (or estimate) to its customer on WhatsApp. With automatic sending on, it goes through the
 * WhatsApp service (approved template if set); otherwise, or if WhatsApp refuses, a tap-to-send link comes back.
 * `extraWhere` limits the bill to the person's division. `onlyAuto` (bills sent the moment they are saved) never
 * returns a link and does nothing unless automatic sending is on and the customer agreed to WhatsApp.
 */
export async function sendBillOnWhatsApp(
  businessId: number,
  userId: number | null,
  saleId: number,
  opts: { extraWhere?: { sql: string; params: unknown[] }; onlyAuto?: boolean } = {}
): Promise<BillSendResult> {
  const back = (m: string) => ({ error: m });
  if (!Number.isSafeInteger(saleId) || saleId <= 0) return back("That bill was not found.");
  const where = opts.extraWhere ?? { sql: "", params: [] };
  const [rows] = await db.execute<Row[]>(
    `SELECT s.id, s.invoice_no, s.status, s.is_estimate, s.estimate_no, s.customer_name, s.customer_phone, s.grand_total,
            c.whatsapp_opt_in,
            COALESCE((SELECT SUM(p.amount) FROM acct_sales_payments p
                       WHERE p.legal_business_id = s.legal_business_id AND p.sale_id = s.id AND p.status = 'RECORDED'), 0) AS paid
       FROM acct_sales_headers s
       LEFT JOIN acct_customers c ON c.id = s.customer_id AND c.legal_business_id = s.legal_business_id
      WHERE s.legal_business_id = ? AND s.id = ?${where.sql}`,
    [businessId, saleId, ...(where.params as (string | number)[])]
  );
  const s = rows[0];
  if (!s) return back("That bill was not found.");
  const isEstimate = Number(s.is_estimate) === 1 && s.status === "DRAFT";
  if (s.status !== "POSTED" && !isEstimate) return back("Confirm the sale before sending the bill.");
  const phone = normalizePhone(String(s.customer_phone ?? ""));
  if (!phone) return back("Add the customer's mobile number first.");
  const auto = await autoSendSettings(businessId);
  if (opts.onlyAuto && (!auto.on || isEstimate || Number(s.whatsapp_opt_in ?? 0) !== 1)) return {};

  const token = await shareToken(businessId, saleId, userId);
  await db.execute(
    `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json)
     VALUES (?, ?, 'BILL_SENT_WHATSAPP', 'SALE', ?, ?)`,
    [businessId, userId, saleId, JSON.stringify({ invoiceNo: s.invoice_no, onSave: Boolean(opts.onlyAuto) })]
  );

  const total = Number(s.grand_total);
  const shopName = (await getBrand(businessId)).shopName;
  const due = Math.max(0, total - Number(s.paid));
  const name = String(s.customer_name ?? "").trim();
  const link = `${shopBaseUrl()}/shop/bill/${token}`;
  const text = isEstimate
    ? `Hello${name ? ` ${name}` : ""}, thanks for visiting ${shopName}.\nYour estimate ${s.estimate_no ?? s.invoice_no}: ${inr(total)}. This is an estimate, not a bill.\nSee your estimate: ${link}`
    : `Hello${name ? ` ${name}` : ""}, thanks for shopping with ${shopName}.\nYour bill ${s.invoice_no}: ${inr(total)}${due > 0 ? ` (balance due ${inr(due)})` : " (paid in full)"}.\nSee your bill: ${link}`;
  if (!auto.on) return { url: whatsappLink(phone, text) };

  // The WhatsApp service: an approved template if one is set, otherwise plain text (only inside 24 hours of their last message).
  const to = `91${phone.replace(/\D/g, "").slice(-10)}`;
  const result = auto.template
    ? await sendWhatsAppTemplate(to, auto.template, auto.language, [name || "Customer", String(isEstimate ? s.estimate_no ?? s.invoice_no : s.invoice_no), inr(total), link])
    : await sendWhatsAppTextDetailed(to, text);
  await db.execute(
    `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json)
     VALUES (?, ?, 'BILL_AUTO_SEND', 'SALE', ?, ?)`,
    [businessId, userId, saleId, JSON.stringify({ ok: result.ok, code: result.code ?? null, template: auto.template || null, waId: result.id ?? null, to: maskPhone(to), reason: result.ok ? null : (result.reason ?? null), onSave: Boolean(opts.onlyAuto) })]
  );
  if (result.ok) return { sent: true };
  const note = `WhatsApp did not send it automatically (${result.reason ?? "unknown reason"}${result.code ? `, code ${result.code}` : ""}). ${explainWhatsAppError(result.code)} You can send it by hand instead.`.replace(/\s+/g, " ");
  return opts.onlyAuto ? { note } : { url: whatsappLink(phone, text), note };
}

/** The last automatic WhatsApp send of a bill: sent, refused (with the reason), or none yet. */
export async function lastAutoSend(businessId: number, saleId: number): Promise<{ ok: boolean; reason: string } | null> {
  const [rows] = await db.execute<Row[]>(
    `SELECT details_json FROM acct_audit_events WHERE legal_business_id = ? AND subject_type = 'SALE' AND subject_id = ? AND action = 'BILL_AUTO_SEND' ORDER BY id DESC LIMIT 1`,
    [businessId, saleId]
  );
  if (!rows[0]) return null;
  try {
    const d = typeof rows[0].details_json === "string" ? JSON.parse(rows[0].details_json) : rows[0].details_json;
    return { ok: Boolean(d?.ok), reason: String(d?.reason ?? "") };
  } catch {
    return null;
  }
}
