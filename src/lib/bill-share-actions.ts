"use server";

import { scopeSql } from "@/lib/scope";
import { requireAccess } from "@/lib/auth";
import { sendBillOnWhatsApp, type BillSendResult } from "@/lib/bill-send";

/** Sends the bill on WhatsApp (automatically when switched on), or gives back a tap-to-send link that the page opens. */
export async function billWhatsAppLinkAction(saleId: number): Promise<BillSendResult> {
  const user = await requireAccess("sales");
  return sendBillOnWhatsApp(user.legal_business_id, user.id, saleId, { extraWhere: scopeSql(user, "s.division_id", "s.branch_id") });
}
