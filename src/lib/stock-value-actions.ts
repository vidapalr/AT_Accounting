"use server";

import { requireAccess } from "@/lib/auth";
import { mailConfigured, sendMail } from "@/lib/mailer";
import { todayInIndia } from "@/lib/format";
import { saveBusinessSettings } from "@/lib/business-settings";
import { buildCopy, copyWorkbook, readCopyRequest } from "@/lib/stock-value-copy";

const BANK_EMAIL_KEY = "bank_manager_email";

/** Stock > Stock value: email the Excel copy (values chosen on screen) to the bank manager or anyone typed. */
export async function emailStockValueAction(payload: unknown, to: string): Promise<{ ok: boolean; message: string }> {
  const user = await requireAccess("reports");
  const email = String(to ?? "").trim().slice(0, 200);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, message: "Type a correct email address." };
  if (!mailConfigured()) return { ok: false, message: "Email is not set up on the server yet (SMTP settings in Hostinger). Download the Excel and send it from your own email." };
  const req = readCopyRequest(payload);
  if (!req) return { ok: false, message: "Something was wrong with the request. Refresh the page and try again." };
  const copy = await buildCopy(user, req);
  const day = todayInIndia();
  const buf = await copyWorkbook(copy, day);
  const lines = copy.columns.map((k) => `${copy.label(k)}: Rs ${(Number(k === "COST" ? copy.sum.cost : k === "LATEST" ? copy.sum.latest : k === "SELLING" ? copy.sum.selling : copy.sum.markup) / 100).toLocaleString("en-IN", { minimumFractionDigits: 2 })}`);
  const sent = await sendMail(email, {
    subject: `${copy.brand.groupName}: stock value as on ${day} (${copy.where})`,
    text: `Dear Sir/Madam,\n\nPlease find attached our stock value list as on ${day} (${copy.where}).\n\n${lines.join("\n")}\n\nRegards,\n${user.full_name}\n${copy.brand.groupName}`,
  }, [{ filename: `stock-value-${day}.xlsx`, content: buf, contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }]);
  if (!sent) return { ok: false, message: "The email could not be sent. Check the address, or download the Excel and send it yourself." };
  if (req.forBank) await saveBusinessSettings(user.legal_business_id, { [BANK_EMAIL_KEY]: email }, user.id).catch(() => undefined);
  return { ok: true, message: `Sent to ${email}.` };
}
