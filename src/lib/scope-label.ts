import "server-only";

import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { scopeOf, type ScopedUser } from "@/lib/scope";

/** Where a login works, in plain words for the top bar ("Kapra Retail only"). Null for the whole group. */
export async function scopeLabel(user: ScopedUser & { legal_business_id: number }): Promise<string | null> {
  const s = scopeOf(user);
  if (s.all) return null;
  const names: string[] = [];
  try {
    if (s.branches.length) {
      const [b] = await db.query<RowDataPacket[]>(`SELECT branch_name FROM acct_branches WHERE legal_business_id = ? AND id IN (?) ORDER BY branch_name`, [user.legal_business_id, s.branches.map((x) => x.id)]);
      names.push(...b.map((r) => String(r.branch_name)));
    }
    if (s.divisions.length) {
      const [d] = await db.query<RowDataPacket[]>(`SELECT name FROM acct_divisions WHERE legal_business_id = ? AND id IN (?) ORDER BY name`, [user.legal_business_id, s.divisions]);
      names.push(...d.map((r) => `all of ${String(r.name)}`));
    }
  } catch { return null; }
  if (names.length === 0) return "no branch chosen yet";
  return `${names.join(", ")} only`;
}
