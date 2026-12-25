"use server";

import { setPasswordInTx } from "@/lib/password-change";

import { randomBytes } from "node:crypto";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import bcrypt from "bcryptjs";
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";

import { db } from "@/lib/db";
import { isMissingTable } from "@/lib/db-errors";
import { scopeRowsFromChoice } from "@/lib/scope";
import { requireGroupOwner } from "@/lib/auth";
import { ACCESS_MODULES, cleanAccess, type AccessLevel, type Feature } from "@/lib/access";
import { loginId, loginMessage, makePassword } from "@/lib/staff-login-rules";
import { getBrand } from "@/lib/brand";
import { whatsappLink } from "@/lib/whatsapp/core";

type Row = RowDataPacket & Record<string, string | number | null>;

/** What the login panel shows after a press: the password once, and a WhatsApp message to send it. */
export type LoginPanelState = { ok?: boolean; message?: string; password?: string; signInWith?: string; whatsapp?: string } | null;

/** Roles a staff login can start from (their usual access; the owner can change it part by part afterwards). */
const STAFF_ROLES = ["CASHIER", "DIVISION_MANAGER", "ACCOUNTANT", "AUDITOR"] as const;

class Stop extends Error {}

async function audit(conn: PoolConnection | typeof db, businessId: number, actorId: number, action: string, userId: number, details: Record<string, unknown>) {
  await conn.execute(
    `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, ?, 'USER', ?, ?)`,
    [businessId, actorId, action, userId, JSON.stringify(details)]
  );
}

async function loginUrl(): Promise<string> {
  const h = await headers();
  const host = (h.get("x-forwarded-host") ?? h.get("host") ?? "").split(",")[0].trim();
  return host ? `https://${host}/login` : "/login";
}

/** The WhatsApp message (tap to send, free) that gives the person their login. */
async function whatsappFor(businessId: number, person: Row, signInWith: string, password: string): Promise<string | undefined> {
  const to = String(person.whatsapp_number || person.phone || "");
  const id = loginId(to);
  if (!id || id.kind !== "phone") return undefined;
  const brand = await getBrand(businessId);
  return whatsappLink(`91${id.value}`, loginMessage({ name: String(person.full_name), app: brand.appName, url: await loginUrl(), id: signInWith, password }));
}

const newPassword = () => makePassword(randomBytes(10));

/** Make a login for a staff record: sign in with their email or mobile, starting from a role's usual access. */
export async function createStaffLoginAction(_prev: LoginPanelState, form: FormData): Promise<LoginPanelState> {
  const owner = await requireGroupOwner();
  const businessId = owner.legal_business_id;
  const employeeId = Number(form.get("employee_id"));
  const role = String(form.get("role") ?? "");
  const where = String(form.get("works_in") ?? "BRANCH");
  const id = loginId(String(form.get("sign_in_with") ?? ""));
  try {
    if (!Number.isSafeInteger(employeeId) || employeeId <= 0) throw new Stop("That staff record was not found.");
    if (!(STAFF_ROLES as readonly string[]).includes(role)) throw new Stop("Choose what kind of work they do in the app.");
    if (!id) throw new Stop("Type their email, or a 10-digit mobile number.");
    const password = newPassword();
    const hash = await bcrypt.hash(password, 12);
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      const [people] = await conn.execute<Row[]>(
        `SELECT id, full_name, phone, whatsapp_number, email, division_id, branch_id, user_id, status FROM acct_employees WHERE legal_business_id = ? AND id = ? FOR UPDATE`,
        [businessId, employeeId]
      );
      const person = people[0];
      if (!person) throw new Stop("That staff record was not found.");
      if (person.status !== "ACTIVE") throw new Stop("This person has left. A login cannot be made.");
      if (person.user_id) throw new Stop("This person already has a login.");
      if (role === "DIVISION_MANAGER" && !person.division_id) throw new Stop("Set the person's division on their record first: a manager works in one division.");
      const [dupe] = await conn.execute<Row[]>(
        id.kind === "email" ? `SELECT id FROM acct_app_users WHERE email = ? LIMIT 1` : `SELECT id FROM acct_app_users WHERE phone = ? LIMIT 1`,
        [id.value]
      );
      if (dupe[0]) throw new Stop(`That ${id.kind === "email" ? "email" : "mobile number"} already has a login. Use another, or ask for help.`);
      const [made] = await conn.execute<ResultSetHeader>(
        `INSERT INTO acct_app_users (full_name, email, phone, password_hash, status) VALUES (?, ?, ?, ?, 'ACTIVE')`,
        [String(person.full_name).slice(0, 160), id.kind === "email" ? id.value : null, id.kind === "phone" ? id.value : null, hash]
      );
      await conn.execute(
        `INSERT INTO acct_user_access (user_id, legal_business_id, division_id, role, scope_division_id, party_id) VALUES (?, ?, NULL, ?, ?, NULL)`,
        [made.insertId, businessId, role, role === "DIVISION_MANAGER" ? person.division_id : null]
      );
      await conn.execute(`UPDATE acct_employees SET user_id = ? WHERE legal_business_id = ? AND id = ?`, [made.insertId, businessId, employeeId]);
      // Where they work (owner, 4 Dec 2026): their branch, their division, or the whole group.
      const scopeRows = where === "GROUP" ? [] : where === "DIVISION" && person.division_id ? [{ divisionId: Number(person.division_id), branchId: null }]
        : person.branch_id && person.division_id ? [{ divisionId: Number(person.division_id), branchId: Number(person.branch_id) }]
        : person.division_id ? [{ divisionId: Number(person.division_id), branchId: null }] : [];
      for (const r of scopeRows) {
        await conn.execute(`INSERT INTO acct_user_scopes (legal_business_id, user_id, division_id, branch_id, created_by) VALUES (?, ?, ?, ?, ?)`,
          [businessId, made.insertId, r.divisionId, r.branchId, owner.id]).catch((e) => { if (!isMissingTable(e)) throw e; });
      }
      await audit(conn, businessId, owner.id, "USER_CREATED", made.insertId, { employeeId, role, signIn: id.kind, worksIn: where });
      await conn.commit();
      revalidatePath(`/accounting/salaries/${employeeId}`);
      return { ok: true, message: `${person.full_name} can now sign in.`, password, signInWith: id.value, whatsapp: await whatsappFor(businessId, person, id.value, password) };
    } catch (e) {
      await conn.rollback();
      throw e;
    } finally {
      conn.release();
    }
  } catch (e) {
    if (e instanceof Stop) return { ok: false, message: e.message };
    console.error("createStaffLoginAction failed", e);
    return { ok: false, message: "The login could not be made. Nothing was saved." };
  }
}

/** A staff login that belongs to this company and is not an owner. */
async function staffLogin(businessId: number, employeeId: number) {
  const [rows] = await db.execute<Row[]>(
    `SELECT e.id AS employee_id, e.full_name, e.phone, e.whatsapp_number, u.id AS user_id, u.email, u.phone AS login_phone, u.status,
            SUM(a.role = 'GROUP_OWNER') AS owner_rows
       FROM acct_employees e
       JOIN acct_app_users u ON u.id = e.user_id
       JOIN acct_user_access a ON a.user_id = u.id AND a.legal_business_id = e.legal_business_id
      WHERE e.legal_business_id = ? AND e.id = ?
      GROUP BY e.id, e.full_name, e.phone, e.whatsapp_number, u.id, u.email, u.phone, u.status`,
    [businessId, employeeId]
  );
  const r = rows[0];
  if (!r) throw new Stop("This person has no login.");
  if (Number(r.owner_rows) > 0) throw new Stop("An owner login cannot be changed here.");
  return r;
}

/** A new password for a staff login (shown once); they are signed out everywhere. */
export async function newStaffPasswordAction(_prev: LoginPanelState, form: FormData): Promise<LoginPanelState> {
  const owner = await requireGroupOwner();
  const businessId = owner.legal_business_id;
  try {
    const r = await staffLogin(businessId, Number(form.get("employee_id")));
    const password = newPassword();
    /*
     * Author: Ravi Shanker Vidapalapati
     * Change (25 Dec 2026, review FR-01, FR-AUTH-03): the new password, signing out, cancelling half-finished
     * two-step sign-ins and the history line are saved together (setPasswordInTx). Before: three separate writes.
     */
    const hash = await bcrypt.hash(password, 12);
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      await setPasswordInTx(conn, { userId: Number(r.user_id), hash,
        audit: { businessId, actorId: owner.id, action: "USER_PASSWORD_RESET", details: { employeeId: r.employee_id } } });
      await conn.commit();
    } catch (e) {
      await conn.rollback().catch(() => undefined);
      throw e;
    } finally {
      conn.release();
    }
    const signInWith = String(r.login_phone || r.email);
    return { ok: true, message: "New password made. They are signed out everywhere.", password, signInWith, whatsapp: await whatsappFor(businessId, r, signInWith, password) };
  } catch (e) {
    if (e instanceof Stop) return { ok: false, message: e.message };
    console.error("newStaffPasswordAction failed", e);
    return { ok: false, message: "The password could not be changed." };
  }
}

/** Stop or allow a staff login. Stopping signs them out at once. */
export async function setStaffLoginStatusAction(form: FormData): Promise<void> {
  const owner = await requireGroupOwner();
  const businessId = owner.legal_business_id;
  const employeeId = Number(form.get("employee_id"));
  const status = form.get("status") === "ACTIVE" ? "ACTIVE" : "DISABLED";
  const back = `/accounting/salaries/${employeeId}`;
  let message = "";
  try {
    const r = await staffLogin(businessId, employeeId);
    await db.execute(`UPDATE acct_app_users SET status = ? WHERE id = ?`, [status, r.user_id]);
    if (status === "DISABLED") await db.execute(`DELETE FROM acct_sessions WHERE user_id = ?`, [r.user_id]);
    await audit(db, businessId, owner.id, status === "ACTIVE" ? "USER_ENABLED" : "USER_DISABLED", Number(r.user_id), { employeeId });
    message = status === "ACTIVE" ? "They can sign in again." : "Their login is stopped and they are signed out.";
  } catch (e) {
    message = e instanceof Stop ? e.message : "The login could not be changed.";
    if (!(e instanceof Stop)) console.error("setStaffLoginStatusAction failed", e);
    redirect(`${back}?tab=login&error=${encodeURIComponent(message)}`);
  }
  revalidatePath(back);
  redirect(`${back}?tab=login&saved=${encodeURIComponent(message)}`);
}

/**
 * Save what a person can open, part by part: Hidden, See only, or See and change. Choosing "usual access"
 * goes back to their role's access. The role decides the rest (a manager stays in one division).
 */
export async function saveUserAccessAction(form: FormData): Promise<void> {
  const owner = await requireGroupOwner();
  const businessId = owner.legal_business_id;
  const userId = Number(form.get("user_id"));
  const back = String(form.get("back") || `/users/${userId}/access`);
  const safeBack = back.startsWith("/") && !back.startsWith("//") ? back : `/users/${userId}/access`;
  const go = (kind: "saved" | "error", m: string): never => redirect(`${safeBack}${safeBack.includes("?") ? "&" : "?"}${kind}=${encodeURIComponent(m)}`);
  if (!Number.isSafeInteger(userId) || userId <= 0 || userId === owner.id) go("error", "Choose a person other than yourself.");
  const [rows] = await db.execute<Row[]>(
    `SELECT role FROM acct_user_access WHERE legal_business_id = ? AND user_id = ? AND division_id IS NULL ORDER BY FIELD(role, 'GROUP_OWNER') DESC LIMIT 1`,
    [businessId, userId]
  );
  const current = rows[0];
  if (!current) go("error", "That person has no login in this company.");
  if (current!.role === "GROUP_OWNER" || current!.role === "INVESTOR") go("error", "An owner or investor login does not use this form.");

  const usual = form.get("mode") === "usual";
  const chosen = cleanAccess(Object.fromEntries(ACCESS_MODULES.map((m) => [m.feature, String(form.get(`m_${m.feature}`) ?? "")])));
  if (!usual && Object.keys(chosen).length === 0) go("error", "Give at least one part, or stop their login instead.");

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    await conn.execute(`DELETE FROM acct_user_permissions WHERE legal_business_id = ? AND user_id = ?`, [businessId, userId]);
    if (!usual) {
      for (const [feature, level] of Object.entries(chosen) as [Feature, AccessLevel][]) {
        await conn.execute(
          `INSERT INTO acct_user_permissions (legal_business_id, user_id, feature, level, updated_by) VALUES (?, ?, ?, ?, ?)`,
          [businessId, userId, feature, level, owner.id]
        );
      }
    }
    await conn.execute(`UPDATE acct_user_access SET custom_access = ? WHERE legal_business_id = ? AND user_id = ?`, [usual ? 0 : 1, businessId, userId]);
    await audit(conn, businessId, owner.id, "USER_ACCESS_CHANGED", userId, usual ? { usual: true } : { access: chosen });
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    console.error("saveUserAccessAction failed", e);
    go("error", "The access could not be saved. Nothing was changed.");
  } finally {
    conn.release();
  }
  revalidatePath(safeBack.split("?")[0]);
  go("saved", usual ? "Back to the usual access of their role. It applies on their next click." : "Access saved. It applies on their next click.");
}

/** Where a person may work: the whole group, or ticked whole divisions and branches (Users > Access). */
export async function saveUserScopeAction(form: FormData): Promise<void> {
  const owner = await requireGroupOwner();
  const businessId = owner.legal_business_id;
  const userId = Number(form.get("user_id"));
  const back = String(form.get("back") || `/users/${userId}/access`);
  const safeBack = back.startsWith("/") && !back.startsWith("//") ? back : `/users/${userId}/access`;
  const go = (kind: "saved" | "error", m: string): never => redirect(`${safeBack}${safeBack.includes("?") ? "&" : "?"}${kind}=${encodeURIComponent(m)}`);
  if (!Number.isSafeInteger(userId) || userId <= 0 || userId === owner.id) go("error", "Choose a person other than yourself.");
  const [rows] = await db.execute<Row[]>(`SELECT role FROM acct_user_access WHERE legal_business_id = ? AND user_id = ? AND division_id IS NULL LIMIT 1`, [businessId, userId]);
  if (!rows[0] || rows[0].role === "GROUP_OWNER" || rows[0].role === "INVESTOR") go("error", "An owner or investor login does not use this form.");
  const [branches] = await db.execute<Row[]>(`SELECT id, division_id FROM acct_branches WHERE legal_business_id = ?`, [businessId]);
  const [divisions] = await db.execute<Row[]>(`SELECT id FROM acct_divisions WHERE legal_business_id = ?`, [businessId]);
  const choice = form.get("works_in") === "ALL" ? "ALL" : "CHOSEN";
  const picked = scopeRowsFromChoice(choice, form.getAll("place").map(String), branches.map((b) => ({ id: Number(b.id), divisionId: Number(b.division_id) })), divisions.map((d) => Number(d.id)));
  if (picked === null) go("error", "Tick at least one branch or division, or choose the whole group.");
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    await conn.execute(`DELETE FROM acct_user_scopes WHERE legal_business_id = ? AND user_id = ?`, [businessId, userId]);
    for (const r of picked!) {
      await conn.execute(`INSERT INTO acct_user_scopes (legal_business_id, user_id, division_id, branch_id, created_by) VALUES (?, ?, ?, ?, ?)`, [businessId, userId, r.divisionId, r.branchId, owner.id]);
    }
    // The old one-division limit gives way to this choice.
    await conn.execute(`UPDATE acct_user_access SET scope_division_id = ? WHERE legal_business_id = ? AND user_id = ? AND division_id IS NULL`,
      [picked!.length === 1 && picked![0].branchId === null ? picked![0].divisionId : null, businessId, userId]);
    await audit(conn, businessId, owner.id, "USER_SCOPE_CHANGED", userId, { scope: picked });
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    if (isMissingTable(e)) go("error", "Not set up yet. Run the database file 114_user_work_scope in phpMyAdmin.");
    console.error("saveUserScopeAction failed", e);
    go("error", "Could not save. Nothing was changed.");
  } finally {
    conn.release();
  }
  revalidatePath(safeBack.split("?")[0]);
  go("saved", picked!.length === 0 ? "They now work across the whole group." : "Saved. They now see only the branches and divisions ticked, from their next click.");
}
