"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { randomUUID } from "node:crypto";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { canAccess, type Feature } from "@/lib/access";
import { DRAFT_FEATURE, DRAFT_WORDS, draftForm, type DraftKind } from "@/lib/ai/draft-kinds";
import { saveShopSpending } from "@/lib/shop-spending-core";
import { QuickExpenseError } from "@/lib/expense-quick";
import { createSaleAction } from "@/lib/sales-actions";
import { createPurchaseDraftAction } from "@/lib/purchase-actions";
import { savePurchaseOrderAction } from "@/lib/purchase-order-actions";
import { giveStaffAdvanceAction } from "@/lib/staff-advance-actions";
import { markAttendanceAction } from "@/lib/attendance-actions";
import { preparePayrollAction } from "@/lib/payroll-actions";

const PAGE = "/accounting/ai-drafts";
const go = (kind: "saved" | "error", message: string): never => redirect(`${PAGE}?${kind}=${encodeURIComponent(message.slice(0, 250))}`);

/**
 * Approving a draft runs the normal screen's own save code as the person approving, with that screen's own
 * checks and access rules; the screen then opens with the result. A bill, purchase or order lands as a draft
 * on its own screen, to be confirmed there as usual.
 */
export async function approveAiDraftAction(form: FormData): Promise<void> {
  const user = await requireAccess("ai_work");
  const id = Number(form.get("id"));
  const [rows] = await db.execute<RowDataPacket[]>(
    `SELECT id, kind, payload_json FROM acct_ai_drafts WHERE legal_business_id = ? AND id = ? AND status = 'WAITING'`,
    [user.legal_business_id, id]
  );
  const draft = rows[0];
  if (!draft) go("error", "That draft was already handled or is not there.");
  const kind = String(draft.kind) as DraftKind;
  const feature = DRAFT_FEATURE[kind];
  if (feature && !canAccess(user.role, feature as Feature)) go("error", "You are not allowed to approve this kind of draft.");
  const payload = JSON.parse(String(draft.payload_json)) as Record<string, unknown>;

  // Claim it first, so two people pressing Approve cannot both run it.
  const [claim] = await db.execute(
    `UPDATE acct_ai_drafts SET status = 'DONE', decided_by = ?, decided_at = UTC_TIMESTAMP(), result_note = ? WHERE id = ? AND status = 'WAITING'`,
    [user.id, `Approved: ${DRAFT_WORDS[kind]}`.slice(0, 300), id]
  );
  if ((claim as { affectedRows: number }).affectedRows !== 1) go("error", "That draft was already handled.");
  revalidatePath(PAGE);

  if (kind === "NOTE") go("saved", "Marked as read.");
  if (kind === "LETTER") redirect(`/accounting/salaries/${Number(payload.employeeId)}/letters?type=${encodeURIComponent(String(payload.letterType))}`);
  if (kind === "SHOP_SPENDING") {
    try {
      const saved = await saveShopSpending(user, {
        kind: String(payload.kind), note: `${String(payload.note ?? "")} · by the assistant`.slice(0, 200), payee: String(payload.payee ?? ""),
        amount: String(payload.amount), drawerId: Number(payload.drawerId),
      });
      await db.execute(`UPDATE acct_ai_drafts SET result_note = ? WHERE id = ?`, [`Saved as ${saved.expenseNo}`, id]);
      go("saved", `Saved as ${saved.expenseNo}.`);
    } catch (e) {
      if (!(e instanceof QuickExpenseError)) throw e;
      await db.execute(`UPDATE acct_ai_drafts SET status = 'WAITING', decided_by = NULL, decided_at = NULL, result_note = ? WHERE id = ?`, [`Not saved: ${e.message}`.slice(0, 300), id]);
      go("error", `Not saved: ${e.message}`);
    }
  }

  // The normal screen's save code, as this person. It opens its own screen with the result.
  const fields = draftForm(kind, payload, randomUUID());
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  switch (kind) {
    case "SALE": return createSaleAction(fd);
    case "PURCHASE": return createPurchaseDraftAction(fd);
    case "PURCHASE_ORDER": return savePurchaseOrderAction(fd);
    case "STAFF_ADVANCE": return giveStaffAdvanceAction(fd);
    case "ATTENDANCE": return markAttendanceAction(fd);
    case "PAYROLL": return preparePayrollAction(fd);
    default: go("error", "This kind of draft cannot be approved here.");
  }
}

export async function rejectAiDraftAction(form: FormData): Promise<void> {
  const user = await requireAccess("ai_work");
  await db.execute(
    `UPDATE acct_ai_drafts SET status = 'REJECTED', decided_by = ?, decided_at = UTC_TIMESTAMP(), result_note = 'Not wanted' WHERE legal_business_id = ? AND id = ? AND status = 'WAITING'`,
    [user.id, user.legal_business_id, Number(form.get("id"))]
  );
  revalidatePath(PAGE);
  go("saved", "Draft thrown away. Nothing was changed.");
}
