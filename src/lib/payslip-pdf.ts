import "server-only";

import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { getBrand } from "@/lib/brand";
import { markImageBytes, signDocument } from "@/lib/esign";
import { paperToPdf } from "@/lib/paper-pdf";
import { monthWords } from "@/lib/payroll/payslip-message";
import { deleteStaffFile, saveStaffFile } from "@/lib/document-storage";
import { sendStaffPaper, type SendOutcome } from "@/lib/letter-send";

type Row = RowDataPacket & Record<string, string | number | null>;

/** The payslip row with what the PDF needs. */
export const PAYSLIP_PDF_SQL = `SELECT p.*, e.full_name, e.job_title, e.pan, e.uan, e.esi_number
       FROM acct_payslips p JOIN acct_employees e ON e.id = p.employee_id AND e.legal_business_id = p.legal_business_id`;

/** One month's pay slip as a PDF; a paid one carries the owner's electronic signature and check code. */
export async function payslipPdf(businessId: number, p: Row, origin: string): Promise<Buffer> {
  const user = { legal_business_id: businessId };
  const month = String(p.salary_month);
  const brand = await getBrand(user.legal_business_id);
  // A paid pay slip carries the owner's electronic signature and its check code (the same as on screen).
  const mark = String(p.status) === "PAID"
    ? await signDocument({ businessId: user.legal_business_id, kind: "PAYSLIP", docId: Number(p.id), title: `Salary for ${monthWords(month)}`, person: String(p.full_name), origin })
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
  return pdf;
}

/**
 * Sends a paid payslip to the employee as a PDF on WhatsApp (owner, 7 Dec 2026: no login needed to see it),
 * and keeps the same PDF in their folder (replacing an earlier copy of that month).
 */
export async function sendPayslipPdf(businessId: number, userId: number, payslipId: number, origin: string): Promise<SendOutcome & { month: string | null }> {
  const [rows] = await db.query<Row[]>(`${PAYSLIP_PDF_SQL} WHERE p.legal_business_id = ? AND p.id = ?`, [businessId, payslipId]);
  const p = rows[0];
  const no = (text: string, month: string | null = null) => ({ whatsapp: { ok: false, text }, email: null, month });
  if (!p) return no("That payslip was not found.");
  const month = String(p.salary_month);
  if (String(p.status) !== "PAID") return no("Send the payslip after the salary is paid.", month);
  const pdf = await payslipPdf(businessId, p, origin);
  const employeeId = Number(p.employee_id);
  const key = await saveStaffFile(businessId, employeeId, pdf, "application/pdf");
  let docId: number;
  try {
    const [ins] = await db.execute<RowDataPacket[] & { insertId?: number }>(
      `INSERT INTO acct_employee_documents (legal_business_id, employee_id, folder, kind, label, storage_key, mime_type, size_bytes, belongs_to, uploaded_by)
       VALUES (?, ?, 'OFFICIAL', 'PAYSLIP', ?, ?, 'application/pdf', ?, ?, ?)`,
      [businessId, employeeId, `Pay slip ${month}`, key, pdf.length, month, userId]
    );
    docId = Number((ins as unknown as { insertId: number }).insertId);
  } catch {
    await deleteStaffFile(key).catch(() => {});
    return no("The payslip could not be kept in the folder (run migration 093 in phpMyAdmin).", month);
  }
  // Only the newest copy of a month stays in the folder.
  await db.execute(
    `UPDATE acct_employee_documents SET status = 'REMOVED' WHERE legal_business_id = ? AND employee_id = ? AND kind = 'PAYSLIP' AND belongs_to = ? AND id <> ? AND status = 'ACTIVE'`,
    [businessId, employeeId, month, docId]
  ).catch(() => {});
  const sent = await sendStaffPaper(businessId, userId, employeeId, docId);
  await db.execute(
    `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, 'PAYSLIP_PDF_SENT', 'PAYSLIP', ?, ?)`,
    [businessId, userId, payslipId, JSON.stringify({ employeeId, month, whatsapp: sent.whatsapp.ok })]
  ).catch(() => {});
  return { ...sent, month };
}
