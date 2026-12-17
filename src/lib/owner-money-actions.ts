"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { PoolConnection } from "mysql2/promise";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireGroupOwner } from "@/lib/auth";
import { saveOwnerMoneyCore } from "@/lib/owner-money-save";
import { moneyFormKey } from "@/lib/operation-keys";
import { WAITING_TO_CONFIRM } from "@/lib/commit-recovery";
import { refreshPages } from "@/lib/refresh-pages";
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
  const text = (n: string) => String(form.get(n) ?? "").trim();
  // Review D16e (16 Dec 2026): no default; a missing or unknown direction is refused by the save.
  const direction = text("direction") as "IN" | "OUT";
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

  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (16 Dec 2026, tracker 1.70): the save is saveOwnerMoneyCore (owner-money-save.ts), with the form's one-time
   * reference required. Before: saved here with no reference (a double click saved twice).
   */
  let target: string;
  try {
    const r = await saveOwnerMoneyCore(db, user, {
      direction, amount, date, note, reference, kind: kind as "CASH" | "BANK", accountId: Number(accountId), how, place,
      separate: text("separate_payment") === "1", ownerAccountId: /^[1-9]\d*$/.test(text("owner_account")) ? Number(text("owner_account")) : null,
      opKey: moneyFormKey(form),
    });
    target = r.outcome === "saved"
      ? `${PAGE}?saved=${encodeURIComponent(`${r.no}: ₹${Number(rupees(amount)).toLocaleString("en-IN")} ${direction === "IN" ? "put in" : "taken out"}. It reaches the books by itself.`)}`
      : r.outcome === "already" ? `${PAGE}?saved=${encodeURIComponent(`Already saved as ${r.no} (the form was sent twice). Nothing was added twice.`)}`
      : r.outcome === "needs-check" ? `${PAGE}?error=${encodeURIComponent(`This form was saved before as ${r.no}, but that entry now differs (${r.reason}). Nothing was saved again; check it in the list.`)}`
      : `${PAGE}?error=${encodeURIComponent(r.message)}`;
  } catch (error) {
    // Review D16e (16 Dec 2026): never "nothing was changed" unless that was established; the save routine has
    // already checked its reference after any error inside it, so an error here is one it could not settle.
    console.error("Owner money failed:", error);
    target = `${PAGE}?error=${encodeURIComponent(WAITING_TO_CONFIRM)}`;
  }
  refreshPages(PAGE, "/accounting/account-balances");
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
  // Review D16e (16 Dec 2026): after an unclear error it is not known whether the change was saved; say so.
  let target = `error=${encodeURIComponent("It could not be confirmed whether the place was changed. Look at the place the list shows now before changing it again.")}`;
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
