/**
 * Author: Ravi Shanker Vidapalapati
 * Created (20 Dec 2026, review D25: AI-02 / D25-04 and D25-09): every incoming WhatsApp message is recorded once by
 * WhatsApp's own message id, under the company it belongs to (migration 143).
 *  - claimMessage: the first delivery is "new" and is handled; a repeat delivery of the same id is "repeat" and is
 *    skipped (so it cannot make a second draft, punch or reply); a message whose company cannot be told is "held"
 *    (recorded with no company, never handled for a default company).
 *  - finishMessage: marks it DONE when handled. A message that failed part way stays RECEIVED, so it can be found.
 * Before migration 143 is run, claimMessage answers "no-inbox" and messages are handled as before.
 */
import "server-only";
import type { Pool, PoolConnection, ResultSetHeader } from "mysql2/promise";

import { isMissingTable } from "@/lib/db-errors";

type Queryable = Pick<Pool | PoolConnection, "execute">;
export type Claim = "new" | "repeat" | "held" | "no-inbox";

export async function claimMessage(db: Queryable, m: { businessId: number | null; providerId: string; phoneNumberId: string | null; from: string | null; note?: string }): Promise<Claim> {
  try {
    const [r] = await db.execute<ResultSetHeader>(
      `INSERT IGNORE INTO acct_whatsapp_inbox (provider_message_id, legal_business_id, phone_number_id, from_phone, status, note) VALUES (?, ?, ?, ?, ?, ?)`,
      [m.providerId.slice(0, 128), m.businessId, m.phoneNumberId?.slice(0, 64) ?? null, m.from?.replace(/\D/g, "").slice(-20) ?? null,
        m.businessId === null ? "HELD" : "RECEIVED", m.note?.slice(0, 300) ?? null]);
    if (r.affectedRows === 0) return "repeat";
    return m.businessId === null ? "held" : "new";
  } catch (e) {
    if (isMissingTable(e)) return "no-inbox";
    throw e;
  }
}

export async function finishMessage(db: Queryable, providerId: string): Promise<void> {
  await db.execute(`UPDATE acct_whatsapp_inbox SET status = 'DONE', done_at = NOW() WHERE provider_message_id = ? AND status = 'RECEIVED'`, [providerId.slice(0, 128)])
    .catch((e) => { if (!isMissingTable(e)) throw e; });
}

/**
 * The company a message belongs to: the one linked to the WhatsApp number it came to. When that link is missing or
 * could not be read, the default company is used only on a server with exactly one company; with more than one,
 * nobody's (null), so the message is held, never handled for the wrong company.
 */
export function companyForMessage(linked: number | null, lookupFailed: boolean, companies: number, fallback: number): number | null {
  if (linked !== null) return linked;
  if (lookupFailed) return null;
  return companies === 1 ? fallback : null;
}
