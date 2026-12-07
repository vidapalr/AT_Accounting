"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { getActiveDivisionId } from "@/lib/division-context";
import { scopeOf } from "@/lib/scope";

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
