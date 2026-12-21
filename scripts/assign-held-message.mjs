/**
 * Author: Ravi Shanker Vidapalapati
 * Created (21 Dec 2026, review D26-03): for the server operator only (needs the database login, not an app login).
 * Assigns one held WhatsApp message (sent to a number linked to no company) to the company it belongs to, once the
 * operator has checked that. It becomes FAILED for that company, so its owner sees it on "Incoming WhatsApp messages"
 * and can press Try again. Never done by the app itself: an unlinked message is shown to no company.
 *
 * Run: node scripts/assign-held-message.mjs list
 *      node scripts/assign-held-message.mjs <WhatsApp message id> <company id> --by "<your name>" --why "<reason>"
 * Change (21 Dec 2026, review D27, audit trail): the operator's name and reason are required and kept, with the
 * company's linked WhatsApp number at that moment. When the message came to a different number than the one linked to
 * that company, --number-differs is also required, as a deliberate confirmation. Before: who, why and the mapping were
 * not recorded.
 */
import nextEnv from "@next/env";
import mysql from "mysql2/promise";
import os from "node:os";

nextEnv.loadEnvConfig(process.cwd());

async function main() {
  const args = process.argv.slice(2);
  const [what, company] = args;
  const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? String(args[i + 1] ?? "").trim() : ""; };
  if (!what) throw new Error('Use: node scripts/assign-held-message.mjs list   or   <message id> <company id> --by "<your name>" --why "<reason>"');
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
    const by = flag("--by"), why = flag("--why");
    if (by.length < 2) throw new Error('Give your name: --by "<your name>". Nothing changed.');
    if (why.length < 5) throw new Error('Give the reason: --why "<reason>". Nothing changed.');
    await connection.beginTransaction();
    try {
      const [found] = await connection.execute("SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE", [companyId]);
      if (found.length !== 1) throw new Error(`No company ${companyId}. Nothing changed.`);
      const [msg] = await connection.execute(
        "SELECT phone_number_id FROM acct_whatsapp_inbox WHERE provider_message_id = ? AND legal_business_id IS NULL AND status = 'HELD' FOR UPDATE", [what]);
      if (msg.length !== 1) throw new Error("That message is not held (or does not exist). Nothing changed.");
      const [link] = await connection.execute(
        "SELECT setting_value FROM acct_business_settings WHERE legal_business_id = ? AND setting_key = 'wa_phone_number_id'", [companyId]);
      const linked = link[0]?.setting_value ?? null;
      const came = msg[0].phone_number_id ?? null;
      if (linked !== came && !args.includes("--number-differs")) {
        throw new Error(`The message came to WhatsApp number ${came ?? "(unknown)"}, but company ${companyId} is linked to ${linked ?? "no number"}. If you have checked it belongs to that company anyway, add --number-differs. Nothing changed.`);
      }
      const [r] = await connection.execute(
        "UPDATE acct_whatsapp_inbox SET legal_business_id = ?, status = 'FAILED', last_error = 'Assigned by the server operator after being held' WHERE provider_message_id = ? AND legal_business_id IS NULL AND status = 'HELD'",
        [companyId, what]);
      if (r.affectedRows !== 1) throw new Error("That message is not held (or does not exist). Nothing changed.");
      const record = { operator: by, reason: why, computerUser: os.userInfo().username, messageNumber: came, companyLinkedNumber: linked, numberDiffers: linked !== came };
      await connection.execute(
        "INSERT INTO acct_whatsapp_inbox_history (inbox_id, attempt, status, note, changed_by) SELECT id, attempts, 'FAILED', ?, NULL FROM acct_whatsapp_inbox WHERE provider_message_id = ?",
        [`assigned to company ${companyId} by the server operator ${by}: ${why}`.slice(0, 300), what]);
      await connection.execute(
        "INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, NULL, 'WHATSAPP_MESSAGE_ASSIGNED_BY_OPERATOR', 'WHATSAPP_MESSAGE', 0, ?)",
        [companyId, JSON.stringify({ providerId: what, ...record })]);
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
