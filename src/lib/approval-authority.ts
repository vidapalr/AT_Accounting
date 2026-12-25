/**
 * Author: Ravi Shanker Vidapalapati
 * Created (25 Dec 2026, review D35-03 / D38 "approval rule race"): what an approval step reads inside its own locked
 * transaction, so the rule and the person's authority used are the ones in force at that moment, not the ones the
 * screen was opened with:
 * - the person's current role and access to approvals (they may have been changed or switched off meanwhile);
 * - the revision of the owner's approval design (the id of the last "approval design changed" history line, or none
 *   when the standard design was never changed), written into the step's history with the rule itself.
 * The access is read with a shared lock (a change being saved at the same moment is waited for, never half-seen); the
 * revision is read while the caller holds the company lock that every design save holds until it commits.
 * Any failure is passed on (the step stops and nothing changes); a missing column of an older database is handled.
 */
import "server-only";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";

import { canAccess, LOGIN_ROLES, type AccessLevel, type Feature } from "@/lib/access";
import { isMissingColumn, isMissingTable } from "@/lib/db-errors";
import type { WorkScope } from "@/lib/scope";

type Row = RowDataPacket & Record<string, unknown>;
type Conn = Pick<PoolConnection, "execute">;
export type Actor = { id: number; legal_business_id: number; role: string; scope?: WorkScope | null };

const ROLE_SQL = (custom: boolean) => `SELECT a.role${custom ? ", a.custom_access" : ""}
     FROM acct_app_users u JOIN acct_user_access a ON a.user_id = u.id
    WHERE u.id = ? AND u.status = 'ACTIVE' AND a.legal_business_id = ? AND a.division_id IS NULL
      AND a.role IN (${LOGIN_ROLES.map((r) => `'${r}'`).join(",")})
    ORDER BY FIELD(a.role, 'GROUP_OWNER', 'ACCOUNTANT', 'DIVISION_MANAGER', 'CASHIER', 'AUDITOR', 'INVESTOR')
    LIMIT 1 LOCK IN SHARE MODE`;

/**
 * The person's role now, if they may still change approvals in this company; null when they were switched off, moved
 * to another company, given another role than the one they signed in with, or no longer have "change" access.
 */
export async function currentAuthority(conn: Conn, actor: Actor, feature: Feature = "approval_requests"): Promise<string | null> {
  let rows: Row[];
  let custom = true;
  try {
    [rows] = await conn.execute<Row[]>(ROLE_SQL(true), [actor.id, actor.legal_business_id]);
  } catch (e) {
    if (!isMissingColumn(e)) throw e;
    custom = false; // before migration 108: no own access yet
    [rows] = await conn.execute<Row[]>(ROLE_SQL(false), [actor.id, actor.legal_business_id]);
  }
  const r = rows[0];
  if (!r || String(r.role) !== actor.role) return null;
  let access: Partial<Record<Feature, AccessLevel>> | null = null;
  if (custom && Number(r.custom_access ?? 0) === 1) {
    try {
      const [own] = await conn.execute<Row[]>(
        `SELECT feature, level FROM acct_user_permissions WHERE legal_business_id = ? AND user_id = ? LOCK IN SHARE MODE`,
        [actor.legal_business_id, actor.id]);
      access = Object.fromEntries(own.map((p) => [String(p.feature), String(p.level) as AccessLevel]));
    } catch (e) {
      if (!isMissingTable(e)) throw e;
      access = {};
    }
  }
  return canAccess({ role: actor.role, access, scope: actor.scope ?? null }, feature, "EDIT") ? actor.role : null;
}

/** The revision of the approval design: the id of its last change in the history, or null (never changed). */
export async function designRevision(conn: Conn, businessId: number): Promise<number | null> {
  const [rows] = await conn.execute<Row[]>(
    `SELECT MAX(id) AS rev FROM acct_audit_events WHERE legal_business_id = ? AND action = 'APPROVAL_DESIGN_CHANGED'`,
    [businessId]);
  return rows[0]?.rev == null ? null : Number(rows[0].rev);
}
