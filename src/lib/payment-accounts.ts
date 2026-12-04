import "server-only";

import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";

export type PaymentAccount = { value: string; label: string; kind: "CASH" | "BANK" };

/**
 * Cash drawers and business bank accounts that can pay out, as "CASH:id" / "BANK:id" choices; with
 * `investorBanks`, also investors' verified banks as "INVESTOR:id" (money the investor puts in).
 */
export async function paymentAccounts(businessId: number, opts: { investorBanks?: boolean } = {}): Promise<PaymentAccount[]> {
  const [cash] = await db.execute<RowDataPacket[]>(
    `SELECT id, cash_name FROM acct_cash_accounts WHERE legal_business_id = ? AND status = 'ACTIVE' ORDER BY cash_name`,
    [businessId]
  );
  const [banks] = await db.execute<RowDataPacket[]>(
    `SELECT id, bank_name, account_number_last4 FROM acct_bank_accounts
      WHERE legal_business_id = ? AND ownership_type = 'BUSINESS' AND status = 'ACTIVE'
        AND verification_status = 'VERIFIED' AND can_send = 1 ORDER BY bank_name`,
    [businessId]
  );
  const [investor] = opts.investorBanks ? await db.execute<RowDataPacket[]>(
    `SELECT b.id, b.bank_name, b.account_number_last4, p.full_name AS party_name FROM acct_bank_accounts b
       LEFT JOIN acct_funding_parties p ON p.id = b.funding_party_id AND p.legal_business_id = b.legal_business_id
      WHERE b.legal_business_id = ? AND b.ownership_type = 'INVESTOR' AND b.status = 'ACTIVE'
        AND b.verification_status = 'VERIFIED' AND b.can_send = 1 ORDER BY p.full_name, b.bank_name`,
    [businessId]
  ) : [[] as RowDataPacket[]];
  return [
    ...cash.map((c) => ({ value: `CASH:${c.id}`, label: `Cash: ${c.cash_name}`, kind: "CASH" as const })),
    ...banks.map((b) => ({ value: `BANK:${b.id}`, label: `Bank: ${b.bank_name}${b.account_number_last4 ? ` ••${b.account_number_last4}` : ""}`, kind: "BANK" as const })),
    ...investor.map((b) => ({ value: `INVESTOR:${b.id}`, label: `Investor's bank: ${b.party_name ?? "investor"}, ${b.bank_name}${b.account_number_last4 ? ` ••${b.account_number_last4}` : ""}`, kind: "BANK" as const })),
  ];
}
