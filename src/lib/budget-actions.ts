"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { db } from "@/lib/db";
import { requireGroupOwner } from "@/lib/auth";
import { monthRange } from "@/lib/budget-math";
import { saveBudgets } from "@/lib/budget-save";

const PAGE = "/accounting/budgets";

/**
 * Saves the sales target and spending limit for every branch (and, once file 154 is run, each division's and the
 * group's own) for one month. Empty or 0 means no budget.
 * Change (23 Dec 2026, tracker 4.10, Ravi Shanker Vidapalapati): the saving moved to budget-save.ts (saveBudgets) so
 * the database test runs the same routine, and it now saves the own budgets in the same step. Before: branches only.
 */
export async function saveBudgetsAction(form: FormData): Promise<void> {
  const user = await requireGroupOwner();
  const biz = user.legal_business_id;
  const month = String(form.get("month") ?? "");
  if (!monthRange(month)) redirect(`${PAGE}?result=invalid`);
  let result: Awaited<ReturnType<typeof saveBudgets>>;
  try {
    // 31 Dec 2026 (review D35-05): a box missing from the form is null (not ""), and the version the page was opened
    // with is checked when saving (an older form is refused: "changed").
    result = await saveBudgets(db, biz, user.id, month, (k) => { const v = form.get(k); return v === null ? null : String(v); },
      form.get("budget_version") === null ? null : String(form.get("budget_version")));
  } catch {
    redirect(`${PAGE}?month=${month}&result=failed`);
  }
  if (!result.ok) redirect(`${PAGE}?month=${month}&result=${result.reason}`);
  revalidatePath(PAGE);
  redirect(`${PAGE}?month=${month}&result=saved`);
}
