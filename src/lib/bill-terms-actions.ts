"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { requireGroupOwner } from "@/lib/auth";
import { cleanTerms, DEFAULT_TERMS } from "@/lib/bill-terms-text";
import { saveBusinessSettings } from "@/lib/business-settings";
import { audit } from "@/lib/audit";
import type { RowDataPacket } from "mysql2";

const PAGE = "/accounting/bill-terms";

export async function saveBillTermsAction(form: FormData) {
  const owner = await requireGroupOwner();
  const reset = form.get("reset") === "1";
  const body = reset ? DEFAULT_TERMS : cleanTerms(String(form.get("body") ?? ""));
  if (!body) redirect(`${PAGE}?error=${encodeURIComponent("Write at least one term, or press the reset button.")}`);
  let before: string | null = null;
  try {
    const [old] = await db.execute<RowDataPacket[]>(`SELECT body FROM acct_bill_terms WHERE legal_business_id = ?`, [owner.legal_business_id]);
    before = old[0] ? String(old[0].body) : null;
    await db.execute(
      `INSERT INTO acct_bill_terms (legal_business_id, body, updated_by) VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE body = VALUES(body), updated_by = VALUES(updated_by)`,
      [owner.legal_business_id, body, owner.id]);
  } catch {
    redirect(`${PAGE}?error=${encodeURIComponent("Not set up yet: run the database file 066_bill_terms first.")}`);
  }
  await saveBusinessSettings(owner.legal_business_id, { bill_terms_estimate: reset ? "" : cleanTerms(String(form.get("estimate_body") ?? "")) }, owner.id);
  // The printed terms are a controlled document: keep the old wording in the change log.
  if (before !== body) await audit(db, { businessId: owner.legal_business_id, userId: owner.id, action: "BILL_TERMS_CHANGED", subject: "BUSINESS", subjectId: owner.legal_business_id, details: { before, after: body, reset } });
  revalidatePath(PAGE);
  redirect(`${PAGE}?saved=${encodeURIComponent(reset ? "Terms put back to the standard two." : "Terms saved. They print on every new bill.")}`);
}
