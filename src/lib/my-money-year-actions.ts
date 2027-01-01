"use server";
/**
 * Author: Ravi Shanker Vidapalapati
 * Created (1 Jan 2027, tracker: My money Year statements): add and remove "earlier this year" income lines (owner
 * only, this owner's own rows). Saved under the owner's My money lock, like every My money save. Personal figures are
 * private: nothing goes to the shared audit log. A removed line is kept, marked REMOVED.
 */
import { revalidatePath } from "next/cache";
import { redirect, unstable_rethrow } from "next/navigation";

import { db } from "@/lib/db";
import { requireGroupOwner } from "@/lib/auth";
import { parseRupees, todayInIndia } from "@/lib/reports/money";
import { rupeesText } from "@/lib/sale-payments";
import { withOwnerLock } from "@/lib/my-money-start-data";
import { isMissingTable } from "@/lib/db-errors";
import { checkYearLine } from "@/lib/my-money-year";

const PAGE = "/accounting/my-money";
const text = (f: FormData, k: string, max: number) => String(f.get(k) ?? "").trim().replace(/\s+/g, " ").slice(0, max);
const back = (year: number, key: "error" | "saved", msg: string): never => {
  if (key === "saved") revalidatePath(PAGE);
  redirect(`${PAGE}?tab=year&year=${year}&${key}=${encodeURIComponent(msg)}`);
};
const NEEDS = "Adding earlier income needs the database step 157_my_money_year_lines. Paste it in the phpMyAdmin SQL tab, then add it again.";

export async function addYearLineAction(form: FormData): Promise<void> {
  const user = await requireGroupOwner();
  const year = Number(form.get("tax_year"));
  if (!Number.isInteger(year) || year < 2020 || year > 2100) redirect(`${PAGE}?tab=year`);
  const kind = text(form, "kind", 20);
  const amountText = text(form, "amount", 20);
  const amount = amountText ? parseRupees(amountText) : null;
  const receivedOn = text(form, "received_on", 10) || null;
  const note = text(form, "note", 300) || null;
  let problem: string | null = null;
  try {
    // The start comes from under the lock, so a start moved at the same moment is seen here.
    problem = await withOwnerLock(db, user.legal_business_id, user.id, async (conn, start) => {
      const p = checkYearLine({ kind, amount, receivedOn, taxYear: year, start, today: todayInIndia() });
      if (p) return p;
      const a = amount as bigint;
      await conn.execute(
        `INSERT INTO acct_personal_year_lines (legal_business_id, owner_user_id, tax_year, kind, amount, received_on, note) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [user.legal_business_id, user.id, year, kind, (a < 0n ? "-" : "") + rupeesText(a < 0n ? -a : a), receivedOn, note]);
      return null;
    });
  } catch (e) {
    unstable_rethrow(e);
    back(year, "error", isMissingTable(e) ? NEEDS : "It could not be saved. Nothing was changed.");
  }
  if (problem) back(year, "error", problem);
  back(year, "saved", "Added.");
}

export async function removeYearLineAction(form: FormData): Promise<void> {
  const user = await requireGroupOwner();
  const year = Number(form.get("tax_year"));
  const id = Number(form.get("id"));
  if (!Number.isInteger(year) || !Number.isInteger(id) || id <= 0) redirect(`${PAGE}?tab=year`);
  let changed = 0;
  try {
    await withOwnerLock(db, user.legal_business_id, user.id, async (conn) => {
      const [r] = await conn.execute(
        `UPDATE acct_personal_year_lines SET status = 'REMOVED' WHERE id = ? AND legal_business_id = ? AND owner_user_id = ? AND tax_year = ? AND status = 'ACTIVE'`,
        [id, user.legal_business_id, user.id, year]);
      changed = Number((r as { affectedRows?: number }).affectedRows ?? 0);
      return null;
    });
  } catch (e) {
    unstable_rethrow(e);
    back(year, "error", isMissingTable(e) ? NEEDS : "It could not be removed. Nothing was changed.");
  }
  back(year, changed ? "saved" : "error", changed ? "Removed." : "That line was already removed or is not yours.");
}
