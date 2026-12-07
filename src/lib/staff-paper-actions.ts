"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ResultSetHeader, RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { isMissingColumn, isMissingTable } from "@/lib/db-errors";
import { detectDocumentType, deleteStaffFile, MAX_DOCUMENT_SIZE, saveStaffFile } from "@/lib/document-storage";
import { aadhaarLast4, folderOf, isPaperKind, paperLabel } from "@/lib/staff-papers";
import { loadStaffLetter, type LetterQuery } from "@/lib/staff-letter-data";
import { paperToPdf } from "@/lib/paper-pdf";
import { letterPackToPdf } from "@/lib/letter-pack-pdf";
import { makeAcceptedCopy, sendStaffPaper } from "@/lib/letter-send";
import { getBrand } from "@/lib/brand";
import { markImageBytes, signDocument } from "@/lib/esign";
import { requestOrigin } from "@/lib/tenant";
import { monthWords } from "@/lib/payroll/payslip-message";

type Row = RowDataPacket & Record<string, string | number | null>;
const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();

function go(page: string, params: Record<string, string>): never {
  const q = new URLSearchParams(params).toString();
  redirect(q ? `${page}?${q}` : page);
}
const isRedirect = (e: unknown) => typeof e === "object" && e !== null && "digest" in e && String((e as { digest: unknown }).digest).startsWith("NEXT_REDIRECT");

/** Keeps one paper in a person's folder (Aadhaar, PAN, a letter, a pay slip...). */
export async function addStaffPaperAction(form: FormData): Promise<void> {
  const user = await requireAccess("salary");
  const id = Number(text(form, "employee_id"));
  const page = `/accounting/salaries/${id}`;
  const kind = text(form, "kind");
  const file = form.get("file");
  if (!isPaperKind(kind)) go(page, { tab: "papers", error: "Choose what the paper is." });
  if (!(file instanceof File) || file.size === 0) go(page, { tab: "papers", error: "Choose a file to keep (PDF, JPG or PNG)." });
  if (file.size > MAX_DOCUMENT_SIZE) go(page, { tab: "papers", error: "The file is larger than 5 MB. Take a smaller photo or scan." });
  const buffer = Buffer.from(await file.arrayBuffer());
  const mime = detectDocumentType(buffer);
  if (!mime) go(page, { tab: "papers", error: "Only a PDF, JPG or PNG can be kept." });

  const [owns] = await db.query<Row[]>(`SELECT id FROM acct_employees WHERE legal_business_id = ? AND id = ?`, [user.legal_business_id, id]);
  if (owns.length !== 1) go(page, { tab: "papers", error: "That person is not in this company." });

  const key = await saveStaffFile(user.legal_business_id, id, buffer, mime);
  try {
    await db.execute<ResultSetHeader>(
      `INSERT INTO acct_employee_documents (legal_business_id, employee_id, folder, kind, label, storage_key, mime_type, size_bytes, belongs_to, uploaded_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [user.legal_business_id, id, folderOf(kind), kind, text(form, "label").slice(0, 150) || null, key, mime, buffer.length,
       /^\d{4}-\d{2}(-\d{2})?$/.test(text(form, "belongs_to")) ? text(form, "belongs_to") : null, user.id]
    );
  } catch (error) {
    await deleteStaffFile(key).catch(() => {});
    if (isMissingTable(error)) go(page, { tab: "papers", error: "Run migration 093 in phpMyAdmin first." });
    throw error;
  }
  revalidatePath(page);
  go(page, { tab: "papers", saved: `${paperLabel(kind)} kept in this person's folder.` });
}

/** Takes a paper out of the folder: the row is marked removed and the file is deleted. */
export async function removeStaffPaperAction(form: FormData): Promise<void> {
  const user = await requireAccess("salary");
  const id = Number(text(form, "employee_id"));
  const page = `/accounting/salaries/${id}`;
  const paperId = Number(text(form, "paper_id"));
  const [rows] = await db.query<Row[]>(
    `SELECT storage_key, kind FROM acct_employee_documents
      WHERE legal_business_id = ? AND employee_id = ? AND id = ? AND status = 'ACTIVE'`,
    [user.legal_business_id, id, paperId]
  ).catch(() => [[] as Row[]]);
  if (rows.length !== 1) go(page, { tab: "papers", error: "That paper is not in this folder." });
  await db.query(`UPDATE acct_employee_documents SET status = 'REMOVED' WHERE legal_business_id = ? AND id = ?`, [user.legal_business_id, paperId]);
  await deleteStaffFile(String(rows[0].storage_key)).catch(() => {});
  revalidatePath(page);
  go(page, { tab: "papers", saved: `${paperLabel(String(rows[0].kind))} removed from the folder.` });
}

/** Aadhaar: only the last four digits are kept, so the number cannot be taken from the database. */
export async function saveAadhaarAction(form: FormData): Promise<void> {
  const user = await requireAccess("salary");
  const id = Number(text(form, "employee_id"));
  const page = `/accounting/salaries/${id}`;
  const typed = text(form, "aadhaar");
  const last4 = typed ? aadhaarLast4(typed) : "";
  if (typed && last4 === null) go(page, { tab: "papers", error: "An Aadhaar number is 12 digits." });
  try {
    await db.query(`UPDATE acct_employees SET aadhaar_last4 = ? WHERE legal_business_id = ? AND id = ?`, [last4 || null, user.legal_business_id, id]);
  } catch (error) {
    if (isRedirect(error)) throw error;
    if (!isMissingColumn(error)) throw error;
    go(page, { tab: "papers", error: "Run migration 093 in phpMyAdmin first." });
  }
  revalidatePath(page);
  go(page, { tab: "papers", saved: last4 ? `Aadhaar ending ${last4} saved. Keep the card itself in the folder below.` : "Aadhaar cleared." });
}

/** The kind of paper a letter is filed as. */
const LETTER_PAPER: Record<string, string> = {
  offer: "OFFER_LETTER",
  appointment: "APPOINTMENT_LETTER",
  part_time_appointment: "APPOINTMENT_LETTER",
  daily_wage_engagement: "ENGAGEMENT_LETTER",
  hourly_engagement: "ENGAGEMENT_LETTER",
  confirmation: "CONFIRMATION_LETTER",
  increment: "INCREMENT_LETTER",
  salary_certificate: "OTHER_OFFICIAL",
  resignation_acceptance: "RESIGNATION",
  relieving: "RELIEVING_LETTER",
  experience: "EXPERIENCE_LETTER",
  warning: "WARNING_LETTER",
};

/**
 * Makes the letter shown on screen into a PDF and keeps it in the person's folder, so the signed
 * paper and the app agree. The letter is built again from the same choices, never from the browser.
 */
export async function keepLetterAction(form: FormData): Promise<void> {
  const user = await requireAccess("salary");
  const id = Number(text(form, "employee_id"));
  const q: LetterQuery = {
    type: text(form, "type"), title: text(form, "title"), notice: text(form, "notice"), probation: text(form, "probation"),
    hours: text(form, "hours"), off: text(form, "off"), leaves: text(form, "leaves"), month: text(form, "month"),
    new_salary: text(form, "new_salary"), effective: text(form, "effective"), reason: text(form, "reason"),
  };
  const back = `/accounting/salaries/${id}/letters`;
  const query = Object.fromEntries(Object.entries(q).filter(([, v]) => v)) as Record<string, string>;
  const loaded = await loadStaffLetter(user.legal_business_id, id, q);
  if (!loaded || !loaded.pack) go(back, { ...query, error: "Choose a letter (a pay slip is kept from the Payroll page)." });

  const { ctx } = loaded;
  const pack = loaded.pack!;
  const brand = await getBrand(user.legal_business_id);
  // Kept under the readable subject, e.g. "Letter of appointment – Sales Executive".
  const letter = { heading: pack.subject };
  const kind = LETTER_PAPER[loaded.type] ?? "OTHER_OFFICIAL";
  // The folder entry first, so the letter's electronic signature and check code belong to it (owner, 5 Dec 2026).
  let docId: number;
  try {
    const [made] = await db.execute<ResultSetHeader>(
      `INSERT INTO acct_employee_documents (legal_business_id, employee_id, folder, kind, label, storage_key, mime_type, size_bytes, belongs_to, uploaded_by)
       VALUES (?, ?, 'OFFICIAL', ?, ?, '', 'application/pdf', 0, ?, ?)`,
      [user.legal_business_id, id, kind, letter.heading.slice(0, 150), ctx.letterDate.split("-").reverse().join("-"), user.id]
    );
    docId = made.insertId;
  } catch (error) {
    if (isMissingTable(error)) go(back, { ...query, error: "Run migration 093 in phpMyAdmin first." });
    throw error;
  }
  try {
    const mark = await signDocument({ businessId: user.legal_business_id, kind: "LETTER", docId: docId!, title: letter.heading, person: ctx.name, origin: await requestOrigin() });
    const pdf = await letterPackToPdf(pack, brand, loaded.address, mark);
    const key = await saveStaffFile(user.legal_business_id, id, pdf, "application/pdf");
    await db.execute(`UPDATE acct_employee_documents SET storage_key = ?, size_bytes = ? WHERE id = ? AND legal_business_id = ?`, [key, pdf.length, docId!, user.legal_business_id]);
  } catch (error) {
    await db.execute(`DELETE FROM acct_employee_documents WHERE id = ? AND legal_business_id = ? AND storage_key = ''`, [docId!, user.legal_business_id]).catch(() => {});
    throw error;
  }
  revalidatePath(`/accounting/salaries/${id}`);
  go(back, { ...query, saved: `${letter.heading} kept in ${ctx.name}'s folder.` });
}

/** Keeps the pay slip of one month in the person's folder as a PDF. */
export async function keepPayslipAction(form: FormData): Promise<void> {
  const user = await requireAccess("salary");
  const id = Number(text(form, "employee_id"));
  const month = text(form, "month");
  const back = `/accounting/salaries/${id}/letters`;
  const query: Record<string, string> = { type: "payslip", month };
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) go(back, { ...query, error: "Choose the month." });

  const [rows] = await db.query<Row[]>(
    `SELECT p.*, e.full_name, e.job_title, e.pan, e.uan, e.esi_number
       FROM acct_payslips p JOIN acct_employees e ON e.id = p.employee_id AND e.legal_business_id = p.legal_business_id
      WHERE p.legal_business_id = ? AND p.employee_id = ? AND p.salary_month = ?`,
    [user.legal_business_id, id, month]
  ).catch(() => [[] as Row[]]);
  if (rows.length !== 1) go(back, { ...query, error: "No pay slip for that month yet. Work it out on the Payroll page first." });
  const p = rows[0];

  const brand = await getBrand(user.legal_business_id);
  // A paid pay slip carries the owner's electronic signature and its check code (the same as on screen).
  const mark = String(p.status) === "PAID"
    ? await signDocument({ businessId: user.legal_business_id, kind: "PAYSLIP", docId: Number(p.id), title: `Salary for ${monthWords(month)}`, person: String(p.full_name), origin: await requestOrigin() })
    : null;
  const money = (v: unknown) => `₹${Number(v ?? 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const detail = JSON.parse(String(p.detail_json ?? "{}")) as { earnings?: Array<{ name: string; earned: number }>; notes?: string[] };
  const cuts: Array<[string, unknown]> = ([
    ["Provident fund (PF)", p.emp_pf], ["ESI", p.emp_esi], ["Professional tax", p.emp_pt],
    ["Income tax (TDS)", p.emp_tds], ["Advance taken back", p.advance_deducted],
  ] as Array<[string, unknown]>).filter(([, v]) => Number(v) > 0);

  const body = [
    `Name: ${String(p.full_name)}    Job: ${String(p.job_title ?? "—")}`,
    `Month: ${month}    Days paid: ${Number(p.paid_days)} of ${Number(p.days_in_month)}`,
    `PAN: ${String(p.pan ?? "—")}    UAN: ${String(p.uan ?? "—")}    ESI: ${String(p.esi_number ?? "—")}`,
    "---",
    "Earnings:",
    ...(detail.earnings ?? []).map((x) => `- ${x.name}: ${money(x.earned)}`),
    `Gross pay: ${money(p.gross)}`,
    "---",
    "Taken off:",
    ...(cuts.length ? cuts.map(([k, v]) => `- ${k}: ${money(v)}`) : ["- Nothing"]),
    `Net pay: ${money(p.net_pay)}`,
    ...(detail.notes?.length ? ["---", ...detail.notes.map((n) => `- ${n}`)] : []),
  ];
  const pdf = await paperToPdf({
    letterhead: [brand.groupName, brand.place, [brand.shopPhone, brand.email].filter(Boolean).join(" · ")].filter(Boolean),
    title: `PAY SLIP ${month}`,
    body,
    footer: [`Status: ${String(p.status) === "PAID" ? "Paid" : "Draft (not paid yet)"}`, "", `For ${brand.groupName}`],
    signature: mark ? {
      image: markImageBytes(mark),
      lines: [`${mark.name}${mark.title ? `, ${mark.title}` : ""}`, "Authorised signatory",
        `Signed electronically on ${mark.signedAt}. No ink signature is needed.${mark.code && mark.verifyUrl ? ` Check it is genuine: ${mark.code} at ${mark.verifyUrl.replace(/^https?:\/\//, "")}` : ""}`],
    } : undefined,
  });
  const key = await saveStaffFile(user.legal_business_id, id, pdf, "application/pdf");
  try {
    await db.execute(
      `INSERT INTO acct_employee_documents (legal_business_id, employee_id, folder, kind, label, storage_key, mime_type, size_bytes, belongs_to, uploaded_by)
       VALUES (?, ?, 'OFFICIAL', 'PAYSLIP', ?, ?, 'application/pdf', ?, ?, ?)`,
      [user.legal_business_id, id, `Pay slip ${month}`, key, pdf.length, month, user.id]
    );
  } catch (error) {
    await deleteStaffFile(key).catch(() => {});
    if (isMissingTable(error)) go(back, { ...query, error: "Run migration 093 in phpMyAdmin first." });
    throw error;
  }
  revalidatePath(`/accounting/salaries/${id}`);
  go(back, { ...query, saved: `Pay slip for ${month} kept in ${String(p.full_name)}'s folder.` });
}

/** Send a paper from the person's folder on WhatsApp (and email when saved); letters to accept get an I accept button. */
export async function sendStaffPaperAction(form: FormData): Promise<void> {
  const user = await requireAccess("salary");
  const employeeId = Number(text(form, "employee_id"));
  const paperId = Number(text(form, "paper_id"));
  const back = `/accounting/salaries/${employeeId}`;
  if (!Number.isSafeInteger(employeeId) || !Number.isSafeInteger(paperId) || employeeId <= 0 || paperId <= 0) redirect("/accounting/salaries");
  const r = await sendStaffPaper(user.legal_business_id, user.id, employeeId, paperId, { signedCopy: text(form, "signed_copy") === "1" });
  const words = [r.whatsapp.text, r.email?.text].filter(Boolean).join(" ");
  revalidatePath(back);
  redirect(`${back}?tab=papers&${r.whatsapp.ok ? "saved" : "error"}=${encodeURIComponent(words.slice(0, 400))}`);
}

/** Make again the accepted copy of a letter whose copy could not be made when the person accepted it. */
export async function remakeAcceptedCopyAction(form: FormData): Promise<void> {
  const user = await requireAccess("salary");
  const employeeId = Number(text(form, "employee_id"));
  const sendId = Number(text(form, "send_id"));
  const back = `/accounting/salaries/${employeeId}`;
  if (!Number.isSafeInteger(employeeId) || !Number.isSafeInteger(sendId) || employeeId <= 0 || sendId <= 0) redirect("/accounting/salaries");
  const [own] = await db.query<Row[]>(`SELECT id FROM acct_letter_sends WHERE legal_business_id = ? AND id = ? AND employee_id = ?`, [user.legal_business_id, sendId, employeeId]);
  if (!own[0]) go(back, { tab: "papers", error: "That letter was not found." });
  // Made again when asked (for example after saving the signature): the earlier copy is replaced.
  const r = await makeAcceptedCopy(user.legal_business_id, sendId, { replace: text(form, "replace") === "1" });
  revalidatePath(back);
  go(back, r.ok
    ? { tab: "papers", saved: r.signed === false ? "Copy made, but without the company's signature: save it on Documents > Signature, then press Make the signed copy again." : "The signed copy is now in the folder. Press Send signed copy to send it to the employee." }
    : { tab: "papers", error: r.error ?? "The signed copy could not be made." });
}
