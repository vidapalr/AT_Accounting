"use server";

import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { getActiveDivisionId } from "@/lib/division-context";
import { createExpenseCore, ExpenseOutcome } from "@/lib/expense-create";
import { loadLimits } from "@/lib/approval-requests";
import { needsApproval } from "@/lib/approval-rules";
import { sendForApproval } from "@/lib/approval-request-create";
import { moneyFormKey } from "@/lib/operation-keys";

const PAGE = "/accounting/expenses";

export async function createExpenseAction(form: FormData): Promise<void> {
  const user = await requireAccess("expenses");
  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (16 Dec 2026, tracker 1.61 review D16c): the form's reference is checked FIRST, before the approval limit
   * decides between "send for approval" and "save now", so below, equal to and above the limit all need it.
   * Before: only the direct save required it; a request for approval was made without one.
   */
  if (!moneyFormKey(form)) redirect(`${PAGE}?result=reload-form`);
  const activeDivisionId = await getActiveDivisionId(user);

  // An expense above the limit is not posted: it waits for a check and a final approval.
  const amountText = String(form.get("amount") ?? "").trim();
  const mode = String(form.get("mode") ?? "CONFIRMED");
  if (mode === "CONFIRMED" && /^\d{1,13}(\.\d{1,2})?$/.test(amountText)) {
    const [w, f = ""] = amountText.split(".");
    const amount = BigInt(w) * 100n + BigInt(f.padEnd(2, "0"));
    const limits = await loadLimits(db, user.legal_business_id);
    if (needsApproval(user.role, limits.EXPENSE, amount)) {
      const payload: Record<string, string> = { __activeDivision: String(activeDivisionId) };
      for (const [k, v] of form.entries()) if (typeof v === "string" && !k.startsWith("$ACTION")) payload[k] = v;
      const summary = `${String(form.get("category") ?? "")} · ${String(form.get("description") ?? "").trim()} · ${String(form.get("payee_name") ?? "").trim()}`.slice(0, 300);
      // Author: Ravi Shanker Vidapalapati. Change (14 Dec 2026, tracker 1.55, review D2-02): sent through
      // sendForApproval with the form's one-time token. Before: inserted here, so a double tap made two requests.
      const sent = await sendForApproval(user, { kind: "EXPENSE", amountPaise: amount, summary, payload, formToken: form.get("submit_token") });
      if (sent === "not-set-up") redirect(`${PAGE}?result=approval-setup`);
      // Change (14 Dec 2026, tracker 1.59): a repeat of the same form says so (same words as Shop spending).
      redirect(`${PAGE}?result=${sent === "already" ? "already-sent" : sent === "sent" ? "sent-for-approval" : sent}`);
    }
  }

  try {
    await createExpenseCore(user, form, { activeDivisionId });
  } catch (e) {
    if (e instanceof ExpenseOutcome) redirect(e.url);
    throw e;
  }
}
