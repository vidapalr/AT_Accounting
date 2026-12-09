import "server-only";

import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { partnerTermsOf } from "@/lib/partner-terms";

type Row = RowDataPacket & Record<string, string | number | null>;

export type FirstStockShare = { partyId: number; name: string; pct: string; amount: bigint; paidByPartner: bigint };

/**
 * A partner branch's first stock (owner, 8 Dec 2026): the partner pays the agreed share (e.g. 25%) of the first
 * stock bill received at the branch. Null when this bill is not the branch's first, or no partner agreement there
 * asks for a share. The amount is the share of the bill, less what the partner has already paid on it.
 */
export async function firstStockShare(businessId: number, purchaseId: number, branchId: number, billDuePaise: bigint): Promise<FirstStockShare | null> {
  const [first] = await db.execute<Row[]>(
    `SELECT MIN(p.id) AS first_id FROM acct_purchase_headers p
       JOIN acct_inventory_locations l ON l.id = p.receiving_location_id AND l.legal_business_id = p.legal_business_id
      WHERE p.legal_business_id = ? AND l.branch_id = ? AND p.status = 'POSTED'`, [businessId, branchId]);
  if (Number(first[0]?.first_id ?? 0) !== purchaseId) return null;
  const [rows] = await db.execute<Row[]>(
    `SELECT a.party_id, p.full_name, v.terms_json FROM acct_funding_agreements a
       JOIN acct_funding_parties p ON p.id = a.party_id AND p.legal_business_id = a.legal_business_id
       JOIN acct_agreement_versions v ON v.agreement_id = a.id AND v.legal_business_id = a.legal_business_id AND v.version_status = 'APPROVED'
      WHERE a.legal_business_id = ? AND a.branch_id = ? AND a.status = 'ACTIVE' AND a.funding_type = 'PROFIT_LINKED'
      ORDER BY a.id, v.version_no DESC`, [businessId, branchId]);
  for (const r of rows) {
    let terms: Record<string, unknown> = {};
    try { terms = typeof r.terms_json === "string" ? JSON.parse(r.terms_json) : (r.terms_json as unknown as Record<string, unknown>); } catch { continue; }
    const t = partnerTermsOf(terms);
    const pct = Number(t?.first_stock_share_pct ?? 0);
    if (!t || !(pct > 0)) continue;
    const share = (billDuePaise * BigInt(Math.round(pct * 100)) + 5000n) / 10000n;
    const [paid] = await db.execute<Row[]>(
      `SELECT CAST(COALESCE(SUM(amount), 0) AS CHAR) AS s FROM acct_purchase_payments
        WHERE legal_business_id = ? AND purchase_id = ? AND funding_party_id = ? AND status <> 'VOID'`, [businessId, purchaseId, Number(r.party_id)]);
    const paidByPartner = BigInt(Math.round(Number(paid[0]?.s ?? 0) * 100));
    return { partyId: Number(r.party_id), name: String(r.full_name), pct: t.first_stock_share_pct, amount: share > paidByPartner ? share - paidByPartner : 0n, paidByPartner };
  }
  return null;
}
