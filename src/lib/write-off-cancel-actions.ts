"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireGroupOwner } from "@/lib/auth";
import { autoReverseForEdit } from "@/lib/ledger/reverse-in-tx";
import { todayInIndia } from "@/lib/reports/money";
import { moveBack } from "@/lib/batches";
import { parsePaise, parseQtyMilli } from "@/lib/returns-math";

const PAGE = "/accounting/returns";
type Row = RowDataPacket & Record<string, string | number | null>;

const done = (kind: "saved" | "error", message: string): never =>
  redirect(`${PAGE}?${kind}=${encodeURIComponent(message.slice(0, 300))}`);

/**
 * Owner only. Cancels a damaged / lost write-off made by mistake: the pieces come back into stock
 * at the cost they left at, and the record is marked cancelled. If its journal is already posted,
 * it is reversed in the same step (the old entry stays in the books, marked reversed).
 */
export async function cancelWriteOffAction(formData: FormData) {
  const user = await requireGroupOwner();
  const businessId = user.legal_business_id;
  const id = Number(formData.get("damage_id"));
  if (!Number.isInteger(id) || id <= 0) done("error", "That write-off was not found.");

  let message = "";
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    await conn.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [businessId]);
    const [rows] = await conn.execute<Row[]>(
      `SELECT id, division_id, location_id, variant_id, quantity, unit_cost, total_cost, reason, status,
              DATE_FORMAT(damage_date, '%Y-%m-%d') AS d
         FROM acct_stock_damages WHERE id = ? AND legal_business_id = ? FOR UPDATE`,
      [id, businessId]
    );
    const w = rows[0];
    if (!w) throw new Error("That write-off was not found.");
    if (w.status !== "POSTED") throw new Error("That write-off is already cancelled.");

    const undone = await autoReverseForEdit(conn, { businessId, userId: user.id, sourceType: "STOCK_DAMAGE", sourceId: id, reason: `Write-off ${id} cancelled` });
    if (!undone.ok) {
      throw new Error(undone.reason === "period-closed"
        ? `The write-off is in a closed month (${undone.journalNo ?? ""}). Open that month first, then cancel again.`
        : "The write-off could not be taken out of the books. Nothing was changed.");
    }
    await conn.execute(`UPDATE acct_stock_damages SET status = 'VOID' WHERE id = ?`, [id]);
    // Back into the same batches it left from, so an expired batch stays expired and is not sold by mistake.
    await moveBack(conn, {
      businessId, divisionId: Number(w.division_id), locationId: Number(w.location_id), variantId: Number(w.variant_id),
      date: todayInIndia(), movementType: "ADJUSTMENT_IN", sourceType: "STOCK_DAMAGE_CANCEL", sourceId: id, sourceLineId: id,
      qtyMilli: parseQtyMilli(String(w.quantity)), unitCost: String(w.unit_cost), totalPaise: parsePaise(String(w.total_cost)),
      remarks: `Write-off ${id} cancelled`, userId: user.id,
    }, { sourceType: "STOCK_DAMAGE", sourceId: id, sourceLineId: id, movementType: "ADJUSTMENT_OUT" });
    // If it came from a stock count, mark that line as no longer written off.
    await conn.execute(
      `UPDATE acct_stock_count_lines SET written_off = 0, damage_id = NULL WHERE damage_id = ? AND legal_business_id = ?`,
      [id, businessId]
    );
    await conn.execute(
      `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json)
       VALUES (?, ?, 'STOCK_WRITE_OFF_CANCELLED', 'STOCK_DAMAGE', ?, ?)`,
      [businessId, user.id, id, JSON.stringify({ quantity: String(w.quantity), cost: String(w.total_cost) })]
    );
    await conn.commit();
    message = `Write-off cancelled. ${String(w.quantity)} piece(s) are back in stock${undone.reversed ? " and its entry in the books is reversed" : ""}.`;
  } catch (error) {
    await conn.rollback().catch(() => {});
    const known = error instanceof Error && /write-off/i.test(error.message);
    if (!known) console.error("Cancel write-off failed:", error);
    message = known ? (error as Error).message : "Could not cancel the write-off. Nothing was changed.";
    conn.release();
    revalidatePath(PAGE);
    done("error", message);
  }
  conn.release();
  revalidatePath(PAGE);
  revalidatePath("/accounting/stock");
  done("saved", message);
}
