"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { getActiveDivisionId } from "@/lib/division-context";
import { locationInScope, scopeOf } from "@/lib/scope";
import { applyStockDamage, UserError } from "@/lib/stock-damage";
import { parseQtyMilli } from "@/lib/returns-math";

const PAGE = "/accounting/expiry";
const go = (result: string): never => redirect(`${PAGE}?result=${result}#items`);

/** Who may switch batches on or off: products "see and change", for the whole group. */
async function editor() {
  const user = await requireAccess("products");
  if (!scopeOf(user).all) go("not-allowed");
  return user;
}

/** Switch "has batch and expiry" on or off for one item. Stock already recorded is kept. */
export async function setBatchTrackingAction(form: FormData): Promise<void> {
  const user = await editor();
  const id = Number(form.get("variant_id"));
  const on = form.get("on") === "1";
  if (!Number.isSafeInteger(id) || id <= 0) go("missing");
  try {
    const [r] = await db.execute<RowDataPacket[] & { affectedRows?: number }>(
      `UPDATE acct_product_variants SET track_batches = ? WHERE legal_business_id = ? AND id = ?`,
      [on ? 1 : 0, user.legal_business_id, id]
    );
    if (!(r as unknown as { affectedRows: number }).affectedRows) go("missing");
  } catch (e) {
    if ((e as { digest?: string }).digest?.startsWith("NEXT_REDIRECT")) throw e;
    go("no-table");
  }
  await db.execute(
    `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, ?, 'PRODUCT_VARIANT', ?, '{}')`,
    [user.legal_business_id, user.id, on ? "BATCHES_ON" : "BATCHES_OFF", id]
  ).catch(() => {});
  revalidatePath(PAGE);
  go(on ? "on" : "off");
}

/** Switch it on for every item of the division being worked in (a pharmacy). */
export async function batchesForWholeDivisionAction(): Promise<void> {
  const user = await editor();
  const divisionId = await getActiveDivisionId(user);
  try {
    await db.execute(`UPDATE acct_product_variants SET track_batches = 1 WHERE legal_business_id = ? AND division_id = ? AND status = 'ACTIVE'`, [user.legal_business_id, divisionId]);
  } catch {
    go("no-table");
  }
  await db.execute(
    `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, 'BATCHES_ON_DIVISION', 'DIVISION', ?, '{}')`,
    [user.legal_business_id, user.id, divisionId]
  ).catch(() => {});
  revalidatePath(PAGE);
  go("all-on");
}

const back = (kind: "note" | "error", text: string): never => redirect(`${PAGE}?${kind}=${encodeURIComponent(text.slice(0, 300))}`);

/**
 * Stock > Expiring soon: write off one batch at one place (expired or spoilt packs). The whole quantity there
 * unless fewer are typed. Valued at the item's average cost at that place, like every write-off; the owner can
 * cancel it on Returns, and the packs then come back to the same batch (still expired, so still not sellable).
 */
export async function writeOffBatchAction(form: FormData): Promise<void> {
  const user = await requireAccess("returns");
  const businessId = user.legal_business_id;
  const batchId = Number(form.get("batch_id"));
  const locationId = Number(form.get("location_id"));
  const typed = String(form.get("quantity") ?? "").trim();
  if (!Number.isSafeInteger(batchId) || batchId <= 0 || !Number.isSafeInteger(locationId) || locationId <= 0) back("error", "That batch was not found.");
  if (!(await locationInScope(user, businessId, locationId))) back("error", "That place is not one you work in.");

  let message = "";
  let ok = false;
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    try {
      const [rows] = await conn.execute<RowDataPacket[]>(
        `SELECT b.id, b.batch_no, b.variant_id, DATE_FORMAT(b.expiry_date, '%m/%Y') AS exp,
                b.expiry_date <= CURDATE() AS expired,
                CAST(COALESCE((SELECT SUM(m.quantity_change) FROM acct_stock_movements m
                  WHERE m.legal_business_id = b.legal_business_id AND m.location_id = ? AND m.batch_id = b.id), 0) AS CHAR) AS qty
           FROM acct_stock_batches b WHERE b.id = ? AND b.legal_business_id = ? FOR UPDATE`,
        [locationId, batchId, businessId]
      );
      const b = rows[0];
      if (!b) throw new UserError("That batch was not found.");
      const there = String(b.qty).startsWith("-") ? 0n : parseQtyMilli(String(b.qty));
      if (there === 0n) throw new UserError(`Nothing of batch ${b.batch_no} is left at that place (already written off or sent back?).`);
      let qty = there;
      if (typed !== "") {
        try { qty = parseQtyMilli(typed); } catch { throw new UserError("Type how many packs, for example 3."); }
        if (qty <= 0n) throw new UserError("Type how many packs, for example 3.");
        if (qty > there) throw new UserError(`Only ${Number(b.qty)} of batch ${b.batch_no} are at that place.`);
      }
      const label = `batch ${b.batch_no}${b.exp ? ` (exp ${b.exp})` : ""}`;
      const done = await applyStockDamage(conn, {
        businessId, userId: user.id, locationId, variantId: Number(b.variant_id),
        date: new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date()),
        reason: Number(b.expired) === 1 ? "OTHER" : "DAMAGED",
        remarks: `${Number(b.expired) === 1 ? "Expired" : "Written off"} ${label}`,
        qtyMilli: qty, batchId,
      });
      await conn.commit();
      ok = true;
      const n = Number(qty) / 1000;
      const rupees = (Number(done.totalCost) / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 });
      message = `${n} of ${label} written off (₹${rupees} at cost). The owner can cancel it on Returns if it was a mistake.`;
    } catch (e) {
      await conn.rollback();
      if (e instanceof UserError) message = e.message;
      else { console.error("Batch write-off failed:", e); message = "Could not write it off. Nothing was changed."; }
    }
  } finally {
    conn.release();
  }
  revalidatePath(PAGE);
  revalidatePath("/accounting/returns");
  back(ok ? "note" : "error", message);
}
