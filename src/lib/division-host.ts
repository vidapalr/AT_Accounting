/**
 * Author: Ravi Shanker Vidapalapati
 * Created (1 Jan 2027, owner 1 Jan 19:45, migration 160): the division a web address belongs to
 * (chits.abhiraminc.com -> Abhiram Chits), read once per request. Null for a company address, an address not listed,
 * or before migration 160 (every address then works as today). Any other read failure stops the page.
 */
import "server-only";

import { cache } from "react";
import type { RowDataPacket } from "mysql2/promise";

import { db } from "@/lib/db";
import { isMissingColumn, isMissingTable } from "@/lib/db-errors";
import { requestHost } from "@/lib/tenant";

export type HostDivision = { id: number; name: string; trade: string; host: string };

export const hostDivision = cache(async (businessId: number): Promise<HostDivision | null> => {
  const host = await requestHost();
  if (!host) return null;
  try {
    const [rows] = await db.execute<RowDataPacket[]>(
      `SELECT d.id, d.name, d.trade_type FROM acct_business_hosts h
         JOIN acct_divisions d ON d.id = h.division_id AND d.legal_business_id = h.legal_business_id
        WHERE h.host = ? AND h.legal_business_id = ? AND h.status = 'ACTIVE' AND h.division_id IS NOT NULL LIMIT 1`, [host, businessId]);
    return rows[0] ? { id: Number(rows[0].id), name: String(rows[0].name), trade: String(rows[0].trade_type ?? "CLOTHING"), host } : null;
  } catch (e) {
    if (isMissingColumn(e) || isMissingTable(e)) return null;
    throw e;
  }
});
