/**
 * Author: Ravi Shanker Vidapalapati
 * Created (21 Dec 2026, review D26-03): for the server operator only (needs the database login, not an app login).
 * Assigns one held WhatsApp message (sent to a number linked to no company) to the company it belongs to, once the
 * operator has checked that. It becomes FAILED for that company, so its owner sees it on "Incoming WhatsApp messages"
 * and can press Try again. Never done by the app itself: an unlinked message is shown to no company.
 *
 * Run: node scripts/assign-held-message.mjs list
 *      node scripts/assign-held-message.mjs <WhatsApp message id> <company id>
 */
import nextEnv from "@next/env";
import mysql from "mysql2/promise";

nextEnv.loadEnvConfig(process.cwd());

async function main() {
  const [what, company] = process.argv.slice(2);
  if (!what) throw new Error("Use: node scripts/assign-held-message.mjs list   or   <message id> <company id>");
  const connection = await mysql.createConnection({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), database: process.env.DB_DATABASE,
    user: process.env.DB_USERNAME, password: process.env.DB_PASSWORD,
  });
  try {
    if (what === "list") {
      const [rows] = await connection.execute(
        "SELECT provider_message_id, phone_number_id, from_phone, received_at, note FROM acct_whatsapp_inbox WHERE status = 'HELD' AND legal_business_id IS NULL ORDER BY id");
      console.table(rows);
      return;
    }
    const companyId = Number(company);
    if (!Number.isSafeInteger(companyId) || companyId <= 0) throw new Error("Give the company id as a number.");
    await connection.beginTransaction();
    try {
      const [found] = await connection.execute("SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE", [companyId]);
      if (found.length !== 1) throw new Error(`No company ${companyId}. Nothing changed.`);
      const [r] = await connection.execute(
        "UPDATE acct_whatsapp_inbox SET legal_business_id = ?, status = 'FAILED', last_error = 'Assigned by the server operator after being held' WHERE provider_message_id = ? AND legal_business_id IS NULL AND status = 'HELD'",
        [companyId, what]);
      if (r.affectedRows !== 1) throw new Error("That message is not held (or does not exist). Nothing changed.");
      await connection.execute(
        "INSERT INTO acct_whatsapp_inbox_history (inbox_id, attempt, status, note, changed_by) SELECT id, attempts, 'FAILED', ?, NULL FROM acct_whatsapp_inbox WHERE provider_message_id = ?",
        [`assigned to company ${companyId} by the server operator`, what]);
      await connection.commit();
    } catch (e) {
      await connection.rollback();
      throw e;
    }
    console.log(`Assigned to company ${companyId}. Its owner can now press Try again on "Incoming WhatsApp messages".`);
  } finally {
    await connection.end();
  }
}

main().catch((e) => { console.error(e.message); process.exit(1); });
