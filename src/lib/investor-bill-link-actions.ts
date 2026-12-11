"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";

import { db } from "@/lib/db";
import { requireGroupOwner } from "@/lib/auth";
import { audit } from "@/lib/audit";

type Row = RowDataPacket & Record<string, string | number | null>;
const PAGE = "/accounting/investment-accounts";

/**
 * Investor money by account > supplier bills paid from an investor's money: choose the agreement (and so the
 * branch) the money belongs to, or keep it as a temporary advance. The books do not change: such a payment is in
 * the books as the investor's money either way; the agreement decides which branch and which share it counts for
 * (Money in each place, statements). One bill, or every unlinked bill of that investor in the agreement's division
 * at once. Old and new go to the change history.
 */
export async function linkInvestorPaidBillsAction(form: FormData): Promise<void> {
  const user = await requireGroupOwner();
  const businessId = user.legal_business_id;
  const paymentId = Number(form.get("payment_id"));
  const partyId = Number(form.get("party_id"));
  const raw = String(form.get("agreement_id") ?? "");
  const agreementId = raw === "" || raw === "ADVANCE" ? null : Number(raw);
  const all = form.get("all") === "1";
  const back = (q: string): never => redirect(`${PAGE}?${q}#investor-bills`);
  if (agreementId !== null && (!Number.isSafeInteger(agreementId) || agreementId <= 0)) back(`error=${encodeURIComponent("Choose an agreement.")}`);
  if (all && agreementId === null) back(`error=${encodeURIComponent("Choose the agreement to link them to.")}`);

  const conn: PoolConnection = await db.getConnection();
  let q = "";
  try {
    await conn.beginTransaction();
    let ag: Row | undefined;
    if (agreementId !== null) {
      const [a] = await conn.execute<Row[]>(
        `SELECT id, agreement_no, party_id, division_id, branch_id, status FROM acct_funding_agreements WHERE legal_business_id = ? AND id = ?`,
        [businessId, agreementId]
      );
      ag = a[0];
      if (!ag) throw new Error("STOP:That agreement was not found.");
    }
    const [rows] = await conn.execute<Row[]>(
      `SELECT pp.id, pp.payment_no, pp.funding_party_id, pp.division_id, pp.funding_treatment, pp.funding_agreement_id, ph.purchase_no
         FROM acct_purchase_payments pp JOIN acct_purchase_headers ph ON ph.id = pp.purchase_id AND ph.legal_business_id = pp.legal_business_id
        WHERE pp.legal_business_id = ? AND pp.status = 'VERIFIED' AND pp.payment_source IN ('INVESTOR_BANK','INVESTOR_CASH')
          AND ${all ? "pp.funding_party_id = ? AND NOT (pp.funding_treatment = 'AGREEMENT' AND pp.funding_agreement_id IS NOT NULL)" : "pp.id = ?"}
        FOR UPDATE`,
      [businessId, all ? partyId : paymentId]
    );
    const fits = rows.filter((r) => !ag || ag.division_id === null || Number(ag.division_id) === Number(r.division_id));
    if (rows.length === 0) throw new Error(all ? "STOP:No unlinked bills for this investor." : "STOP:That payment was not found.");
    if (ag && rows.some((r) => Number(r.funding_party_id) !== Number(ag!.party_id))) throw new Error("STOP:That agreement belongs to another investor.");
    if (!all && fits.length === 0) throw new Error(`STOP:${ag?.agreement_no} is for another division than this bill.`);
    if (fits.length === 0) throw new Error(`STOP:None of the unlinked bills are in ${ag?.agreement_no}'s division.`);

    const treatment = agreementId === null ? "TEMPORARY_ADVANCE" : "AGREEMENT";
    for (const r of fits) {
      const before = { treatment: String(r.funding_treatment), agreementId: r.funding_agreement_id === null ? null : Number(r.funding_agreement_id) };
      if (before.treatment === treatment && before.agreementId === agreementId) continue;
      await conn.execute(
        `UPDATE acct_purchase_payments SET funding_treatment = ?, funding_agreement_id = ? WHERE legal_business_id = ? AND id = ?`,
        [treatment, agreementId, businessId, Number(r.id)]
      );
      await audit(conn, {
        businessId, userId: user.id, action: "purchase_payment.funding_link", subject: "purchase_payment", subjectId: Number(r.id),
        details: { paymentNo: r.payment_no, bill: r.purchase_no, before, after: { treatment, agreementId, agreementNo: ag?.agreement_no ?? null } },
      });
    }
    await conn.commit();
    const left = rows.length - fits.length;
    q = `linked=${encodeURIComponent(
      agreementId === null
        ? "Kept as a temporary advance (not part of an agreement)."
        : `${fits.length} bill payment(s) linked to ${ag?.agreement_no}.${left ? ` ${left} in another division were left as they were.` : ""}`
    )}`;
  } catch (e) {
    await conn.rollback().catch(() => {});
    const msg = e instanceof Error && e.message.startsWith("STOP:") ? e.message.slice(5) : null;
    if (!msg) throw e;
    q = `error=${encodeURIComponent(msg)}`;
  } finally {
    conn.release();
  }
  revalidatePath(PAGE);
  revalidatePath("/accounting/money-by-place");
  back(q);
}
