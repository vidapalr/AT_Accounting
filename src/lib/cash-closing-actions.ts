"use server";

import { cashAccountInScope } from "@/lib/scope";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { canRedoCashClosing } from "@/lib/access";
import { saveCashClosingCore } from "@/lib/cash-closing-save";
import { denominationTotal, parseDenominations } from "@/lib/cash-denominations";
import { parseRupees } from "@/lib/cash-math";

const PAGE = "/accounting/cash-closing";
const validDate = (v: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
const todayIso = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);

function go(account: number, date: string, kind: "saved" | "error", message: string): never {
  redirect(`${PAGE}?account=${account}&date=${date}&${kind}=${encodeURIComponent(message.slice(0, 220))}`);
}

export async function closeCashDayAction(formData: FormData) {
  const user = await requireAccess("cash_closing");
  const businessId = user.legal_business_id;
  const text = (n: string) => String(formData.get(n) ?? "").trim();
  const accountId = Number(text("cash_account_id"));
  const date = text("closing_date");
  const note = text("note").slice(0, 300);

  if (!Number.isInteger(accountId) || accountId <= 0) redirect(PAGE);
  if (!(await cashAccountInScope(user, businessId, accountId))) redirect(PAGE);
  if (!validDate(date) || date > todayIso()) go(accountId, todayIso(), "error", "Choose a valid day, not in the future.");

  let counted: bigint, takenOut: bigint, openingTyped: bigint | null = null;
  try {
    counted = parseRupees(text("counted"));
    takenOut = text("taken_out") === "" ? 0n : parseRupees(text("taken_out"));
    if (text("opening") !== "") openingTyped = parseRupees(text("opening"));
  } catch {
    go(accountId, date, "error", "Enter the amounts in rupees, for example 12500 or 12500.50.");
  }

  // Where the cash taken away went: nothing, a bank account, another cash drawer, the owner, or an owner account.
  const toRaw = text("taken_to");
  let takenTo: "BANK" | "OWNER" | "CASH" | null = null;
  let takenBankId: number | null = null;
  let takenCashId: number | null = null;
  let takenOwnerId: number | null = null;
  if (takenOut > 0n) {
    const bank = /^BANK:([1-9]\d*)$/.exec(toRaw);
    const cashTo = /^CASH:([1-9]\d*)$/.exec(toRaw);
    const ownerAcc = /^OWNERACC:([1-9]\d*)$/.exec(toRaw);
    if (toRaw === "OWNER") takenTo = "OWNER";
    else if (bank) { takenTo = "BANK"; takenBankId = Number(bank[1]); }
    else if (cashTo) { takenTo = "CASH"; takenCashId = Number(cashTo[1]); }
    else if (ownerAcc) { takenTo = "OWNER"; takenOwnerId = Number(ownerAcc[1]); }
    else go(accountId, date, "error", "Say where the cash taken away went: a bank account, another cash drawer, or the owner.");
    if (takenBankId !== null) {
      const [b] = await db.execute<RowDataPacket[]>(
        `SELECT id FROM acct_bank_accounts WHERE id = ? AND legal_business_id = ? AND ownership_type = 'BUSINESS' AND status = 'ACTIVE'`,
        [takenBankId, businessId]
      );
      if (b.length !== 1) go(accountId, date, "error", "That bank account cannot be used.");
    }
    if (takenCashId !== null || takenOwnerId !== null) {
      // These two need the database step "076_owner_accounts_cash_destinations".
      try {
        await db.execute(`SELECT taken_cash_id, taken_owner_account_id FROM acct_cash_closings LIMIT 0`);
        if (takenCashId !== null) {
          if (takenCashId === accountId) go(accountId, date, "error", "Pick a different drawer from the one you are closing.");
          const [c] = await db.execute<RowDataPacket[]>(
            `SELECT id FROM acct_cash_accounts WHERE id = ? AND legal_business_id = ? AND status = 'ACTIVE'`,
            [takenCashId, businessId]
          );
          if (c.length !== 1) go(accountId, date, "error", "That cash drawer cannot be used.");
        }
        if (takenOwnerId !== null) {
          const [o] = await db.execute<RowDataPacket[]>(
            `SELECT id FROM acct_owner_accounts WHERE id = ? AND legal_business_id = ? AND status = 'ACTIVE'`,
            [takenOwnerId, businessId]
          );
          if (o.length !== 1) go(accountId, date, "error", "That owner account cannot be used.");
        }
      } catch (e) {
        if (e && typeof e === "object" && "digest" in e && String((e as { digest: unknown }).digest).startsWith("NEXT_REDIRECT")) throw e;
        go(accountId, date, "error", "This needs the new database step (076_owner_accounts_cash_destinations) to be run first.");
      }
    }
  }

  let denomJson: string | null = null;
  try {
    const d = parseDenominations(text("denominations"));
    if (d) {
      if (denominationTotal(d.notes, d.coins) !== counted) {
        go(accountId, date, "error", "The notes do not add up to the amount counted. Please count again.");
      }
      denomJson = JSON.stringify({ notes: d.notes, coins: Number(d.coins) });
    }
  } catch (e) {
    if (e && typeof e === "object" && "digest" in e && String((e as { digest: unknown }).digest).startsWith("NEXT_REDIRECT")) throw e;
    go(accountId, date, "error", "The note counts are not valid. Please count again.");
  }

  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (16 Dec 2026, review D16e): the closing is saved by saveCashClosingCore (cash-closing-save.ts) in one
   * transaction under the company lock. Before: figures read first and saved in separate statements (see there).
   */
  const r = await saveCashClosingCore(db, user, {
    accountId, date, note, counted: counted!, takenOut: takenOut!, openingTyped, takenTo, takenBankId, takenCashId, takenOwnerId, denomJson,
    canRedo: canRedoCashClosing(user.role), undoBooks: text("undo_books") === "1",
  });
  if (r.kind === "saved") revalidatePath(PAGE);
  go(accountId, date, r.kind, r.message);
}
