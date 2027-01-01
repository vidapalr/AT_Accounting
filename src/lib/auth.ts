
import { lockToDivision, scopeFromRows, scopeOf, type WorkScope } from "@/lib/scope";
import "server-only";

import { randomBytes, createHash } from "node:crypto";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import bcrypt from "bcryptjs";
import type { RowDataPacket } from "mysql2";
import { db } from "@/lib/db";
import { endSessionSafely, logSignIn } from "@/lib/sign-in-log";
import { canAccess, DIVISION_FEATURES, homePath, LOGIN_ROLES, type AccessLevel, type Feature } from "@/lib/access";
import { hostDivision } from "@/lib/division-host";
import { isMissingColumn, isMissingTable } from "@/lib/db-errors";
import { loginId } from "@/lib/staff-login-rules";
import { currentBusinessId } from "@/lib/tenant";
import { SESSION_COOKIE } from "@/lib/app-config";
import { showsAllBranches, tabBranch, type TabBranch } from "@/lib/branch-tabs-core";

const COOKIE_NAME = SESSION_COOKIE;
const SESSION_HOURS = 8;

interface UserRow extends RowDataPacket {
  id: number;
  full_name: string;
  email: string;
  password_hash: string;
  status: string;
}

interface SessionUser extends RowDataPacket {
  id: number;
  full_name: string;
  email: string;
  role: string;
  legal_business_id: number;
  /** A Manager works in this division only. */
  scope_division_id: number | null;
  /** An Investor login is tied to this investor. */
  party_id: number | null;
  /** 1 when the owner set this person's access part by part (Users > Access). */
  custom_access?: number;
  /** This person's own access, part by part; null = the usual access of their role. */
  access?: Partial<Record<Feature, AccessLevel>> | null;
  /** Where this person may work: whole group, some divisions or some branches (migration 114). */
  scope?: WorkScope | null;
  /** Several branches: every page shows one of them (a tab each), the home page all of them. */
  branchTabs?: TabBranch[];
  tabBranchId?: number | null;
  viewingBranch?: boolean;
  /** At a division's own web address (migration 160): that division, its screens only, or refused there. */
  hostDivisionId?: number | null;
  onlyFeatures?: Feature[] | null;
  hostDenied?: string | null;
}

export const VIEW_BRANCH_COOKIE = "view_branch";

/**
 * A person who works in more than one branch sees one branch at a time on every page except the home page
 * (owner, 7 Dec 2026). The pages' own scope checks then show and accept only that branch.
 */
async function applyBranchTab(user: SessionUser): Promise<void> {
  const s = user.scope;
  if (user.role === "GROUP_OWNER" || !s || s.all) return;
  const divs = s.divisions;
  const ids = s.branches.map((b) => b.id);
  if (divs.length === 0 && ids.length < 2) return;
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT id, division_id, branch_name FROM acct_branches
      WHERE legal_business_id = ? AND status = 'ACTIVE' AND (division_id IN (?) OR id IN (?))
      ORDER BY branch_name`,
    [user.legal_business_id, divs.length ? divs : [0], ids.length ? ids : [0]]
  );
  const branches: TabBranch[] = rows.map((r) => ({ id: Number(r.id), divisionId: Number(r.division_id), name: String(r.branch_name) }));
  if (branches.length < 2) return;
  user.branchTabs = branches;
  const h = await headers();
  const path = h.get("x-pathname") ?? "";
  if (!path || showsAllBranches(path)) return;
  const chosen = tabBranch(branches, (await cookies()).get(VIEW_BRANCH_COOKIE)?.value);
  if (!chosen) return;
  user.tabBranchId = chosen.id;
  user.viewingBranch = true;
  user.scope = { all: false, divisions: [], branches: [{ id: chosen.id, divisionId: chosen.divisionId }] };
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function verifyCredentials(
  email: string,
  password: string
) {
  const businessId = await currentBusinessId();
  // Staff sign in with their email or their 10-digit mobile number.
  const id = loginId(email);
  const phone = id?.kind === "phone" ? id.value : null;
  const byPhone = Boolean(phone);
  const [rows] = await db.execute<UserRow[]>(
    `SELECT
       u.id,
       u.full_name,
       u.email,
       u.password_hash,
       u.status
     FROM acct_app_users u
     WHERE ${byPhone ? "u.phone = ?" : "u.email = ?"}
       AND EXISTS (
         SELECT 1
         FROM acct_user_access a
         WHERE a.user_id = u.id
           AND a.legal_business_id = ?
           AND a.division_id IS NULL
           AND a.role IN (${LOGIN_ROLES.map((r) => `'${r}'`).join(",")})
       )
     LIMIT 1`,
    [byPhone ? phone : email.trim().toLowerCase(), businessId]
  ).catch((e) => {
    if (byPhone && isMissingColumn(e)) return [[] as UserRow[]] as const; // before migration 108 nobody has a mobile login
    throw e;
  });

  const user = rows[0];

  if (!user || user.status !== "ACTIVE") {
    return null;
  }

  const valid = await bcrypt.compare(
    password,
    user.password_hash
  );

  return valid ? user : null;
}

export async function createSession(userId: number) {
  const token = randomBytes(32).toString("hex");
  const tokenHash = hashToken(token);

  const expiresAt = new Date(
    Date.now() + SESSION_HOURS * 60 * 60 * 1000
  );

  await db.execute(
    `INSERT INTO acct_sessions
       (user_id, token_hash, expires_at)
     VALUES (?, ?, ?)`,
    [
      userId,
      tokenHash,
      expiresAt
        .toISOString()
        .slice(0, 19)
        .replace("T", " "),
    ]
  );

  // Sign-ins are logged (ISO 27001 A.8.15): who, when, from which address. Never blocks signing in.
  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (25 Dec 2026, review FR-01, FR-AUTH-04): logged against the company signed in to.
   * Before: the person's first access row of any company, so someone in two companies could have a sign-in to one
   * recorded in the other's history. Now: the company this sign-in is for (the same one verifyCredentials and every
   * session check use), and only if the person has access there.
   */
  try {
    const h = await headers();
    const ip = (h.get("x-forwarded-for") ?? "").split(",")[0].trim() || h.get("x-real-ip") || "";
    await logSignIn(db, { userId, businessId: await currentBusinessId(), ip, device: h.get("user-agent") ?? "" });
  } catch (e) {
    console.error("Sign-in log failed:", (e as Error).message);
  }

  const cookieStore = await cookies();

  cookieStore.set(COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });
}

/** The signed-in user with their strongest role, or null. */
export async function getSessionUser() {
  const cookieStore = await cookies();
  const token = cookieStore.get(COOKIE_NAME)?.value;

  if (!token || !/^[a-f0-9]{64}$/.test(token)) {
    return null;
  }

  const businessId = await currentBusinessId();
  const [rows] = await db.execute<SessionUser[]>(
    `SELECT
       u.id,
       u.full_name,
       u.email,
       a.role,
       a.legal_business_id,
       a.scope_division_id,
       a.party_id,
       a.custom_access
     FROM acct_sessions s
     JOIN acct_app_users u
       ON u.id = s.user_id
     JOIN acct_user_access a
       ON a.user_id = u.id
     WHERE s.token_hash = ?
       AND s.expires_at > UTC_TIMESTAMP()
       AND u.status = 'ACTIVE'
       AND a.legal_business_id = ?
       AND a.division_id IS NULL
       AND a.role IN (${LOGIN_ROLES.map((r) => `'${r}'`).join(",")})
     ORDER BY FIELD(a.role, 'GROUP_OWNER', 'ACCOUNTANT', 'DIVISION_MANAGER', 'CASHIER', 'AUDITOR', 'INVESTOR')
     LIMIT 1`,
    [hashToken(token), businessId]
  ).catch(async (e) => {
    if (!isMissingColumn(e)) throw e;
    // Before migration 108: no own access yet.
    return db.execute<SessionUser[]>(SESSION_SQL_OLD, [hashToken(token), businessId]);
  });

  const user = rows[0] ?? null;
  if (user) {
    user.access = Number(user.custom_access ?? 0) === 1 ? await loadOwnAccess(businessId, user.id) : null;
    user.scope = user.role === "GROUP_OWNER" ? null : await loadWorkScope(businessId, user.id);
    /*
     * Author: Ravi Shanker Vidapalapati
     * Change (1 Jan 2027, owner 1 Jan 19:45 "seperate urls for each division to the employees", migration 160).
     * Before: every address gave a login its whole work scope. Now: at a division's own address (chits.…), a login
     * other than the owner works only in that division (lockToDivision) and sees only that kind of division's screens
     * (DIVISION_FEATURES); a login that does not work in that division is refused there (requireUser). The owner is
     * unchanged everywhere. Why: each division's staff get their own address and nothing else.
     */
    if (user.role !== "GROUP_OWNER") {
      const hd = await hostDivision(businessId);
      if (hd) {
        const locked = lockToDivision(scopeOf(user), hd.id);
        if (!locked) user.hostDenied = hd.name;
        else { user.scope = locked; user.hostDivisionId = hd.id; user.onlyFeatures = DIVISION_FEATURES[hd.trade] ?? null; }
      }
    }
    await applyBranchTab(user);
  }
  return user;
}

const SESSION_SQL_OLD = `SELECT u.id, u.full_name, u.email, a.role, a.legal_business_id, a.scope_division_id, a.party_id
     FROM acct_sessions s JOIN acct_app_users u ON u.id = s.user_id JOIN acct_user_access a ON a.user_id = u.id
     WHERE s.token_hash = ? AND s.expires_at > UTC_TIMESTAMP() AND u.status = 'ACTIVE' AND a.legal_business_id = ?
       AND a.division_id IS NULL AND a.role IN (${LOGIN_ROLES.map((r) => `'${r}'`).join(",")})
     ORDER BY FIELD(a.role, 'GROUP_OWNER', 'ACCOUNTANT', 'DIVISION_MANAGER', 'CASHIER', 'AUDITOR', 'INVESTOR') LIMIT 1`;

/** Where a person may work (null = no rows saved: whole group, or an old manager's one division). */
export async function loadWorkScope(businessId: number, userId: number): Promise<WorkScope | null> {
  try {
    const [rows] = await db.execute<RowDataPacket[]>(`SELECT division_id, branch_id FROM acct_user_scopes WHERE legal_business_id = ? AND user_id = ?`, [businessId, userId]);
    return rows.length ? scopeFromRows(rows.map((r) => ({ division_id: r.division_id, branch_id: r.branch_id }))) : null;
  } catch (e) {
    if (isMissingTable(e)) return null;
    throw e;
  }
}

/** A person's own access, part by part (Users > Access). Nothing saved = nothing open (deny by default). */
export async function loadOwnAccess(businessId: number, userId: number): Promise<Partial<Record<Feature, AccessLevel>>> {
  try {
    const [rows] = await db.execute<RowDataPacket[]>(
      `SELECT feature, level FROM acct_user_permissions WHERE legal_business_id = ? AND user_id = ?`, [businessId, userId]);
    return Object.fromEntries(rows.map((r) => [String(r.feature), String(r.level) as AccessLevel]));
  } catch (e) {
    if (isMissingTable(e)) return {};
    throw e;
  }
}

/** Group Owner only. Other signed-in users get null, exactly as before. */
export async function getCurrentUser() {
  const user = await getSessionUser();
  return user && user.role === "GROUP_OWNER" ? user : null;
}

/** Any signed-in user; sends visitors to the login page. */
export async function requireUser() {
  const user = await getSessionUser();

  if (!user) {
    redirect("/login");
  }
  // 1 Jan 2027 (migration 160): a login that does not work in this address's division is refused here.
  if (user.hostDenied) redirect("/not-here");

  return user;
}

/** Owner-only pages and actions. Other staff are sent to their own home page. */
export async function requireGroupOwner() {
  const user = await requireUser();

  if (user.role !== "GROUP_OWNER") {
    redirect(homePath(user));
  }

  return user;
}

/** True while a form's server action is running (a change), false while a page is being shown (a look). */
async function inServerAction(): Promise<boolean> {
  try {
    return Boolean((await headers()).get("next-action"));
  } catch {
    return false;
  }
}

/**
 * Pages and actions open to the roles listed for this feature in access.ts, or to the person's own access.
 * Showing a page needs "see"; a form's action (saving, changing, deleting) needs "see and change", so a person
 * given "see only" can open the page but every change is refused on the server.
 */
export async function requireAccess(feature: Feature) {
  const user = await requireUser();
  const changing = await inServerAction();

  if (!canAccess(user, feature, changing ? "EDIT" : "VIEW")) {
    if (changing && canAccess(user, feature, "VIEW")) {
      // Back to the page they were on, with a plain message.
      const from = (await headers()).get("referer");
      const back = new URL(homePath(user), "http://x");
      try { if (from) { const u = new URL(from); back.pathname = u.pathname; back.search = u.search; } } catch { /* keep home */ }
      back.searchParams.set("error", "You can look at this page but not change it. Ask the owner for access.");
      redirect(`${back.pathname}${back.search}`);
    }
    redirect(homePath(user));
  }

  return user;
}

/*
 * Author: Ravi Shanker Vidapalapati
 * Change (25 Dec 2026, review FR-01, FR-AUTH-05): signing out always signs this device out.
 * Before: the server session was deleted first and the cookie only after; if the delete failed, the error went up
 * unhandled and the cookie stayed, so the person was still signed in while believing they had signed out.
 * Now: the delete is tried (once more if it fails), the cookie is removed in every case, and the result says whether
 * the server session was ended ("server-kept": it ends by itself when it expires; the page says so).
 */
export async function destroySession(): Promise<"ended" | "server-kept"> {
  const cookieStore = await cookies();
  const token = cookieStore.get(COOKIE_NAME)?.value;
  const end = token && /^[a-f0-9]{64}$/.test(token)
    ? () => db.execute(`DELETE FROM acct_sessions WHERE token_hash = ?`, [hashToken(token)])
    : null;
  return endSessionSafely(end, () => { cookieStore.delete(COOKIE_NAME); });
}

/**
 * For changes that apply to every branch (catalogue, prices, product groups, tax codes): a login limited to some
 * branches may look but not change them (owner, 4 Dec 2026). Sends them back with ?result=group-only.
 */
export async function requireGroupWideChange(feature: Feature, back: string) {
  const user = await requireAccess(feature);
  const { scopeOf } = await import("@/lib/scope");
  if (!scopeOf(user).all) redirect(`${back}${back.includes("?") ? "&" : "?"}result=group-only`);
  return user;
}
