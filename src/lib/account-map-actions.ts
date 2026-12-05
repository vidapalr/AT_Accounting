"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireGroupOwner } from "@/lib/auth";
import { ACCOUNT_ROLES, buildCodeMap, mappingProblems, missingRoleAccounts, roleAccountKind } from "@/lib/ledger/account-roles";
import { loadCodeMap } from "@/lib/ledger/account-map";

const PAGE = "/accounting/account-mapping";

/**
 * Save which account each kind of posting goes to. Owner only. Every chosen account must exist and accept
 * postings, and no account may serve two roles. Already-posted journals are never changed.
 */
export async function saveAccountMapAction(form: FormData): Promise<void> {
  const user = await requireGroupOwner();
  const biz = user.legal_business_id;

  const [chart] = await db.execute<RowDataPacket[]>(
    `SELECT account_code FROM acct_chart_of_accounts WHERE legal_business_id = ? AND status = 'ACTIVE' AND is_posting_account = 1`,
    [biz]
  );
  const usable = new Set(chart.map((c) => String(c.account_code)));

  const rows: Array<{ role: string; code: string }> = [];
  for (const role of ACCOUNT_ROLES) {
    const code = String(form.get(`role_${role.key}`) ?? "").trim();
    if (!code || code === role.standardCode) continue;
    if (!usable.has(code)) redirect(`${PAGE}?result=unknown&code=${encodeURIComponent(code)}`);
    rows.push({ role: role.key, code });
  }
  const problems = mappingProblems(buildCodeMap(rows));
  if (problems.length > 0) redirect(`${PAGE}?result=clash&detail=${encodeURIComponent(problems[0])}`);

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    await conn.execute(`DELETE FROM acct_account_map WHERE legal_business_id = ?`, [biz]);
    for (const r of rows) {
      await conn.execute(
        `INSERT INTO acct_account_map (legal_business_id, role_key, account_code, updated_by) VALUES (?, ?, ?, ?)`,
        [biz, r.role, r.code, user.id]
      );
    }
    await conn.execute(
      `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json)
       VALUES (?, ?, 'ACCOUNT_MAP_SAVED', 'ACCOUNT_MAP', 0, ?)`,
      [biz, user.id, JSON.stringify({ changed: rows })]
    );
    await conn.commit();
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
  revalidatePath(PAGE);
  redirect(`${PAGE}?result=saved`);
}

/**
 * Add every account the app posts to that is missing from the chart (standard code and plain name), so no kind of
 * entry waits for a missing account. Owner only; accounts already there are never changed.
 */
export async function addMissingAccountsAction(): Promise<void> {
  const user = await requireGroupOwner();
  const biz = user.legal_business_id;
  const [chart] = await db.execute<RowDataPacket[]>(`SELECT account_code FROM acct_chart_of_accounts WHERE legal_business_id = ?`, [biz]);
  const missing = missingRoleAccounts(await loadCodeMap(db, biz), new Set(chart.map((c) => String(c.account_code))));
  let added = 0;
  for (const r of missing) {
    const kind = roleAccountKind(r.group);
    try {
      await db.execute(
        `INSERT INTO acct_chart_of_accounts (legal_business_id, account_code, account_name, account_type, account_subtype, normal_balance,
           parent_account_id, is_posting_account, is_system_account, requires_division, requires_branch, status, description, created_by)
         VALUES (?, ?, ?, ?, 'OPERATING', ?, NULL, 1, 1, 0, 0, 'ACTIVE', ?, ?)`,
        [biz, r.standardCode, r.label.slice(0, 150), kind.type, kind.normal, `Added by the app for: ${r.label}`, user.id]);
      added += 1;
    } catch (e) {
      if ((e as { code?: string }).code !== "ER_DUP_ENTRY") throw e;
    }
  }
  await db.execute(
    `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, 'MISSING_ACCOUNTS_ADDED', 'BUSINESS', ?, ?)`,
    [biz, user.id, biz, JSON.stringify({ added, codes: missing.map((m) => m.standardCode) })]).catch(() => {});
  revalidatePath(PAGE);
  redirect(`${PAGE}?result=added&code=${added}`);
}
