import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { payslipWhatsapp } from "@/lib/payslip-send";
import { requestOrigin } from "@/lib/tenant";
import { seeOther } from "@/lib/redirect";

/** Opens WhatsApp with the payslip message ready for the employee (tap-to-send), and notes who sent it. */
export async function GET(_request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return seeOther("/login");
  if (!canAccess(user, "salary")) return new NextResponse("Not allowed", { status: 403 });
  const { id } = await context.params;
  if (!/^[1-9]\d{0,12}$/.test(id)) return new NextResponse("Not found", { status: 404 });
  const out = await payslipWhatsapp(user.legal_business_id, Number(id), await requestOrigin());
  if ("problem" in out) {
    return seeOther(`/accounting/payroll${out.month ? `?month=${out.month}&` : "?"}error=${encodeURIComponent(out.problem)}`);
  }
  await db.execute(
    `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, 'PAYSLIP_WHATSAPP_OPENED', 'PAYSLIP', ?, ?)`,
    [user.legal_business_id, user.id, Number(id), JSON.stringify({ employeeId: out.employeeId, month: out.month })]).catch(() => {});
  return NextResponse.redirect(out.href, 303);
}
