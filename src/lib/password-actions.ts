"use server";

import { createHash } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import bcrypt from "bcryptjs";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { SESSION_COOKIE } from "@/lib/app-config";
import { passwordProblem } from "@/lib/staff-login-rules";

const PAGE = "/account/password";
const go = (kind: "saved" | "error", m: string): never => redirect(`${PAGE}?${kind}=${encodeURIComponent(m)}`);

/** Anyone signed in changes their own password: the old one first, the new one twice. Other devices are signed out. */
export async function changeOwnPasswordAction(form: FormData) {
  const user = await requireUser();
  const current = String(form.get("current") ?? "");
  const next = String(form.get("next") ?? "");
  const again = String(form.get("again") ?? "");
  const [rows] = await db.execute<RowDataPacket[]>(`SELECT password_hash FROM acct_app_users WHERE id = ? AND status = 'ACTIVE'`, [user.id]);
  if (!rows[0] || !(await bcrypt.compare(current, String(rows[0].password_hash)))) go("error", "The present password is not right.");
  const problem = passwordProblem(next, current);
  if (problem) go("error", problem);
  if (next !== again) go("error", "The two new passwords are not the same.");
  await db.execute(`UPDATE acct_app_users SET password_hash = ? WHERE id = ?`, [await bcrypt.hash(next, 12), user.id]);
  // Keep this device signed in; sign out every other one.
  const token = (await cookies()).get(SESSION_COOKIE)?.value ?? "";
  await db.execute(`DELETE FROM acct_sessions WHERE user_id = ? AND token_hash <> ?`, [user.id, createHash("sha256").update(token).digest("hex")]);
  await db.execute(
    `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, 'PASSWORD_CHANGED', 'USER', ?, '{}')`,
    [user.legal_business_id, user.id, user.id]);
  go("saved", "Password changed. Other phones and computers signed in as you have been signed out.");
}
