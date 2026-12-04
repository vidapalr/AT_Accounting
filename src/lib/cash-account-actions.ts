"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireGroupOwner } from "@/lib/auth";
import { createCashDrawer, DrawerError, type CashType } from "@/lib/cash-drawers";

const PAGE = "/accounting/cash-accounts";
const TYPES = new Set<CashType>(["SHOP_CASH", "PETTY_CASH", "OWNER_HELD", "OTHER"]);

const field = (form: FormData, key: string) => {
  const v = form.get(key);
  return typeof v === "string" ? v.trim() : "";
};

/**
 * Add a cash drawer. Codes are automatic (owner's rule): the drawer code and its ledger code are made by the app, or
 * an unused asset account made by hand can be linked. "Where" is one choice: a branch (its division follows) or group.
 */
export async function createCashAccountAction(form: FormData) {
  const user = await requireGroupOwner();
  const businessId = user.legal_business_id;
  const name = field(form, "cash_name");
  const type = field(form, "cash_type") as CashType;
  const where = field(form, "where"); // "group" or "branch:<id>"
  const custodian = field(form, "custodian_name");
  const notes = field(form, "notes");
  const ledger = field(form, "ledger"); // "new" or an account id
  const branchId = /^branch:[1-9]\d*$/.test(where) ? Number(where.slice(7)) : null;
  const useAccountId = /^[1-9]\d*$/.test(ledger) ? Number(ledger) : null;

  if (name.length < 3 || name.length > 150 || !TYPES.has(type) || (where !== "group" && branchId === null) || custodian.length > 150 || notes.length > 1000
      || (["SHOP_CASH", "PETTY_CASH"].includes(type) && branchId === null) || (type === "OWNER_HELD" && branchId !== null)) {
    redirect(`${PAGE}?result=invalid`);
  }

  const conn = await db.getConnection();
  let result = "failed";
  let why = "";
  try {
    await conn.beginTransaction();
    await conn.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [businessId]);
    let divisionId: number | null = null;
    if (branchId !== null) {
      const [b] = await conn.execute<RowDataPacket[]>(`SELECT division_id FROM acct_branches WHERE id = ? AND legal_business_id = ? AND status = 'ACTIVE'`, [branchId, businessId]);
      if (!b[0]) throw new DrawerError("That branch is not active.");
      divisionId = Number(b[0].division_id);
    }
    await createCashDrawer(conn, { businessId, userId: user.id, name, type, divisionId, branchId, custodian: custodian || "Shop staff", notes, useAccountId });
    await conn.commit();
    result = "created";
  } catch (e) {
    await conn.rollback().catch(() => {});
    if (e instanceof DrawerError) {
      result = "problem";
      why = e.message;
    } else {
      console.error("Cash account creation failed:", e);
    }
  } finally {
    conn.release();
  }
  if (result === "created") {
    revalidatePath(PAGE);
    revalidatePath("/accounting/chart-of-accounts");
  }
  redirect(`${PAGE}?result=${result}${why ? `&why=${encodeURIComponent(why)}` : ""}`);
}
