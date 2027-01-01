/**
 * Where a login may work (tracker 1.2; owner, 3-4 Dec 2026): the whole group, some divisions, or some branches.
 * The owner always sees everything. Rows of acct_user_scopes (migration 114) say what each login may see; an old
 * "Manager (one division)" login with no rows keeps its one division (scope_division_id).
 *
 * A record that belongs to a branch is visible when its branch is chosen or its whole division is.
 * A record with no branch (a warehouse, a group-office expense) is visible only when its whole division is chosen.
 */
export type WorkScope = { all: true } | { all: false; divisions: number[]; branches: Array<{ id: number; divisionId: number }> };
export type ScopedUser = { role?: string; scope_division_id?: number | null; scope?: WorkScope | null; viewingBranch?: boolean };

/** The scope of a login (the owner and anyone without rows: everything). */
export function scopeOf(user: ScopedUser): WorkScope {
  // A page narrowed to one branch (narrowToBranch) shows only that branch, for the owner too.
  if (user.viewingBranch && user.scope && !user.scope.all) return user.scope;
  if (user.role === "GROUP_OWNER") return { all: true };
  if (user.scope && !user.scope.all) return user.scope;
  const id = Number(user.scope_division_id);
  if (Number.isInteger(id) && id > 0) return { all: false, divisions: [id], branches: [] };
  return { all: true };
}

/** Scope from saved rows (division with branch null = whole division). */
export function scopeFromRows(rows: Array<{ division_id: unknown; branch_id: unknown }>): WorkScope {
  if (rows.length === 0) return { all: true };
  const divisions = [...new Set(rows.filter((r) => r.branch_id === null || r.branch_id === undefined).map((r) => Number(r.division_id)))];
  const branches = rows
    .filter((r) => r.branch_id !== null && r.branch_id !== undefined && !divisions.includes(Number(r.division_id)))
    .map((r) => ({ id: Number(r.branch_id), divisionId: Number(r.division_id) }));
  return { all: false, divisions, branches };
}

/** The single division of an old-style manager (kept for screens that still think in one division). */
export function scopeDivision(user: ScopedUser): number | null {
  const s = scopeOf(user);
  if (s.all) return null;
  const all = new Set([...s.divisions, ...s.branches.map((b) => b.divisionId)]);
  return all.size === 1 ? [...all][0] : null;
}

/** Divisions the login sees at least part of. Null = all. */
export function visibleDivisions(user: ScopedUser): number[] | null {
  const s = scopeOf(user);
  if (s.all) return null;
  return [...new Set([...s.divisions, ...s.branches.map((b) => b.divisionId)])];
}

/** Branch ids the login sees on their own (not through a whole division). Null = all. */
export function visibleBranchIds(user: ScopedUser): number[] | null {
  const s = scopeOf(user);
  return s.all ? null : s.branches.map((b) => b.id);
}

/** May this login work with a record of this division (seeing at least part of it)? */
export function canUseDivision(user: ScopedUser, divisionId: number | null | undefined): boolean {
  const v = visibleDivisions(user);
  return v === null || v.includes(Number(divisionId));
}

/** May this login work with a record of this division and branch (branch null = division-wide record)? */
export function canUseBranch(user: ScopedUser, divisionId: number | null | undefined, branchId: number | null | undefined): boolean {
  const s = scopeOf(user);
  if (s.all) return true;
  if (s.divisions.includes(Number(divisionId))) return true;
  return branchId !== null && branchId !== undefined && s.branches.some((b) => b.id === Number(branchId));
}

const list = (ids: number[]) => (ids.length ? ids.map(() => "?").join(",") : "NULL");

/** " AND division IN (…)" for records seen by division only. */
export function divisionSql(user: ScopedUser, column: string): { sql: string; params: number[] } {
  const v = visibleDivisions(user);
  return v === null ? { sql: "", params: [] } : { sql: ` AND ${column} IN (${list(v)})`, params: v };
}

/** " AND (division IN whole divisions OR branch IN chosen branches)" for records that have a branch. */
export function scopeSql(user: ScopedUser, divisionColumn: string, branchColumn: string): { sql: string; params: number[] } {
  const s = scopeOf(user);
  if (s.all) return { sql: "", params: [] };
  const b = s.branches.map((x) => x.id);
  return { sql: ` AND (${divisionColumn} IN (${list(s.divisions)}) OR ${branchColumn} IN (${list(b)}))`, params: [...s.divisions, ...b] };
}

/** Is this stock place in the login's scope (a warehouse needs the whole division)? */
export async function locationInScope(user: ScopedUser, businessId: number, locationId: number): Promise<boolean> {
  if (scopeOf(user).all) return true;
  const { db } = await import("@/lib/db");
  const [rows] = await db.execute<import("mysql2").RowDataPacket[]>(
    "SELECT division_id, branch_id FROM acct_inventory_locations WHERE legal_business_id = ? AND id = ?", [businessId, locationId]);
  return rows[0] !== undefined && canUseBranch(user, rows[0].division_id as number, rows[0].branch_id as number | null);
}

/** Is this cash drawer in the login's scope? */
export async function cashAccountInScope(user: ScopedUser, businessId: number, cashAccountId: number): Promise<boolean> {
  if (scopeOf(user).all) return true;
  const { db } = await import("@/lib/db");
  const [rows] = await db.execute<import("mysql2").RowDataPacket[]>(
    "SELECT division_id, branch_id FROM acct_cash_accounts WHERE legal_business_id = ? AND id = ?", [businessId, cashAccountId]);
  return rows[0] !== undefined && canUseBranch(user, rows[0].division_id as number, rows[0].branch_id as number | null);
}

/**
 * Rows to save from the "Where they work" form: "ALL" (no rows), or ticked whole divisions ("d:<id>") and branches
 * ("b:<id>"). A branch inside a ticked whole division is left out (the division already covers it). Unknown ids are
 * dropped. Returns null when nothing usable was ticked.
 */
export function scopeRowsFromChoice(
  choice: "ALL" | "CHOSEN", ticked: string[], branches: Array<{ id: number; divisionId: number }>, divisionIds: number[]
): Array<{ divisionId: number; branchId: number | null }> | null {
  if (choice === "ALL") return [];
  const whole = new Set(ticked.map((t) => t.match(/^d:(\d+)$/)?.[1]).filter(Boolean).map(Number).filter((d) => divisionIds.includes(d)));
  const rows: Array<{ divisionId: number; branchId: number | null }> = [...whole].map((d) => ({ divisionId: d, branchId: null }));
  for (const t of ticked) {
    const id = Number(t.match(/^b:(\d+)$/)?.[1]);
    const b = branches.find((x) => x.id === id);
    if (b && !whole.has(b.divisionId)) rows.push({ divisionId: b.divisionId, branchId: b.id });
  }
  return rows.length ? rows : null;
}

/**
 * For records with no branch (leads, deals, customer notes, service tickets): a branch login sees those it made
 * itself, or whose customer has a bill at one of its branches. Group-wide logins see all.
 */
export function customerScopeSql(user: ScopedUser & { id: number }, customerColumn: string, createdByColumn: string): { sql: string; params: number[] } {
  const s = scopeOf(user);
  if (s.all) return { sql: "", params: [] };
  const inner = scopeSql(user, "xh.division_id", "xh.branch_id");
  return {
    sql: ` AND (${createdByColumn} = ? OR EXISTS (SELECT 1 FROM acct_sales_headers xh WHERE xh.legal_business_id = ? AND xh.customer_id = ${customerColumn} AND xh.status = 'POSTED'${inner.sql}))`,
    params: [user.id, Number((user as { legal_business_id?: number }).legal_business_id ?? 0), ...inner.params],
  };
}

/** Requests made by people: a branch login sees its own and those of people whose work places overlap its own. */
export function requesterScopeSql(user: ScopedUser & { id: number }, requesterColumn: string): { sql: string; params: number[] } {
  if (scopeOf(user).all) return { sql: "", params: [] };
  const people = scopeSql(user, "us.division_id", "us.branch_id");
  return {
    sql: ` AND (${requesterColumn} = ? OR EXISTS (SELECT 1 FROM acct_user_scopes us WHERE us.user_id = ${requesterColumn}${people.sql}))`,
    params: [user.id, ...people.params],
  };
}

/** The same login limited to one branch (for "show this branch only"); unchanged when that branch is not theirs. */
export function narrowToBranch<T extends ScopedUser>(user: T, branch: { id: number; divisionId: number } | null): T {
  if (!branch || !canUseBranch(user, branch.divisionId, branch.id)) return user;
  return { ...user, viewingBranch: true, scope: { all: false, divisions: [], branches: [{ id: branch.id, divisionId: branch.divisionId }] } };
}

/**
 * Items that belong to a login's branches: stock of them was ever at one of its places (received, moved, sold, counted).
 * Empty for group-wide logins. Catalogue pages use it so a branch sees its own items first.
 */
export function variantAtPlacesSql(user: ScopedUser, variantColumn: string): { sql: string; params: number[] } {
  if (scopeOf(user).all) return { sql: "", params: [] };
  const places = scopeSql(user, "xl.division_id", "xl.branch_id");
  return {
    sql: ` AND EXISTS (SELECT 1 FROM acct_stock_movements xm JOIN acct_inventory_locations xl ON xl.id = xm.location_id AND xl.legal_business_id = xm.legal_business_id WHERE xm.variant_id = ${variantColumn}${places.sql})`,
    params: places.params,
  };
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (1 Jan 2027, owner 1 Jan 19:45 "seperate urls for each division to the employees", migration 160): a login
 * at a division's own web address works only in that division. The whole group or the whole division: that division;
 * some of its branches: those branches; none of it: null (the login does not work at that address).
 */
export function lockToDivision(scope: WorkScope, divisionId: number): WorkScope | null {
  if (scope.all || scope.divisions.includes(divisionId)) return { all: false, divisions: [divisionId], branches: [] };
  const branches = scope.branches.filter((b) => b.divisionId === divisionId);
  return branches.length ? { all: false, divisions: [], branches } : null;
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (1 Jan 2027, owner 1 Jan 19:45, migration 160): a division's staff web address as typed: lower case, no
 * https:// or path; "" to remove it; null when it is not a web address.
 */
export function cleanHost(typed: string): string | null {
  const t = typed.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/:\d+$/, "");
  if (t === "") return "";
  return /^(?=.{4,190}$)[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(t) ? t : null;
}
