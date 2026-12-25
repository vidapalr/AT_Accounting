"use server";

import { todayInIndia } from "@/lib/format";
import { paidDateProblem } from "@/lib/money-date";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { PoolConnection } from "mysql2/promise";
import type { ResultSetHeader, RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { nextCode } from "@/lib/codes";
import { normalizePhone } from "@/lib/customer-phone";
import { autoSettleAfterSave, autoSettleAll, cancelSetoffInTx, hasSetoffLifecycle, recordSetoffInTx, SetoffStop } from "@/lib/party-setoff";

const PAGE = "/accounting/both-sides";
type Row = RowDataPacket & Record<string, string | number | null>;

const isRedirect = (e: unknown) =>
  typeof (e as { digest?: unknown })?.digest === "string" && String((e as { digest: string }).digest).startsWith("NEXT_REDIRECT");

class Stop extends Error {}

function paise(value: string): bigint {
  const m = /^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(value.trim());
  return m ? BigInt(m[1]) * 100n + BigInt((m[2] ?? "").padEnd(2, "0") || "0") : -1n;
}

async function audit(conn: PoolConnection, businessId: number, userId: number, action: string, subjectId: number, details: object) {
  await conn.execute(
    `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json)
     VALUES (?, ?, ?, 'PARTY_LINK', ?, ?)`,
    [businessId, userId, action, subjectId, JSON.stringify(details)]
  );
}

/** Run `work` in a transaction. A `Stop` becomes a friendly ?error= on the page; anything else is a general failure. */
// Change (24 Dec 2026, automatic set-offs, Ravi Shanker Vidapalapati): `after` runs once the work is committed (for
// example the automatic set-off after two parties are linked). Before: nothing ran after the commit.
async function inTransaction(back: string, work: (conn: PoolConnection) => Promise<string>, after?: () => Promise<void>): Promise<never> {
  const conn = await db.getConnection();
  let target = `${back}?error=failed`;
  let committed = false;
  try {
    await conn.beginTransaction();
    target = await work(conn);
    await conn.commit();
    committed = true;
  } catch (error) {
    await conn.rollback().catch(() => {});
    if (isRedirect(error)) throw error;
    if (error instanceof Stop) target = `${back}?error=${encodeURIComponent(error.message)}`;
    else console.error("Party action failed:", error);
  } finally {
    conn.release();
  }
  if (committed && after) await after();
  revalidatePath(PAGE);
  revalidatePath("/accounting/customer-ageing");
  revalidatePath("/accounting/supplier-statement");
  redirect(target);
}

async function lockPair(conn: PoolConnection, businessId: number, supplierId: number, customerId: number) {
  const [s] = await conn.execute<Row[]>(
    `SELECT id, supplier_name, mobile, whatsapp_number, linked_customer_id FROM acct_suppliers WHERE legal_business_id = ? AND id = ? FOR UPDATE`,
    [businessId, supplierId]
  );
  const [c] = await conn.execute<Row[]>(
    `SELECT id, full_name, phone, linked_supplier_id FROM acct_customers WHERE legal_business_id = ? AND id = ? FOR UPDATE`,
    [businessId, customerId]
  );
  return { supplier: s[0], customer: c[0] };
}

/** Say that this supplier and this customer are the same person. Nothing else changes. */
export async function linkPartiesAction(form: FormData): Promise<void> {
  const user = await requireAccess("both_sides");
  const supplierId = Number(form.get("supplier_id"));
  const customerId = Number(form.get("customer_id"));
  if (!Number.isSafeInteger(supplierId) || supplierId <= 0 || !Number.isSafeInteger(customerId) || customerId <= 0) redirect(`${PAGE}?error=Choose+both+a+supplier+and+a+customer`);

  await inTransaction(PAGE, async (conn) => {
    const { supplier, customer } = await lockPair(conn, user.legal_business_id, supplierId, customerId);
    if (!supplier || !customer) throw new Stop("Could not find that supplier or customer");
    if (supplier.linked_customer_id || customer.linked_supplier_id) throw new Stop("One of them is already linked to someone. Remove that link first");
    await conn.execute(`UPDATE acct_suppliers SET linked_customer_id = ? WHERE legal_business_id = ? AND id = ?`, [customerId, user.legal_business_id, supplierId]);
    await conn.execute(`UPDATE acct_customers SET linked_supplier_id = ? WHERE legal_business_id = ? AND id = ?`, [supplierId, user.legal_business_id, customerId]);
    await audit(conn, user.legal_business_id, user.id, "PARTY_LINKED", supplierId, { supplierId, customerId });
    return `${PAGE}?saved=linked`;
  }, () => autoSettleAfterSave(db, user.legal_business_id, { supplierId }));
}

/** The supplier also buys from us: add them as a customer (same name and mobile) and link. */
export async function addSupplierAsCustomerAction(form: FormData): Promise<void> {
  const user = await requireAccess("both_sides");
  const businessId = user.legal_business_id;
  const supplierId = Number(form.get("supplier_id"));
  if (!Number.isSafeInteger(supplierId) || supplierId <= 0) redirect(`${PAGE}?error=Choose+a+supplier`);

  await inTransaction(PAGE, async (conn) => {
    const [rows] = await conn.execute<Row[]>(
      `SELECT id, supplier_name, mobile, whatsapp_number, linked_customer_id FROM acct_suppliers WHERE legal_business_id = ? AND id = ? FOR UPDATE`,
      [businessId, supplierId]
    );
    const s = rows[0];
    if (!s) throw new Stop("Could not find that supplier");
    if (s.linked_customer_id) throw new Stop("That supplier is already linked");
    const phone = normalizePhone(String(s.mobile ?? "")) ?? normalizePhone(String(s.whatsapp_number ?? ""));
    if (phone) {
      const [dupe] = await conn.execute<Row[]>(`SELECT full_name FROM acct_customers WHERE legal_business_id = ? AND phone = ?`, [businessId, phone]);
      if (dupe[0]) throw new Stop(`A customer with this mobile already exists (${dupe[0].full_name}). Use Link instead`);
    }
    const code = await nextCode(conn, { table: "acct_customers", column: "customer_code", prefix: "CUS-", width: 4, where: "legal_business_id = ?", params: [businessId] });
    const [ins] = await conn.execute<ResultSetHeader>(
      `INSERT INTO acct_customers (legal_business_id, customer_code, full_name, phone, linked_supplier_id, whatsapp_opt_in, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [businessId, code, String(s.supplier_name).slice(0, 150), phone, supplierId, phone ? 1 : 0, user.id]
    );
    await conn.execute(`UPDATE acct_suppliers SET linked_customer_id = ? WHERE legal_business_id = ? AND id = ?`, [ins.insertId, businessId, supplierId]);
    await audit(conn, businessId, user.id, "PARTY_LINKED", supplierId, { supplierId, customerId: ins.insertId, created: "customer" });
    return `${PAGE}?saved=added-customer`;
  });
}

/** The customer also sells to us: add them as a supplier (same name and mobile) and link. */
export async function addCustomerAsSupplierAction(form: FormData): Promise<void> {
  const user = await requireAccess("both_sides");
  const businessId = user.legal_business_id;
  const customerId = Number(form.get("customer_id"));
  if (!Number.isSafeInteger(customerId) || customerId <= 0) redirect(`${PAGE}?error=Choose+a+customer`);

  await inTransaction(PAGE, async (conn) => {
    const [rows] = await conn.execute<Row[]>(
      `SELECT id, full_name, phone, linked_supplier_id FROM acct_customers WHERE legal_business_id = ? AND id = ? FOR UPDATE`,
      [businessId, customerId]
    );
    const c = rows[0];
    if (!c) throw new Stop("Could not find that customer");
    if (c.linked_supplier_id) throw new Stop("That customer is already linked");
    const code = await nextCode(conn, { table: "acct_suppliers", column: "supplier_code", prefix: "SUP-", width: 4, where: "legal_business_id = ?", params: [businessId] });
    const [ins] = await conn.execute<ResultSetHeader>(
      `INSERT INTO acct_suppliers (legal_business_id, supplier_code, supplier_name, supplier_type, mobile, linked_customer_id, created_by)
       VALUES (?, ?, ?, 'OTHER', ?, ?, ?)`,
      [businessId, code, String(c.full_name).slice(0, 180), c.phone, customerId, user.id]
    );
    await conn.execute(`UPDATE acct_customers SET linked_supplier_id = ? WHERE legal_business_id = ? AND id = ?`, [ins.insertId, businessId, customerId]);
    await audit(conn, businessId, user.id, "PARTY_LINKED", ins.insertId, { supplierId: ins.insertId, customerId, created: "supplier" });
    return `${PAGE}?saved=added-supplier`;
  });
}

/** Take the link away again. Records and past set-offs stay exactly as they are. */
export async function unlinkPartiesAction(form: FormData): Promise<void> {
  const user = await requireAccess("both_sides");
  const businessId = user.legal_business_id;
  const supplierId = Number(form.get("supplier_id"));
  if (!Number.isSafeInteger(supplierId) || supplierId <= 0) redirect(PAGE);

  await inTransaction(PAGE, async (conn) => {
    const [rows] = await conn.execute<Row[]>(`SELECT linked_customer_id FROM acct_suppliers WHERE legal_business_id = ? AND id = ? FOR UPDATE`, [businessId, supplierId]);
    const customerId = Number(rows[0]?.linked_customer_id ?? 0);
    await conn.execute(`UPDATE acct_suppliers SET linked_customer_id = NULL WHERE legal_business_id = ? AND id = ?`, [businessId, supplierId]);
    if (customerId) await conn.execute(`UPDATE acct_customers SET linked_supplier_id = NULL WHERE legal_business_id = ? AND id = ?`, [businessId, customerId]);
    await audit(conn, businessId, user.id, "PARTY_UNLINKED", supplierId, { supplierId, customerId });
    return `${PAGE}?saved=unlinked`;
  });
}

/**
 * Cancel an amount they owe us against an amount we owe them. No cash or bank moves.
 * Each side gets a "set-off" payment on the bills it clears (oldest first among the bills
 * ticked), and one set-off record that posts Payables down / Receivables down.
 */
export async function setOffAction(form: FormData): Promise<void> {
  const user = await requireAccess("both_sides");
  const businessId = user.legal_business_id;
  const supplierId = Number(form.get("supplier_id"));
  const back = `${PAGE}/${supplierId}`;
  const amount = paise(String(form.get("amount") ?? ""));
  const date = String(form.get("setoff_date") ?? "");
  const note = String(form.get("note") ?? "").trim().slice(0, 250);
  const saleIds = new Set(form.getAll("sale_id").map(Number));
  const purchaseIds = new Set(form.getAll("purchase_id").map(Number));

  if (!Number.isSafeInteger(supplierId) || supplierId <= 0) redirect(PAGE);
  if (amount <= 0n) redirect(`${back}?error=Enter+the+amount+to+set+off`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) redirect(`${back}?error=Choose+the+date`);
  // Review D17 (17 Dec 2026), Ravi Shanker Vidapalapati: no money dated after today (money-date.ts, one rule everywhere).
  if (paidDateProblem(date, todayInIndia(), "The set-off")) redirect(`${back}?error=${encodeURIComponent(paidDateProblem(date, todayInIndia(), "The set-off")!)}`);
  if (saleIds.size === 0 || purchaseIds.size === 0) redirect(`${back}?error=Tick+at+least+one+bill+on+each+side`);

  // Change (24 Dec 2026): written by the shared routine (party-setoff.ts), the same one the automatic set-off uses.
  // Before: the steps were here. Now: one place, with the company row locked first, as posting and reversing do.
  await inTransaction(back, async (conn) => {
    try {
      const r = await recordSetoffInTx(conn, { businessId, userId: user.id, supplierId, saleIds, purchaseIds, amount, date, note, auto: false });
      return `${back}?saved=${encodeURIComponent(r!.setoffNo)}`;
    } catch (e) {
      if (e instanceof SetoffStop) throw new Stop(e.message);
      throw e;
    }
  });
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (24 Dec 2026): undo a set-off (by hand or automatic). Its entry in the books is reversed and kept, its
 * payments on both sides are voided, and the reason is kept. If automatic set-off is on, the app may set the bills
 * off again on its next run; the page says so.
 */
export async function cancelSetoffAction(form: FormData): Promise<void> {
  const user = await requireAccess("both_sides");
  const businessId = user.legal_business_id;
  const supplierId = Number(form.get("supplier_id"));
  const setoffId = Number(form.get("setoff_id"));
  const reason = String(form.get("reason") ?? "").trim().slice(0, 250);
  const back = `${PAGE}/${supplierId}`;
  if (!Number.isSafeInteger(supplierId) || supplierId <= 0) redirect(PAGE);
  if (!Number.isSafeInteger(setoffId) || setoffId <= 0) redirect(`${back}?error=That+set-off+was+not+found`);
  if (!reason) redirect(`${back}?error=${encodeURIComponent("Say why the set-off is being undone")}`);
  if (!(await hasSetoffLifecycle(db))) redirect(`${back}?error=${encodeURIComponent("Undoing a set-off needs the database file 155. Run it, then try again.")}`);
  await inTransaction(back, async (conn) => {
    try {
      const r = await cancelSetoffInTx(conn, { businessId, userId: user.id, setoffId, reason });
      return `${back}?saved=${encodeURIComponent(`${r.setoffNo} undone`)}`;
    } catch (e) {
      if (e instanceof SetoffStop) throw new Stop(e.message);
      throw e;
    }
  });
}

/** Owner only (24 Dec 2026): automatic set-off on or off for the company. */
export async function setAutoSetoffAction(form: FormData): Promise<void> {
  const user = await requireAccess("both_sides");
  if (user.role !== "GROUP_OWNER") redirect(`${PAGE}?error=${encodeURIComponent("Only the owner can change this")}`);
  const on = form.get("auto") === "1" ? "1" : "0";
  await inTransaction(PAGE, async (conn) => {
    // D36-02 (25 Dec 2026): the company lock, as a set-off takes it, so a run cannot slip in with the old setting.
    await conn.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [user.legal_business_id]);
    await conn.execute(
      `INSERT INTO acct_business_settings (legal_business_id, setting_key, setting_value, updated_by) VALUES (?, 'setoff_auto', ?, ?)
       ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value), updated_by = VALUES(updated_by)`,
      [user.legal_business_id, on, user.id]);
    await audit(conn, user.legal_business_id, user.id, "PARTY_SETOFF_AUTO_SWITCH", 0, { on: on === "1" });
    return `${PAGE}?saved=${on === "1" ? "auto-on" : "auto-off"}`;
  }, on === "1" ? async () => { await autoSettleAll(db, user.legal_business_id).catch((e) => console.error("Automatic set-off run failed:", e)); } : undefined);
}
