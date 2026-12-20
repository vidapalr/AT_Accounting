"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { canAccess, type Feature } from "@/lib/access";
import { DRAFT_FEATURE, draftForm, draftOutcome, type DraftKind } from "@/lib/ai/draft-kinds";
import { isRedirectError } from "next/dist/client/components/redirect-error";
import { getURLFromRedirectError } from "next/dist/client/components/redirect";
import { saveShopSpending } from "@/lib/shop-spending-core";
import { sendShopSpendingForApproval, shopSpendingNeedsApproval } from "@/lib/shop-spending-approval";
import { aiDraftKey, aiDraftRequestKey, findOperation, uuidFromKey } from "@/lib/operation-keys";
import { spendingRoute } from "@/lib/ai/spending-route";
import { claimDraftAttempt, finishDraftAttempt } from "@/lib/ai/draft-attempt";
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
 * checks and access rules. The draft moves WAITING/FAILED -> PROCESSING (so two presses cannot both run it),
 * then DONE with a link to the record made, or FAILED with the screen's reason so it can be approved again.
 */
export async function approveAiDraftAction(form: FormData): Promise<void> {
  const user = await requireAccess("ai_work");
  const id = Number(form.get("id"));
  const [rows] = await db.execute<RowDataPacket[]>(
    `SELECT id, kind, payload_json, status FROM acct_ai_drafts WHERE legal_business_id = ? AND id = ?`,
    [user.legal_business_id, id]
  );
  const draft = rows[0];
  if (!draft || !["WAITING", "FAILED"].includes(String(draft.status))) go("error", "That draft was already handled or is being saved.");
  const kind = String(draft.kind) as DraftKind;
  const feature = DRAFT_FEATURE[kind];
  // Review D25 (AI-04, 20 Dec 2026), Ravi Shanker Vidapalapati: approving makes the record, so the person needs EDIT on
  // that screen. Before: VIEW was enough here (a see-only login could approve a spending draft).
  if (feature && !canAccess(user, feature as Feature, "EDIT")) go("error", "You are not allowed to approve this kind of draft.");
  const payload = JSON.parse(String(draft.payload_json)) as Record<string, unknown>;

  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (14 Dec 2026, tracker 1.59 part 3, review 3.4 / D2-05): claim and finish go through draft-attempt.ts.
   * Before: finished by draft id only, so a slow older attempt could overwrite a newer one's result. Now: the claim
   * returns this attempt's number and only that attempt, still PROCESSING, may write the result.
   */
  const attempt = await claimDraftAttempt(db, user.legal_business_id, id, user.id).catch((e: { code?: string }) => {
    if (e.code === "ER_BAD_FIELD_ERROR") go("error", "Run the database step 103_ai_draft_outcome in phpMyAdmin first.");
    throw e;
  });
  if (attempt === null) go("error", "That draft was already handled or is being saved.");
  const finish = async (ok: boolean, note: string, link: string | null) => {
    const current = await finishDraftAttempt(db, user.legal_business_id, id, attempt!, ok, note, link);
    revalidatePath(PAGE);
    if (!current) {
      /*
       * Author: Ravi Shanker Vidapalapati
       * Change (14 Dec 2026, tracker 1.59 part 4, review 4.2): an attempt that is no longer current shows the draft's
       * latest saved result, not its own. Before: its own message (for example "Not saved") was shown although a newer
       * attempt had saved it. Now: the stored status and note are read back and shown, and this attempt stops here.
       */
      console.warn(`AI draft ${id}: attempt ${attempt} finished after a newer attempt or a put-back; its result was not written (${note})`);
      const [latest] = await db.execute<RowDataPacket[]>(
        `SELECT status, result_note FROM acct_ai_drafts WHERE legal_business_id = ? AND id = ?`, [user.legal_business_id, id]);
      const st = String(latest[0]?.status ?? "");
      const said = String(latest[0]?.result_note ?? "");
      if (st === "DONE") go("saved", `This draft was already finished by a later approval: ${said}`);
      if (st === "PROCESSING") go("error", "This draft is being saved by a later approval. Refresh in a moment to see the result.");
      go("error", `This approval took too long and was replaced. The draft now says: ${said || st}. Check it before approving again.`);
    }
  };

  if (kind === "NOTE") { await finish(true, "Read", null); go("saved", "Marked as read."); }
  if (kind === "LETTER") {
    const link = `/accounting/salaries/${Number(payload.employeeId)}/letters?type=${encodeURIComponent(String(payload.letterType))}`;
    await finish(true, "Opened the letter to save and send", link);
    redirect(link);
  }
  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (14 Dec 2026, tracker 1.54, review 03 and 05): shop spending from the assistant.
   * Before: saved straight away with no spending limit, and with no fixed reference (a second approve after a
   * timeout could save it twice). Now: the same limit as the Shop spending screen (above it, the draft is sent to
   * Approvals instead of saved), and the draft's fixed reference ai-draft-<id> stops a second save.
   * Why: the assistant must not be a way round the limit or a way to book money twice.
   */
  if (kind === "SHOP_SPENDING") {
    try {
      const amountText = String(payload.amount ?? "");
      if (!/^\d{1,9}(\.\d{1,2})?$/.test(amountText)) throw new QuickExpenseError("The amount is not valid.");
      const [w, f = ""] = amountText.split(".");
      const paise = BigInt(w) * 100n + BigInt(f.padEnd(2, "0"));
      const note = `${String(payload.note ?? "")} · from assistant draft #${id}`.slice(0, 200);
      /*
       * Author: Ravi Shanker Vidapalapati
       * Change (14 Dec 2026, tracker 1.59 part 2, review 3.1): what this draft already did is checked FIRST
       * (findOperation), before any limit is worked out; the request and the direct save use the same reference
       * ai-draft-<id> (the older ai-draft-<id>-request is still looked for). Before (morning): the limit was worked
       * out again on each try, so after a limit or role change a draft that had sent a request could also be saved.
       * Now: one draft, one outcome. Needs migration 135; without it each try decides afresh, as before.
       */
      const done = await findOperation(db, user.legal_business_id, [aiDraftKey(id), aiDraftRequestKey(id)]);
      const needs = done ? false : await shopSpendingNeedsApproval(user, paise);
      const route = spendingRoute(done, () => needs);
      if (route === "already-requested" || route === "already-saved") {
        const msg = route === "already-requested"
          ? "Already sent for approval. Nothing was sent twice. Follow it on the Approvals page."
          : `Already saved${done?.recordNo ? ` as ${done.recordNo}` : ""}. Nothing was saved twice.`;
        await finish(true, route === "already-requested" ? "Already sent for approval" : "Already saved", route === "already-requested" ? "/accounting/approvals" : "/accounting/expenses");
        go("saved", msg);
      }
      if (route === "request") {
        const sentNow = await sendShopSpendingForApproval(user, { kind: String(payload.kind), note, payee: String(payload.payee ?? ""), amount: amountText, drawer: Number(payload.drawerId), opKey: aiDraftKey(id) }, paise);
        await finish(true, sentNow ? "Above your limit: sent for approval" : "Already sent for approval", "/accounting/approvals");
        go("saved", sentNow
          ? "That is above your limit, so it was sent for approval instead of being saved. Follow it on the Approvals page."
          : "Already sent for approval. Nothing was sent twice. Follow it on the Approvals page.");
      }
      const saved = await saveShopSpending(user, {
        kind: String(payload.kind), note, payee: String(payload.payee ?? ""), amount: amountText, drawerId: Number(payload.drawerId),
      }, { opKey: aiDraftKey(id) });
      const msg = saved.duplicate ? `Already saved${saved.expenseNo ? ` as ${saved.expenseNo}` : ""}; nothing was saved twice` : `Saved as ${saved.expenseNo}`;
      await finish(true, msg, "/accounting/expenses");
      go("saved", `${msg}.`);
    } catch (e) {
      if (isRedirectError(e)) throw e;
      const reason = e instanceof QuickExpenseError ? e.message : "It could not be saved.";
      await finish(false, `Not saved: ${reason}`, null);
      go("error", `Not saved: ${reason} You can correct it and approve again.`);
    }
  }

  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (14 Dec 2026, tracker 1.54, review 05): a fixed reference per draft.
   * Before: every approve made a new random token, so approving again after a timeout made a second bill,
   * purchase, order or advance. Now: the sale token is the same UUID on every try (from the draft id), and the
   * other screens get op_key ai-draft-<id>, claimed with the record in one transaction; a second try opens the
   * record made the first time. Attendance and payroll were already safe to repeat (same day / same month).
   */
  const fields = draftForm(kind, payload, uuidFromKey(user.legal_business_id, aiDraftKey(id)), id);
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  fd.set("op_key", aiDraftKey(id));
  const run: Partial<Record<DraftKind, (f: FormData) => Promise<unknown>>> = {
    SALE: createSaleAction, PURCHASE: createPurchaseDraftAction, PURCHASE_ORDER: savePurchaseOrderAction,
    STAFF_ADVANCE: giveStaffAdvanceAction, ATTENDANCE: markAttendanceAction, PAYROLL: preparePayrollAction,
  };
  const action = run[kind];
  if (!action) { await finish(false, "This kind of draft cannot be approved here.", null); go("error", "This kind of draft cannot be approved here."); }
  try {
    await action!(fd);
  } catch (e) {
    if (!isRedirectError(e)) {
      console.error("Approving assistant draft failed:", e);
      await finish(false, "Not saved: something went wrong.", null);
      go("error", "Not saved: something went wrong. Nothing was changed; you can approve it again.");
    }
    const outcome = draftOutcome(kind, getURLFromRedirectError(e as Parameters<typeof getURLFromRedirectError>[0]));
    await finish(outcome.ok, outcome.ok ? outcome.message : `Not saved: ${outcome.message}`, outcome.link);
    if (!outcome.ok) go("error", `Not saved: ${outcome.message} The draft is kept; you can approve it again or throw it away.`);
    throw e; // open the record the screen made
  }
  await finish(false, "Not saved: the screen did not answer.", null);
  go("error", "Not saved: the screen did not answer. You can approve it again.");
}

/** A draft stuck in "being saved" (the server stopped half way) can be put back to try again. */
export async function retryStuckAiDraftAction(form: FormData): Promise<void> {
  const user = await requireAccess("ai_work");
  await db.execute(
    `UPDATE acct_ai_drafts SET status = 'FAILED', result_note = 'Stopped while saving; check the screen, then approve again or throw away'
      WHERE legal_business_id = ? AND id = ? AND status = 'PROCESSING' AND decided_at < UTC_TIMESTAMP() - INTERVAL 5 MINUTE`,
    [user.legal_business_id, Number(form.get("id"))]
  );
  revalidatePath(PAGE);
  go("saved", "Put back. Check the screen it was going to, so it is not saved twice, then approve again or throw it away.");
}

export async function rejectAiDraftAction(form: FormData): Promise<void> {
  const user = await requireAccess("ai_work");
  await db.execute(
    `UPDATE acct_ai_drafts SET status = 'REJECTED', decided_by = ?, decided_at = UTC_TIMESTAMP(), result_note = 'Not wanted' WHERE legal_business_id = ? AND id = ? AND status IN ('WAITING', 'FAILED')`,
    [user.id, user.legal_business_id, Number(form.get("id"))]
  );
  revalidatePath(PAGE);
  go("saved", "Draft thrown away. Nothing was changed.");
}
