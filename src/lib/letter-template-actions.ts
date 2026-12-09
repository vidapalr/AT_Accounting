"use server";

import { audit } from "@/lib/audit";
import type { RowDataPacket as AuditRow } from "mysql2";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { DEFAULT_TEMPLATES, type TemplateLetterType } from "@/lib/staff-letters";
import { saveBusinessSettings } from "@/lib/business-settings";
import { LETTER_TEMPLATE_KEYS, PAYSLIP_TEMPLATE_KEYS } from "@/lib/letter-accept";

const PAGE = "/accounting/letter-templates";
const isType = (v: string): v is TemplateLetterType => Object.prototype.hasOwnProperty.call(DEFAULT_TEMPLATES, v);

/** Save the company's own wording for a letter. */
export async function saveLetterTemplateAction(form: FormData): Promise<void> {
  const user = await requireAccess("salary");
  const type = String(form.get("letter_type") ?? "");
  if (!isType(type)) redirect(`${PAGE}?result=invalid`);
  const heading = String(form.get("heading") ?? "").trim().slice(0, 120);
  const body = String(form.get("body") ?? "").replace(/\r\n/g, "\n").trim().slice(0, 20000);
  const needsAcceptance = form.get("needs_acceptance") === "1" ? 1 : 0;
  if (!heading || !body) redirect(`${PAGE}?type=${type}&result=empty`);
  // Document control: the wording it replaces is kept in the change log, so every earlier version can be read back.
  const [old] = await db.execute<AuditRow[]>(`SELECT heading, body, needs_acceptance FROM acct_letter_templates WHERE legal_business_id = ? AND letter_type = ?`, [user.legal_business_id, type]);
  await db.execute(
    `INSERT INTO acct_letter_templates (legal_business_id, letter_type, heading, body, needs_acceptance, updated_by)
     VALUES (?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE heading = VALUES(heading), body = VALUES(body), needs_acceptance = VALUES(needs_acceptance), updated_by = VALUES(updated_by)`,
    [user.legal_business_id, type, heading, body, needsAcceptance, user.id]
  );
  await audit(db, { businessId: user.legal_business_id, userId: user.id, action: "LETTER_TEMPLATE_SAVED", subject: "LETTER_TEMPLATE", subjectId: 0,
    details: { type, before: old[0] ? { heading: old[0].heading, body: old[0].body, needs_acceptance: Number(old[0].needs_acceptance) } : "standard wording", after: { heading, body, needs_acceptance: needsAcceptance } } });
  revalidatePath(PAGE);
  redirect(`${PAGE}?type=${type}&result=saved`);
}

/** Go back to the standard wording for a letter. */
export async function resetLetterTemplateAction(form: FormData): Promise<void> {
  const user = await requireAccess("salary");
  const type = String(form.get("letter_type") ?? "");
  if (!isType(type)) redirect(`${PAGE}?result=invalid`);
  const [old] = await db.execute<AuditRow[]>(`SELECT heading, body FROM acct_letter_templates WHERE legal_business_id = ? AND letter_type = ?`, [user.legal_business_id, type]);
  await db.execute(`DELETE FROM acct_letter_templates WHERE legal_business_id = ? AND letter_type = ?`, [user.legal_business_id, type]);
  if (old[0]) await audit(db, { businessId: user.legal_business_id, userId: user.id, action: "LETTER_TEMPLATE_RESET", subject: "LETTER_TEMPLATE", subjectId: 0, details: { type, before: { heading: old[0].heading, body: old[0].body } } });
  revalidatePath(PAGE);
  redirect(`${PAGE}?type=${type}&result=reset`);
}

/** Every letter back to the standard (corporate) wording: removes all of the company's own wording. */
export async function resetAllLetterTemplatesAction(): Promise<void> {
  const user = await requireAccess("salary");
  const [old] = await db.execute<AuditRow[]>(`SELECT letter_type, heading, body FROM acct_letter_templates WHERE legal_business_id = ?`, [user.legal_business_id]);
  await db.execute(`DELETE FROM acct_letter_templates WHERE legal_business_id = ?`, [user.legal_business_id]);
  await audit(db, { businessId: user.legal_business_id, userId: user.id, action: "LETTER_TEMPLATES_RESET", subject: "LETTER_TEMPLATE", subjectId: 0,
    details: { before: old.map((o) => ({ type: o.letter_type, heading: o.heading, body: o.body })) } });
  revalidatePath(PAGE);
  redirect(`${PAGE}?result=resetall`);
}

/** The approved WhatsApp template used to send letters (name and language as approved by Meta). */
export async function saveLetterWhatsAppTemplateAction(form: FormData): Promise<void> {
  const user = await requireAccess("salary");
  const name = String(form.get("template_name") ?? "").trim().toLowerCase();
  const language = String(form.get("template_language") ?? "").trim() || "en";
  if (name && !/^[a-z0-9_]{1,80}$/.test(name)) redirect(`${PAGE}?result=badtemplate#whatsapp`);
  if (!/^[a-z]{2}(_[A-Z]{2})?$/.test(language)) redirect(`${PAGE}?result=badtemplate#whatsapp`);
  // The same form sets the letter template or the payslip template (hidden field "kind").
  const keys = String(form.get("kind") ?? "") === "payslip" ? PAYSLIP_TEMPLATE_KEYS : LETTER_TEMPLATE_KEYS;
  await saveBusinessSettings(user.legal_business_id, { [keys.name]: name, [keys.language]: language }, user.id);
  revalidatePath(PAGE);
  redirect(`${PAGE}?result=template#whatsapp`);
}
