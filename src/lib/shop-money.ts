import "server-only";

import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";

/**
 * Where a shop's money can come from when it pays a supplier or a cost itself (owner, 5 Dec 2026: no limit,
 * from the shop's cash or from investors' money): the branch's cash drawers, and the investors who fund
 * this branch (an active agreement on the branch, its division or the whole group) with their verified banks.
 */
import type { ShopInvestor, ShopMoney } from "@/lib/shop-money-core";

export * from "@/lib/shop-money-core";

export async function shopMoneySources(businessId: number, divisionId: number, branchId: number | null, onDate: string): Promise<ShopMoney> {
  const [drawers] = await db.execute<RowDataPacket[]>(
    `SELECT id, cash_name FROM acct_cash_accounts
      WHERE legal_business_id = ? AND status = 'ACTIVE' AND division_id <=> ? AND branch_id <=> ?
      ORDER BY cash_type, cash_name`,
    [businessId, divisionId, branchId]
  );
  // The most specific agreement wins: this branch, then the division, then the whole group.
  const [agreements] = await db.execute<RowDataPacket[]>(
    `SELECT a.id, a.agreement_no, a.party_id, p.full_name
       FROM acct_funding_agreements a
       JOIN acct_funding_parties p ON p.id = a.party_id AND p.legal_business_id = a.legal_business_id
      WHERE a.legal_business_id = ? AND a.status = 'ACTIVE'
        AND a.effective_from <= ? AND (a.effective_to IS NULL OR a.effective_to >= ?)
        AND ((a.branch_id <=> ? AND a.branch_id IS NOT NULL) OR (a.branch_id IS NULL AND a.division_id <=> ?) OR (a.branch_id IS NULL AND a.division_id IS NULL))
      ORDER BY (a.branch_id IS NOT NULL) DESC, (a.division_id IS NOT NULL) DESC, a.id`,
    [businessId, onDate, onDate, branchId, divisionId]
  );
  const byParty = new Map<number, ShopInvestor>();
  for (const a of agreements) {
    const partyId = Number(a.party_id);
    if (!byParty.has(partyId)) byParty.set(partyId, { partyId, name: String(a.full_name), agreementId: Number(a.id), agreementNo: String(a.agreement_no), banks: [] });
  }
  if (byParty.size > 0) {
    const ids = [...byParty.keys()];
    const [banks] = await db.execute<RowDataPacket[]>(
      `SELECT id, bank_name, account_number_last4, funding_party_id FROM acct_bank_accounts
        WHERE legal_business_id = ? AND ownership_type = 'INVESTOR' AND status = 'ACTIVE'
          AND verification_status = 'VERIFIED' AND can_send = 1 AND funding_party_id IN (${ids.map(() => "?").join(",")})
        ORDER BY bank_name`,
      [businessId, ...ids]
    );
    for (const b of banks) {
      byParty.get(Number(b.funding_party_id))?.banks.push({ id: Number(b.id), label: `${b.bank_name}${b.account_number_last4 ? ` ••${b.account_number_last4}` : ""}` });
    }
  }
  return { drawers: drawers.map((d) => ({ id: Number(d.id), name: String(d.cash_name) })), investors: [...byParty.values()] };
}

