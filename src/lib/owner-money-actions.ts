"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { PoolConnection } from "mysql2/promise";
import type { ResultSetHeader, RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireGroupOwner } from "@/lib/auth";
import { businessTaxOnSameDay } from "@/lib/tax/challan-save";
import { nextCode } from "@/lib/codes";
import { audit } from "@/lib/audit";

const PAGE = "/accounting/owner-money";
type Row = RowDataPacket & Record<string, string | number | null>;
const todayIso = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
const isRedirect = (e: unknown) =>
  typeof (e as { digest?: unknown })?.digest === "string" && String((e as { digest: string }).digest).startsWith("NEXT_REDIRECT");
class Stop extends Error {}

function paise(value: string): bigint {
  const m = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(value.replace(/,/g, "").trim());
  return m ? BigInt(m[1]) * 100n + BigInt((m[2] ?? "").padEnd(2, "0") || "0") : -1n;
}
const rupees = (p: bigint) => `${p / 100n}.${String(p % 100n).padStart(2, "0")}`;

/** The owner records money put into, or taken out of, a business bank or cash account. */
export async function recordOwnerMoneyAction(form: FormData): Promise<void> {
  const user = await requireGroupOwner();
  const businessId = user.legal_business_id;
  const text = (n: string) => String(form.get(n) ?? "").trim();
  const direction = text("direction") === "OUT" ? "OUT" : "IN";
  const amount = paise(text("amount"));
  const date = text("entry_date");
  const note = text("note").slice(0, 300);
  const reference = text("reference").slice(0, 80);
  const account = /^(CASH|BANK):([1-9]\d*)$/.exec(text("account"));
  const how = text("how");
  const place = parsePlace(text("place"));
  const fail = (m: string) => redirect(`${PAGE}?error=${encodeURIComponent(m)}`);

  if (amount <= 0n) fail("Type the amount in rupees");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > todayIso()) fail("Check the date");
  if (!account) fail("Choose the bank or cash account");
  const [, kind, accountId] = account!;
  const allowed = kind === "CASH" ? ["CASH"] : ["UPI", "BANK_TRANSFER", "CHEQUE"];
  if (!allowed.includes(how)) fail(kind === "CASH" ? "A cash drawer is used with cash" : "A bank is used with UPI, bank transfer or cheque");

  const conn: PoolConnection = await db.getConnection();
  let target = `${PAGE}?error=${encodeURIComponent("It could not be saved. Nothing was changed.")}`;
  try {
    await conn.beginTransaction();
    /*
     * Author: Ravi Shanker Vidapalapati
     * Change (16 Dec 2026, tracker 1.61 review D16b): the company lock is the FIRST statement of the save. Before: the
     * account was read first and the lock taken later, so the database's view of the data was fixed before the lock
     * and the tax check below could miss a tax payment saved meanwhile. Now: lock first; the check also reads the
     * newest saved data (a locking read in businessTaxOnSameDay).
     */
    await conn.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [businessId]);
    let bankId: number | null = null;
    let cashId: number | null = null;
    if (kind === "CASH") {
      const [r] = await conn.execute<Row[]>(`SELECT id FROM acct_cash_accounts WHERE legal_business_id = ? AND id = ? AND status = 'ACTIVE'`, [businessId, Number(accountId)]);
      if (r.length !== 1) throw new Stop("That cash drawer cannot be used");
      cashId = Number(accountId);
    } else {
      const [r] = await conn.execute<Row[]>(
        `SELECT id FROM acct_bank_accounts WHERE legal_business_id = ? AND id = ? AND ownership_type = 'BUSINESS' AND status = 'ACTIVE'`,
        [businessId, Number(accountId)]
      );
      if (r.length !== 1) throw new Stop("That bank account cannot be used");
      bankId = Number(accountId);
    }
    // Which place the money is for (migration 129). A shop's cash drawer decides it by itself.
    let divisionId = place.divisionId;
    let branchId = place.branchId;
    if (cashId !== null) {
      const [d] = await conn.execute<Row[]>(`SELECT division_id, branch_id FROM acct_cash_accounts WHERE id = ?`, [cashId]);
      const drawer = { d: d[0]?.division_id === null ? null : Number(d[0]?.division_id), b: d[0]?.branch_id === null ? null : Number(d[0]?.branch_id) };
      if (drawer.b !== null || drawer.d !== null) {
        if (branchId !== null && branchId !== drawer.b) throw new Stop("That cash drawer belongs to another branch. Choose that branch, or leave the place as Group.");
        if (branchId === null && divisionId !== null && drawer.d !== null && divisionId !== drawer.d) throw new Stop("That cash drawer belongs to another division.");
        divisionId = drawer.d;
        branchId = drawer.b;
      }
    }
    const placeOk = await checkPlace(conn, businessId, divisionId, branchId);
    if (!placeOk.ok) throw new Stop(placeOk.message);
    divisionId = placeOk.divisionId;
    /*
     * Author: Ravi Shanker Vidapalapati
     * Change (16 Dec 2026, tracker 1.61 review D16-01): the other order of the tax double-booking check. Before: money
     * taken out was saved even when an income tax payment of the same date and amount had already been booked from the
     * business (as drawings), so the same withdrawal could be in the books twice. Now: it is refused unless the person
     * ticks that it is a separate withdrawal. Read under the company lock, so it cannot cross a tax save.
     */
    if (direction === "OUT" && text("separate_payment") !== "1") {
      const clash = await businessTaxOnSameDay(conn, businessId, date, amount);
      if (clash) throw new Stop(`An ${clash} of the same amount on the same day is already in the books from the business (Tax > Tax paid). Do not enter it again here. If this is a different withdrawal, tick "Not the income tax" and save again.`);
    }
    const no = await nextCode(conn, { table: "acct_owner_money", column: "entry_no", prefix: "OWN-", width: 4, where: "legal_business_id = ?", params: [businessId] });
    const [ins] = await conn.execute<ResultSetHeader>(
      `INSERT INTO acct_owner_money (legal_business_id, entry_no, direction, entry_date, amount, account_kind, bank_account_id, cash_account_id, payment_method, reference, note, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [businessId, no, direction, date, rupees(amount), kind, bankId, cashId, how, reference || null, note || null, user.id]
    );
    // Optional: the owner account this money came from or went to (needs migration 076).
    const ownerAcc = /^[1-9]\d*$/.test(text("owner_account")) ? Number(text("owner_account")) : null;
    if (ownerAcc !== null) {
      const [oa] = await conn.execute<Row[]>(`SELECT id FROM acct_owner_accounts WHERE legal_business_id = ? AND id = ? AND status = 'ACTIVE'`, [businessId, ownerAcc]);
      if (oa.length !== 1) throw new Stop("That owner account cannot be used");
      await conn.execute(`UPDATE acct_owner_money SET owner_account_id = ? WHERE id = ?`, [ownerAcc, ins.insertId]);
    }
    if (divisionId !== null || branchId !== null) {
      await conn.execute(`UPDATE acct_owner_money SET division_id = ?, branch_id = ? WHERE id = ?`, [divisionId, branchId, ins.insertId]).catch((e) => {
        if ((e as { code?: string }).code !== "ER_BAD_FIELD_ERROR") throw e; // before migration 129: saved as Group
      });
    }
    await conn.execute(
      `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, 'OWNER_MONEY_RECORDED', 'OWNER_MONEY', ?, ?)`,
      [businessId, user.id, ins.insertId, JSON.stringify({ entryNo: no, direction, amount: rupees(amount) })]
    );
    await conn.commit();
    target = `${PAGE}?saved=${encodeURIComponent(`${no}: ₹${Number(rupees(amount)).toLocaleString("en-IN")} ${direction === "IN" ? "put in" : "taken out"}. It reaches the books by itself.`)}`;
  } catch (error) {
    await conn.rollback().catch(() => {});
    if (isRedirect(error)) throw error;
    if (error instanceof Stop) target = `${PAGE}?error=${encodeURIComponent(error.message)}`;
    else console.error("Owner money failed:", error);
  } finally {
    conn.release();
  }
  revalidatePath(PAGE);
  revalidatePath("/accounting/account-balances");
  redirect(target);
}

/** "G" = group, "D:3" = division 3, "B:7" = branch 7. */
function parsePlace(raw: string): { divisionId: number | null; branchId: number | null } {
  const m = /^(D|B):([1-9]\d*)$/.exec(raw);
  if (!m) return { divisionId: null, branchId: null };
  return m[1] === "D" ? { divisionId: Number(m[2]), branchId: null } : { divisionId: null, branchId: Number(m[2]) };
}

/** The place must be this company's; a branch brings its division. */
async function checkPlace(conn: PoolConnection, businessId: number, divisionId: number | null, branchId: number | null):
  Promise<{ ok: true; divisionId: number | null } | { ok: false; message: string }> {
  if (branchId !== null) {
    const [b] = await conn.execute<Row[]>(`SELECT division_id FROM acct_branches WHERE legal_business_id = ? AND id = ?`, [businessId, branchId]);
    if (b.length !== 1) return { ok: false, message: "That branch cannot be used" };
    return { ok: true, divisionId: b[0].division_id === null ? null : Number(b[0].division_id) };
  }
  if (divisionId !== null) {
    const [d] = await conn.execute<Row[]>(`SELECT id FROM acct_divisions WHERE legal_business_id = ? AND id = ?`, [businessId, divisionId]);
    if (d.length !== 1) return { ok: false, message: "That division cannot be used" };
  }
  return { ok: true, divisionId };
}

/**
 * Sets the place of an owner money entry made before places were asked (or chosen wrongly). The books do not
 * change; the place is for Money in each place. Old and new place go to the change history.
 */
export async function setOwnerMoneyPlaceAction(form: FormData): Promise<void> {
  const user = await requireGroupOwner();
  const businessId = user.legal_business_id;
  const entryId = Number(form.get("entry_id"));
  const place = parsePlace(String(form.get("place") ?? ""));
  const back = (q: string) => redirect(`${PAGE}?${q}#history`);
  if (!Number.isSafeInteger(entryId) || entryId <= 0) back(`error=${encodeURIComponent("Entry not found")}`);
  const conn: PoolConnection = await db.getConnection();
  let target = `error=${encodeURIComponent("It could not be saved. Nothing was changed.")}`;
  try {
    await conn.beginTransaction();
    const [rows] = await conn.execute<Row[]>(
      `SELECT o.entry_no, o.division_id, o.branch_id, o.cash_account_id, c.branch_id AS drawer_branch
         FROM acct_owner_money o LEFT JOIN acct_cash_accounts c ON c.id = o.cash_account_id
        WHERE o.legal_business_id = ? AND o.id = ? FOR UPDATE`,
      [businessId, entryId]
    );
    const row = rows[0];
    if (!row) throw new Stop("Entry not found");
    if (row.drawer_branch !== null && row.drawer_branch !== undefined && place.branchId !== Number(row.drawer_branch)) {
      throw new Stop(`${row.entry_no} went through a shop's cash drawer, so its place is that shop.`);
    }
    const ok = await checkPlace(conn, businessId, place.divisionId, place.branchId);
    if (!ok.ok) throw new Stop(ok.message);
    const before = { divisionId: row.division_id === null ? null : Number(row.division_id), branchId: row.branch_id === null ? null : Number(row.branch_id) };
    const after = { divisionId: ok.divisionId, branchId: place.branchId };
    if (before.divisionId === after.divisionId && before.branchId === after.branchId) throw new Stop("That is already its place.");
    await conn.execute(`UPDATE acct_owner_money SET division_id = ?, branch_id = ? WHERE legal_business_id = ? AND id = ?`, [after.divisionId, after.branchId, businessId, entryId]);
    await audit(conn, { businessId, userId: user.id, action: "owner_money.place", subject: "owner_money", subjectId: entryId, details: { entryNo: row.entry_no, before, after } });
    await conn.commit();
    target = `saved=${encodeURIComponent(`${row.entry_no}: place saved. Money in each place now shows it there.`)}`;
  } catch (error) {
    await conn.rollback().catch(() => {});
    if (isRedirect(error)) throw error;
    if (error instanceof Stop) target = `error=${encodeURIComponent(error.message)}`;
    else if ((error as { code?: string }).code === "ER_BAD_FIELD_ERROR") target = `error=${encodeURIComponent("Run migration file 129_owner_money_place.sql in phpMyAdmin first.")}`;
    else console.error("Owner money place failed:", error);
  } finally {
    conn.release();
  }
  revalidatePath(PAGE);
  revalidatePath("/accounting/money-by-place");
  back(target);
}
