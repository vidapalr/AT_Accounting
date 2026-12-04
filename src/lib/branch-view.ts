import "server-only";

import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { canUseBranch, narrowToBranch, scopeOf, type ScopedUser } from "@/lib/scope";

export type BranchChoice = { id: number; divisionId: number; name: string };

/**
 * Which branch a page shows (owner, 4 Dec 2026: a branch sees its own details first; another branch only when the
 * login works there too). `?branch=<id>` picks one of the login's branches; a login with one branch always sees it;
 * group-wide logins see everything until they pick one.
 */
export async function branchView<T extends ScopedUser & { legal_business_id: number }>(user: T, param: string | undefined): Promise<{
  viewer: T; branches: BranchChoice[]; selected: BranchChoice | null; wholeGroup: boolean;
}> {
  const [rows] = await db.execute<RowDataPacket[]>(
    `SELECT id, division_id, branch_name FROM acct_branches WHERE legal_business_id = ? AND status = 'ACTIVE' ORDER BY branch_name`, [user.legal_business_id]);
  const branches = rows
    .map((r) => ({ id: Number(r.id), divisionId: Number(r.division_id), name: String(r.branch_name) }))
    .filter((b) => canUseBranch(user, b.divisionId, b.id));
  const wanted = /^[1-9]\d*$/.test(param ?? "") ? branches.find((b) => b.id === Number(param)) ?? null : null;
  const selected = wanted ?? (!scopeOf(user).all && branches.length === 1 ? branches[0] : null);
  return { viewer: narrowToBranch(user, selected), branches, selected, wholeGroup: scopeOf(user).all };
}
