/**
 * Author: Ravi Shanker Vidapalapati
 * Created (21 Dec 2026, owner 17:02 contacts import): the database side of adding phone contacts as customers.
 * - whoHas: which of the numbers are already a customer, a supplier or a staff member of this company (the preview
 *   shows them and leaves them out).
 * - saveContacts: checks every row again (never trusts the browser), then adds the new ones in ONE transaction under
 *   the company lock: all of them or none. Numbers already a customer, supplier or staff member are skipped and
 *   counted, read again inside the lock. Customer codes are the next free CUS- numbers, made in the same lock. If
 *   anything fails (for example a cashier adds the same number at that moment) nothing is saved and the person is told
 *   to try again. One audit line records who added how many, and whether they said the people agreed to messages.
 */
import type { Pool, PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";

import { nextCode } from "./codes.ts";
import { cleanName, indianMobile, MAX_CONTACTS, type Contact } from "./contacts-import.ts";
import { prettyPhone } from "./customer-phone.ts";

type Row = RowDataPacket & Record<string, string | number | null>;

export type Owners = { customers: Map<string, { id: number; name: string }>; suppliers: Set<string>; staff: Set<string> };

const chunks = <T,>(list: T[], size: number): T[][] => { const out: T[][] = []; for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size)); return out; };

/** Which of these 10-digit numbers belong to a customer, supplier or staff member of the company. */
export async function whoHas(db: Pool | PoolConnection, businessId: number, phones: string[], lock = false): Promise<Owners> {
  const want = new Set(phones);
  const customers = new Map<string, { id: number; name: string }>();
  for (const part of chunks([...want], 500)) {
    if (!part.length) continue;
    const [rows] = await db.query<Row[]>(
      `SELECT id, full_name, phone FROM acct_customers WHERE legal_business_id = ? AND phone IN (${part.map(() => "?").join(",")})${lock ? " FOR UPDATE" : ""}`,
      [businessId, ...part]);
    for (const r of rows) customers.set(String(r.phone), { id: Number(r.id), name: String(r.full_name) });
  }
  // Suppliers' and staff numbers are typed in many ways, so they are read whole and compared as 10-digit mobiles.
  const suppliers = new Set<string>();
  const [sup] = await db.query<Row[]>(`SELECT mobile, whatsapp_number FROM acct_suppliers WHERE legal_business_id = ?`, [businessId]);
  for (const r of sup) for (const v of [r.mobile, r.whatsapp_number]) { const m = indianMobile(String(v ?? "")); if (m && want.has(m)) suppliers.add(m); }
  const staff = new Set<string>();
  const [emp] = await db.query<Row[]>(`SELECT phone, whatsapp_number FROM acct_employees WHERE legal_business_id = ?`, [businessId]);
  for (const r of emp) for (const v of [r.phone, r.whatsapp_number]) { const m = indianMobile(String(v ?? "")); if (m && want.has(m)) staff.add(m); }
  return { customers, suppliers, staff };
}

export type SaveResult =
  | { ok: true; added: number; alreadyCustomer: number; supplierOrStaff: number; repeats: number; firstId: number | null }
  | { ok: false; problem: string; unknown?: boolean };

/** Rows the browser sent, checked again: a real Indian mobile, a name (or "Contact 98765 43210"), each number once. */
export function checkRows(raw: unknown): { rows: Contact[]; repeats: number } | null {
  if (!Array.isArray(raw) || raw.length > MAX_CONTACTS) return null;
  const seen = new Set<string>();
  const rows: Contact[] = [];
  let repeats = 0;
  for (const r of raw) {
    if (!r || typeof r !== "object") return null;
    const phone = indianMobile(String((r as Record<string, unknown>).phone ?? ""));
    if (!phone) return null;
    if (seen.has(phone)) { repeats += 1; continue; }
    seen.add(phone);
    const name = cleanName(String((r as Record<string, unknown>).name ?? ""));
    rows.push({ phone, name: name.length >= 2 ? name : `Contact ${prettyPhone(phone)}` });
  }
  return { rows, repeats };
}

export async function saveContacts(pool: Pool, o: { businessId: number; userId: number; rows: Contact[]; repeats: number; optIn: boolean; today: string }): Promise<SaveResult> {
  if (o.rows.length === 0) return { ok: false, problem: "No contacts were ticked." };
  const conn = await pool.getConnection();
  let committing = false;
  try {
    await conn.beginTransaction();
    await conn.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [o.businessId]);
    const owners = await whoHas(conn, o.businessId, o.rows.map((r) => r.phone), true);
    const fresh = o.rows.filter((r) => !owners.customers.has(r.phone) && !owners.suppliers.has(r.phone) && !owners.staff.has(r.phone));
    const alreadyCustomer = o.rows.filter((r) => owners.customers.has(r.phone)).length;
    const supplierOrStaff = o.rows.length - fresh.length - alreadyCustomer;

    let firstId: number | null = null;
    if (fresh.length) {
      const first = await nextCode(conn, { table: "acct_customers", column: "customer_code", prefix: "CUS-", width: 4, where: "legal_business_id = ?", params: [o.businessId] });
      let n = Number(first.slice(4));
      const note = `Added from phone contacts on ${o.today.slice(8, 10)}-${o.today.slice(5, 7)}-${o.today.slice(0, 4)}`;
      for (const part of chunks(fresh, 200)) {
        const values: (string | number)[] = [];
        for (const r of part) {
          values.push(o.businessId, `CUS-${String(n).padStart(4, "0")}`, r.name, r.phone, o.optIn ? 1 : 0, note, o.userId);
          n += 1;
        }
        const [res] = await conn.execute<ResultSetHeader>(
          `INSERT INTO acct_customers (legal_business_id, customer_code, full_name, phone, whatsapp_opt_in, notes, created_by)
           VALUES ${part.map(() => "(?, ?, ?, ?, ?, ?, ?)").join(", ")}`, values);
        if (res.affectedRows !== part.length) throw new Error(`Saved ${res.affectedRows} of ${part.length} contacts`);
        if (firstId === null) firstId = res.insertId;
      }
      // What was saved is read back and compared with what was asked, not taken from the insert alone.
      const check = await whoHas(conn, o.businessId, fresh.map((r) => r.phone));
      if (check.customers.size !== fresh.length) throw new Error(`Read back ${check.customers.size} of ${fresh.length} contacts`);
    }
    await conn.execute(
      `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json)
       VALUES (?, ?, 'CUSTOMERS_IMPORTED', 'CUSTOMER', ?, ?)`,
      [o.businessId, o.userId, firstId ?? 0, JSON.stringify({ added: fresh.length, alreadyCustomer, supplierOrStaff, repeats: o.repeats, agreedToMessages: o.optIn })]);
    committing = true;
    await conn.commit();
    return { ok: true, added: fresh.length, alreadyCustomer, supplierOrStaff, repeats: o.repeats, firstId };
  } catch (error) {
    await conn.rollback().catch(() => undefined);
    console.error("Contacts import failed:", error);
    /*
     * Author: Ravi Shanker Vidapalapati
     * Change (21 Dec 2026, review D30-06): Before: any failure said "nothing was saved", even when the database may
     * have saved everything and only its answer was lost (a failure during the commit). Now: a failure during the
     * commit says it is not known; adding the same file again is safe (numbers already added are skipped).
     */
    if (committing) {
      return { ok: false, unknown: true, problem: "It is not known whether the contacts were saved (the database did not answer while saving). Open Customers and search for one of them. Adding the same file again is safe: numbers already added are skipped." };
    }
    const dup = (error as { code?: string }).code === "ER_DUP_ENTRY";
    return { ok: false, problem: dup
      ? "Someone added a customer at the same moment, so nothing was saved. Press Add again."
      : "The contacts could not be saved, so nothing was saved. Try again; if it happens again, send this screen to support." };
  } finally {
    conn.release();
  }
}
