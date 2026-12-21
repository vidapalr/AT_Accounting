/**
 * Author: Ravi Shanker Vidapalapati
 * Created (21 Dec 2026, review D25-F01): gives one person a new password, for example the owner after a company
 * backup was restored (backups no longer carry sign-in secrets). It also removes that person's authenticator and
 * recovery codes, so they set the authenticator up again at the next sign-in, and ends their open sessions.
 *
 * Run (on a computer that can reach the database, with the same .env as the app):
 *   node scripts/reset-password.mjs owner@example.com
 * It asks for the new password twice and changes nothing unless exactly one active person has that email.
 */
import nextEnv from "@next/env";
import { pathToFileURL } from "node:url";
import mysql from "mysql2/promise";
import bcrypt from "bcryptjs";
import { password } from "@inquirer/prompts";

nextEnv.loadEnvConfig(process.cwd());

/**
 * Change (21 Dec 2026, review D26-01): the reset itself is exported, so the restore test runs exactly this. Gives the
 * person a new password, removes their authenticator and recovery codes and ends their sessions, in one transaction.
 */
export async function resetPassword(connection, email, newPassword) {
  const [people] = await connection.execute("SELECT id, full_name FROM acct_app_users WHERE email = ? AND status = 'ACTIVE'", [email]);
  if (people.length !== 1) throw new Error(`Expected one active person with ${email}, found ${people.length}. Nothing changed.`);
  const userId = people[0].id;
  await connection.beginTransaction();
  try {
    await connection.execute("UPDATE acct_app_users SET password_hash = ? WHERE id = ?", [await bcrypt.hash(newPassword, 12), userId]);
    for (const table of ["acct_user_totp", "acct_user_backup_codes", "acct_sessions"]) {
      // A table missing from an older database is not an error here: there is nothing of this person in it.
      await connection.execute(`DELETE FROM ${table} WHERE user_id = ?`, [userId]).catch((e) => { if (e.code !== "ER_NO_SUCH_TABLE") throw e; });
    }
    const [access] = await connection.execute("SELECT legal_business_id FROM acct_user_access WHERE user_id = ? LIMIT 1", [userId]);
    if (access[0]) {
      await connection.execute(
        "INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, 'PASSWORD_RESET', 'APP_USER', ?, ?)",
        [access[0].legal_business_id, userId, userId, JSON.stringify({ source: "reset-password script" })]);
    }
    await connection.commit();
  } catch (e) {
    await connection.rollback();
    throw e;
  }
  return { userId, name: people[0].full_name };
}

async function main() {
  const email = (process.argv[2] ?? "").trim().toLowerCase();
  if (!email.includes("@")) throw new Error("Give the person's email: node scripts/reset-password.mjs owner@example.com");
  for (const key of ["DB_HOST", "DB_DATABASE", "DB_USERNAME", "DB_PASSWORD"]) {
    if (!process.env[key]) throw new Error(`Missing configuration: ${key}`);
  }
  const connection = await mysql.createConnection({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), database: process.env.DB_DATABASE,
    user: process.env.DB_USERNAME, password: process.env.DB_PASSWORD,
  });
  try {
    const check = (value) => (value.length < 12 ? "Use at least 12 characters." : Buffer.byteLength(value, "utf8") > 72 ? "Password is too long." : true);
    const first = await password({ message: `New password for ${email}:`, mask: "*", validate: check });
    const again = await password({ message: "Type it again:", mask: "*" });
    if (first !== again) throw new Error("The two passwords are different. Nothing changed.");
    const done = await resetPassword(connection, email, first);
    console.log(`New password set for ${done.name}. Sign in, then set up the authenticator again.`);
  } finally {
    await connection.end();
  }
}

// Runs only when started from the command line, not when the restore test imports resetPassword.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error(e.message); process.exit(1); });
}
