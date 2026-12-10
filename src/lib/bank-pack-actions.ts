"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { scopeOf } from "@/lib/scope";
import { inr, todayInIndia } from "@/lib/reports/money";
import { audit } from "@/lib/audit";
import { getBrand } from "@/lib/brand";
import { mailConfigured, sendMail } from "@/lib/mailer";
import { businessSettings, saveBusinessSettings } from "@/lib/business-settings";
import { drawingPower, monthRange, packChecks, packToJson, paiseToText, readTerms, rupeesToPaise, TERM_KEYS } from "@/lib/bank-pack-core";
import { loadMonthFigures } from "@/lib/bank-pack-data";
import { monthLabel, openSaved, packWorkbook } from "@/lib/bank-pack-copy";

type Row = RowDataPacket & Record<string, string | number | null>;

const PAGE = "/accounting/bank-pack";

function back(month: string, q: Record<string, string>): never {
  const p = new URLSearchParams({ month, ...q });
  redirect(`${PAGE}?${p}`);
}

/** Owner or accountant for the whole group: the pack speaks for the business to the bank. */
async function whoMay(month: string) {
  const user = await requireAccess("reports");
  if ((user.role !== "GROUP_OWNER" && user.role !== "ACCOUNTANT") || !scopeOf(user).all) back(month, { error: "Only the owner or the accountant (whole group) can do this." });
  return user;
}

const monthOf = (raw: FormDataEntryValue | null) => {
  const m = String(raw ?? "");
  return monthRange(m) ? m : todayInIndia().slice(0, 7);
};

/** Bank terms: OD limit, margins, day limit for debts. Saved as settings (old and new go to the change log). */
export async function saveBankTermsAction(formData: FormData) {
  const month = monthOf(formData.get("month"));
  const user = await whoMay(month);
  const limit = String(formData.get("bank_od_limit") ?? "").trim();
  if (limit !== "" && rupeesToPaise(limit) === null) back(month, { error: "OD limit must be an amount in rupees, like 25,00,000." });
  const num = (k: string, max: number, label: string) => {
    const s = String(formData.get(k) ?? "").replace(/[%\s]/g, "");
    const n = Number(s);
    if (s === "" || !Number.isFinite(n) || n < 0 || n > max) back(month, { error: `${label} must be a number from 0 to ${max}.` });
    return String(n);
  };
  const values = {
    bank_od_limit: limit === "" ? "" : paiseToText(rupeesToPaise(limit)!),
    bank_stock_margin_pct: num("bank_stock_margin_pct", 100, "Stock margin"),
    bank_debtor_margin_pct: num("bank_debtor_margin_pct", 100, "Debtors margin"),
    bank_debtor_days: String(Math.floor(Number(num("bank_debtor_days", 3650, "Days")))),
  };
  await saveBusinessSettings(user.legal_business_id, values, user.id);
  revalidatePath(PAGE);
  back(month, { result: "terms-saved" });
}

/**
 * Saves the month as the next numbered version (what goes to the bank). Worked out again here; refused when the
 * books do not balance or the month has not started. Two presses at once: the unique key stops a duplicate number
 * and the second press gets the next number.
 */
export async function saveBankPackAction(formData: FormData) {
  const month = monthOf(formData.get("month"));
  const user = await whoMay(month);
  const businessId = user.legal_business_id;
  const today = todayInIndia();
  const usedRaw = String(formData.get("od_used") ?? "").trim();
  const used = usedRaw === "" ? null : rupeesToPaise(usedRaw);
  if (usedRaw !== "" && used === null) back(month, { error: "OD used must be an amount in rupees from the bank statement, like 12,40,000." });
  const note = String(formData.get("note") ?? "").trim().slice(0, 500) || null;

  const terms = readTerms(await businessSettings(businessId, TERM_KEYS));
  if (monthRange(month)!.from > today) back(month, { error: "This month has not started yet." });
  const f = await loadMonthFigures(businessId, month, today, terms.debtorDays);
  if (!f) back(month, { error: "Choose a month." });
  const dp = drawingPower(f, terms, used);
  const errors = packChecks(f, dp, terms, today, inr).filter((x) => x.level === "error");
  if (errors.length) back(month, { error: errors[0].text });

  let id = 0;
  let version = 0;
  for (let attempt = 0; attempt < 3 && !id; attempt++) {
    try {
      const [rows] = await db.execute<Row[]>(
        `SELECT COALESCE(MAX(version), 0) AS v FROM acct_bank_packs WHERE legal_business_id = ? AND pack_month = ?`,
        [businessId, month]
      );
      version = Number(rows[0]?.v ?? 0) + 1;
      const [res] = await db.execute(
        `INSERT INTO acct_bank_packs (legal_business_id, pack_month, version, figures_json, note, created_by) VALUES (?, ?, ?, ?, ?, ?)`,
        [businessId, month, version, packToJson({ f, terms, used }), note, user.id]
      );
      id = Number((res as { insertId: number }).insertId);
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code === "ER_NO_SUCH_TABLE") back(month, { error: "Run migration file 128_bank_packs.sql in phpMyAdmin first; until then the pack can be seen but not saved." });
      if (code !== "ER_DUP_ENTRY") throw e;
    }
  }
  if (!id) back(month, { error: "Someone else saved this month at the same moment. Refresh and try again." });
  await audit(db, {
    businessId, userId: user.id, action: "bank_pack.save", subject: "bank_pack", subjectId: id,
    details: { month, version, note, sales: f.sales, closingStock: f.closingStock, drawingPower: dp.drawingPower, odUsed: used },
  });
  revalidatePath(PAGE);
  back(month, { pack: String(id), result: "saved" });
}

/** Emails a saved version with its Excel attached and records who sent it, to whom and when. */
export async function emailBankPackAction(formData: FormData) {
  const month = monthOf(formData.get("month"));
  const user = await whoMay(month);
  const businessId = user.legal_business_id;
  const id = Number(formData.get("pack"));
  const to = String(formData.get("to") ?? "").trim().slice(0, 200);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) back(month, { pack: String(id), error: "Type a correct email address." });
  if (!mailConfigured()) back(month, { pack: String(id), error: "Email is not set up on the server yet (SMTP settings in Hostinger). Download the Excel and send it from your own email." });
  const [rows] = await db.execute<Row[]>(
    `SELECT id, pack_month, version, figures_json, sent_to, DATE_FORMAT(sent_at, '%Y-%m-%d %H:%i') AS sent_at FROM acct_bank_packs
      WHERE legal_business_id = ? AND id = ? AND status = 'ACTIVE'`,
    [businessId, Number.isSafeInteger(id) ? id : 0]
  );
  const row = rows[0];
  const saved = row ? openSaved(String(row.figures_json)) : null;
  if (!row || !saved) back(month, { error: "That saved version was not found." });
  const brand = await getBrand(businessId);
  const buf = await packWorkbook({ brandName: brand.groupName, version: Number(row.version), ...saved });
  const label = monthLabel(String(row.pack_month));
  const ok = await sendMail(to, {
    subject: `${brand.groupName}: monthly statement for ${label} (version ${row.version})`,
    text: `Dear Sir/Madam,\n\nPlease find attached our monthly statement for ${label}: sales, purchases, stock at cost, profit, balance sheet and drawing power.\n\nSales: ${inr(saved.f.sales)}\nClosing stock (at cost): ${inr(saved.f.closingStock)}\nDrawing power: ${inr(saved.dp.drawingPower)}\n\nRegards,\n${user.full_name}\n${brand.groupName}`,
  }, [{ filename: `monthly-statement-${row.pack_month}-v${row.version}.xlsx`, content: buf, contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }]);
  if (!ok) back(month, { pack: String(id), error: "The email could not be sent. Check the address, or download the Excel and send it yourself." });
  await db.execute(
    `UPDATE acct_bank_packs SET sent_to = ?, sent_at = CURRENT_TIMESTAMP, sent_by = ? WHERE legal_business_id = ? AND id = ?`,
    [to, user.id, businessId, id]
  );
  await audit(db, {
    businessId, userId: user.id, action: "bank_pack.email", subject: "bank_pack", subjectId: id,
    details: { before: { sentTo: row.sent_to, sentAt: row.sent_at }, after: { sentTo: to }, version: Number(row.version) },
  });
  await saveBusinessSettings(businessId, { bank_manager_email: to }, user.id).catch(() => undefined);
  revalidatePath(PAGE);
  back(month, { pack: String(id), result: "sent" });
}
