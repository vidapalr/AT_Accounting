import "server-only";

import { cookies } from "next/headers";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { visibleDivisions, type WorkScope } from "@/lib/scope";

export const ACTIVE_DIVISION_COOKIE = "active_division";

export type DivisionOption = { id: number; name: string };

type ScopeUser = { legal_business_id: number; role?: string; scope_division_id?: number | null; scope?: WorkScope | null };

/** Divisions this person may work in: all, or those of their work scope (whole divisions and their branches' divisions). */
export async function divisionsFor(user: ScopeUser): Promise<DivisionOption[]> {
  const all = await listDivisions(user.legal_business_id);
  const visible = visibleDivisions(user);
  return visible === null ? all : all.filter((d) => visible.includes(d.id));
}

/** Divisions of a company (one when onlyDivisionId is given). */
export async function listDivisions(businessId: number, onlyDivisionId?: number | null): Promise<DivisionOption[]> {
  const [rows] = await db.execute<RowDataPacket[]>(
    `SELECT id, name FROM acct_divisions
      WHERE legal_business_id = ? AND status = 'ACTIVE'
      ORDER BY id`,
    [businessId]
  );
  const all = rows.map(r => ({ id: Number(r.id), name: String(r.name) }));
  // A Manager sees their own division only.
  return onlyDivisionId ? all.filter(d => d.id === onlyDivisionId) : all;
}

/**
 * The division the person is working in. It is the one they picked in the top
 * bar, otherwise the first division, so single-division use is unchanged.
 */
export async function getActiveDivisionId(user: ScopeUser): Promise<number> {
  const divisions = await divisionsFor(user);
  const jar = await cookies();
  const picked = Number(jar.get(ACTIVE_DIVISION_COOKIE)?.value);
  const match = divisions.find(d => d.id === picked);
  if (match) return match.id;
  if (divisions.length > 0) return divisions[0].id;
  throw new Error("No active division is set up.");
}

/** The active division with its name (for forms that show which division an entry goes to). */
export async function getActiveDivision(user: ScopeUser): Promise<DivisionOption> {
  const id = await getActiveDivisionId(user);
  const divisions = await divisionsFor(user);
  return divisions.find((d) => d.id === id) ?? { id, name: "" };
}

/** The division a branch belongs to, or null when the branch is not ours. */
export async function divisionOfBranch(
  businessId: number,
  branchId: number
): Promise<number | null> {
  const [rows] = await db.execute<RowDataPacket[]>(
    `SELECT division_id FROM acct_branches WHERE legal_business_id = ? AND id = ?`,
    [businessId, branchId]
  );
  return rows[0] ? Number(rows[0].division_id) : null;
}

/** What a division sells (clothing until migration 102 is run, or when not set). */
export async function divisionTrade(businessId: number, divisionId: number): Promise<string> {
  try {
    const [rows] = await db.execute<RowDataPacket[]>(`SELECT trade_type FROM acct_divisions WHERE legal_business_id = ? AND id = ?`, [businessId, divisionId]);
    return String(rows[0]?.trade_type ?? "CLOTHING");
  } catch {
    return "CLOTHING";
  }
}
