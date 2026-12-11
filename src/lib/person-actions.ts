"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireGroupOwner } from "@/lib/auth";
import { audit } from "@/lib/audit";

type Row = RowDataPacket & Record<string, string | number | null>;
const PAGE = "/accounting/money-by-place";

function back(partyId: number, q: string): never {
  redirect(`${PAGE}?tab=statement&person=p${partyId}&${q}#supplier`);
}

/**
 * Links a supplier to an investor when they are the same person. The two accounts stay separate in the books
 * (what we owe for bills; the money invested); the link puts both on one statement and lets payments to the
 * supplier go to the person's own bank accounts. Old and new link go to the change history.
 */
export async function linkSupplierToPersonAction(form: FormData): Promise<void> {
  const user = await requireGroupOwner();
  const businessId = user.legal_business_id;
  const partyId = Number(form.get("party_id"));
  const supplierId = Number(form.get("supplier_id"));
  const unlink = form.get("unlink") === "1";
  if (!Number.isSafeInteger(partyId) || partyId <= 0 || !Number.isSafeInteger(supplierId) || supplierId <= 0) redirect(`${PAGE}?tab=statement`);
  let q = "";
  try {
    const [p] = await db.execute<Row[]>(`SELECT full_name FROM acct_funding_parties WHERE legal_business_id = ? AND id = ?`, [businessId, partyId]);
    const [s] = await db.execute<Row[]>(`SELECT supplier_name, funding_party_id FROM acct_suppliers WHERE legal_business_id = ? AND id = ?`, [businessId, supplierId]);
    if (!p[0] || !s[0]) q = `error=${encodeURIComponent("Person or supplier not found.")}`;
    else if (!unlink && s[0].funding_party_id !== null && Number(s[0].funding_party_id) !== partyId) {
      q = `error=${encodeURIComponent(`${s[0].supplier_name} is already linked to another person. Unlink it there first.`)}`;
    } else if (unlink && Number(s[0].funding_party_id) !== partyId) {
      q = `error=${encodeURIComponent("That supplier is not linked to this person.")}`;
    } else {
      const before = s[0].funding_party_id === null ? null : Number(s[0].funding_party_id);
      const after = unlink ? null : partyId;
      if (before !== after) {
        await db.execute(`UPDATE acct_suppliers SET funding_party_id = ? WHERE legal_business_id = ? AND id = ?`, [after, businessId, supplierId]);
        await audit(db, {
          businessId, userId: user.id, action: unlink ? "supplier.unlink_person" : "supplier.link_person", subject: "supplier", subjectId: supplierId,
          details: { supplier: s[0].supplier_name, person: p[0].full_name, before: { fundingPartyId: before }, after: { fundingPartyId: after } },
        });
      }
      q = `saved=${encodeURIComponent(unlink ? `${s[0].supplier_name} is no longer linked.` : `${s[0].supplier_name} is linked to ${p[0].full_name}. Both accounts now show on this statement.`)}`;
    }
  } catch (e) {
    if ((e as { code?: string }).code === "ER_BAD_FIELD_ERROR") q = `error=${encodeURIComponent("Run migration file 130_person_links_paid_to.sql in phpMyAdmin first.")}`;
    else throw e;
  }
  revalidatePath(PAGE);
  back(partyId, q);
}
