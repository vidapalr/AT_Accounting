import "server-only";

import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { scopeSql, type ScopedUser } from "@/lib/scope";

/**
 * For Home (tracker 3.17): how many batches at the places this login works in have expired but are still in stock,
 * and how many expire within 30 days. Zeros before database file 124 is run or when nothing has batches.
 */
export async function expiryAlert(user: ScopedUser & { legal_business_id: number }, today: string): Promise<{ expired: number; soon: number }> {
  const places = scopeSql(user, "l.division_id", "l.branch_id");
  try {
    const [rows] = await db.execute<RowDataPacket[]>(
      `SELECT COALESCE(SUM(t.expiry_date <= ?), 0) AS expired, COALESCE(SUM(t.expiry_date > ?), 0) AS soon
         FROM (SELECT b.id, l.id AS place, b.expiry_date
                 FROM acct_stock_movements m
                 JOIN acct_stock_batches b ON b.id = m.batch_id AND b.legal_business_id = m.legal_business_id
                 JOIN acct_inventory_locations l ON l.id = m.location_id AND l.legal_business_id = m.legal_business_id
                WHERE m.legal_business_id = ? AND b.expiry_date IS NOT NULL AND b.expiry_date <= DATE_ADD(?, INTERVAL 30 DAY)${places.sql}
                GROUP BY b.id, l.id, b.expiry_date
               HAVING SUM(m.quantity_change) > 0) t`,
      [today, today, user.legal_business_id, today, ...places.params]
    );
    return { expired: Number(rows[0]?.expired ?? 0), soon: Number(rows[0]?.soon ?? 0) };
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code === "ER_NO_SUCH_TABLE" || code === "ER_BAD_FIELD_ERROR") return { expired: 0, soon: 0 };
    throw e;
  }
}
