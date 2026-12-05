import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import PrintButton from "@/components/PrintButton";
import Letterhead from "@/components/Letterhead";
import PayslipView, { PAYSLIP_SELECT } from "@/components/PayslipView";

type Props = { params: Promise<{ id: string }> };

/** A person's own payslip (the link in the WhatsApp message). Only that person, after logging in, or staff managers. */
async function Content({ params }: Props) {
  await connection();
  const user = await requireUser();
  const { id } = await params;
  if (!/^[1-9]\d{0,12}$/.test(id)) notFound();
  const [rows] = await db.query<RowDataPacket[]>(
    `${PAYSLIP_SELECT} WHERE p.legal_business_id = ? AND p.id = ? AND p.status = 'PAID'${canAccess(user, "salary") ? "" : " AND e.user_id = ?"}`,
    canAccess(user, "salary") ? [user.legal_business_id, Number(id)] : [user.legal_business_id, Number(id), user.id]);
  const p = rows[0];
  if (!p) notFound();
  return (
    <main style={{ maxWidth: 794, margin: "0 auto", padding: 16 }}>
      <style>{`@media print { @page { size: A4 portrait; margin: 14mm; } }`}</style>
      <div className="no-print" style={{ display: "flex", gap: 8, marginBottom: 12, flexWrap: "wrap" }}>
        <Link className="btn-link" href="/home">← My home</Link>
        <PrintButton label="Print or save as PDF" />
      </div>
      <section data-print-sheet style={{ border: "1px solid #cbd5e1", padding: 16, background: "#fff", color: "#0f172a", overflowX: "auto" }}>
        <Letterhead />
        <PayslipView p={p} />
      </section>
    </main>
  );
}

export default function MyPayslipPage(props: Props) {
  return <Suspense fallback={<p style={{ padding: 16 }}>Loading your payslip…</p>}><Content {...props} /></Suspense>;
}
