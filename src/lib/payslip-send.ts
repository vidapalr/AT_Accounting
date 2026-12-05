import "server-only";

import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { getBrand } from "@/lib/brand";
import { normalizePhone, whatsappLink } from "@/lib/whatsapp/core";
import { payslipMessage } from "@/lib/payroll/payslip-message";

/**
 * The tap-to-send WhatsApp address for one paid payslip (owner, 5 Dec 2026), to the number on the staff record.
 * Null with a plain reason when it cannot be sent (not paid yet, no number).
 */
export async function payslipWhatsapp(businessId: number, payslipId: number, origin: string): Promise<{ href: string; employeeId: number; month: string } | { problem: string; month: string | null }> {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT p.id, p.status, p.salary_month, p.paid_days, p.days_in_month, p.gross, p.emp_pf, p.emp_esi, p.emp_pt, p.emp_tds, p.advance_deducted, p.net_pay,
            DATE_FORMAT(p.paid_on, '%d %b %Y') AS paid_on, e.id AS employee_id, e.full_name, e.whatsapp_number, e.phone
       FROM acct_payslips p JOIN acct_employees e ON e.id = p.employee_id AND e.legal_business_id = p.legal_business_id
      WHERE p.legal_business_id = ? AND p.id = ?`, [businessId, payslipId]);
  const p = rows[0];
  if (!p) return { problem: "That payslip was not found.", month: null };
  const month = String(p.salary_month);
  if (p.status !== "PAID") return { problem: "Send the payslip after the salary is paid.", month };
  const phone = normalizePhone(String(p.whatsapp_number ?? "")) ?? normalizePhone(String(p.phone ?? ""));
  if (!phone) return { problem: `${p.full_name} has no WhatsApp or phone number on the staff record. Add it there, then send.`, month };
  const brand = await getBrand(businessId);
  const n = (k: string) => Number(p[k] ?? 0);
  const text = payslipMessage({
    name: String(p.full_name), month, company: brand.shopName || brand.groupName,
    paidDays: p.paid_days === null ? null : Number(p.paid_days), daysInMonth: p.days_in_month === null ? null : Number(p.days_in_month),
    gross: n("gross"), pf: n("emp_pf"), esi: n("emp_esi"), pt: n("emp_pt"), tds: n("emp_tds"), advance: n("advance_deducted"), net: n("net_pay"),
    paidOn: p.paid_on ? String(p.paid_on) : null, link: `${origin}/home/payslip/${payslipId}`,
  });
  return { href: whatsappLink(phone, text), employeeId: Number(p.employee_id), month };
}
