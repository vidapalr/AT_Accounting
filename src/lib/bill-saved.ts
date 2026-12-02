import "server-only";

import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { autoSendSettings } from "@/lib/wa-auto";
import { lastAutoSend } from "@/lib/bill-send";

/**
 * What the counter needs to see right after a bill is confirmed: whether WhatsApp sent it by itself, and whether
 * the customer is still owed money from returned items (exchange bills).
 */
export async function billSavedInfo(businessId: number, saleId: number) {
  const autoSend = (await autoSendSettings(businessId)).on;
  let autoStatus: { ok: boolean; reason: string } | null = null;
  let customerAgreed = false;
  if (autoSend) {
    autoStatus = await lastAutoSend(businessId, saleId);
    const [agreed] = await db.execute<RowDataPacket[]>(
      `SELECT c.whatsapp_opt_in FROM acct_sales_headers s JOIN acct_customers c ON c.id = s.customer_id AND c.legal_business_id = s.legal_business_id WHERE s.legal_business_id = ? AND s.id = ?`,
      [businessId, saleId]
    );
    customerAgreed = Number(agreed[0]?.whatsapp_opt_in ?? 0) === 1;
  }
  const [owedRows] = await db.execute<RowDataPacket[]>(
    `SELECT r.id, r.return_no,
            r.refund_value - COALESCE((SELECT SUM(f.amount) FROM acct_sales_refunds f WHERE f.return_id = r.id AND f.status = 'RECORDED'), 0)
                           - COALESCE((SELECT SUM(p.amount) FROM acct_sales_payments p WHERE p.exchange_return_id = r.id AND p.status = 'RECORDED'), 0) AS owed
       FROM acct_sales_returns r
      WHERE r.legal_business_id = ? AND r.id IN (SELECT exchange_return_id FROM acct_sales_payments WHERE sale_id = ? AND exchange_return_id IS NOT NULL)`,
    [businessId, saleId]
  );
  const owed = owedRows[0] && Number(owedRows[0].owed) > 0.004 ? { amount: Number(owedRows[0].owed), returnNo: String(owedRows[0].return_no) } : null;
  return { autoSend, autoStatus, customerAgreed, owed };
}
