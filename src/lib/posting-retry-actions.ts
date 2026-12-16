"use server";

import { redirect } from "next/navigation";
import { fixCheck } from "@/lib/ledger/integrity-fix";
import { todayInIndia } from "@/lib/reports/money";
import { refreshScreens } from "@/lib/refresh";

import { db } from "@/lib/db";
import { requireGroupOwner } from "@/lib/auth";
import { autoPostPending } from "@/lib/ledger/auto-post";

/** Owner presses "Try again now": posts everything that is waiting, even when automatic posting is off. */
export async function retryPostingAction(): Promise<void> {
  const user = await requireGroupOwner();
  let note: string;
  try {
    const r = await autoPostPending(db, user.legal_business_id, { manual: true });
    if (r.busy) note = "busy";
    // Review D16b (16 Dec 2026): also says how many are left for the next run (over 300 per run).
    else note = `posted-${r.posted}-failed-${r.failed ?? 0}-left-${r.remaining ?? 0}`;
  } catch {
    note = "error";
  }
  redirect(`/accounting/health?retry=${note}`);
}

/**
 * Owner presses "Put these right": every posted entry whose record was cancelled or changed afterwards is
 * reversed on its own date (kept in the books, marked reversed). A changed record then posts again with
 * its new figures. Entries in a closed month are left, and the page says which.
 */
/**
 * Author: Ravi Shanker Vidapalapati
 * Change (16 Dec 2026, tracker 1.61 review D16b): the older "Put these right" button now runs the SAME tested
 * routine as the "Put right" buttons of Books integrity (fixCheck for "changed" then "cancelled"). Before: it had its
 * own loop that reversed every entry of each record by record (not by the entries judged), reversed records whose
 * cancellation was not confirmed, committed reversals even when the record could not be posted again, and touched
 * records held for a person. Now there is one way to correct the books. The Health screen links to Books integrity
 * instead of showing this button; the action stays only for a page opened before the update.
 */
export async function reverseStaleEntriesAction(): Promise<void> {
  const user = await requireGroupOwner();
  const today = todayInIndia();
  let q: string;
  try {
    const a = await fixCheck(db, user, "changed", today);
    const b = await fixCheck(db, user, "cancelled", today);
    const closed = [...a.closed, ...b.closed], failed = [...a.failed, ...b.failed];
    q = `fixed=${a.fixed + b.fixed}&already=${a.already + b.already}&closedn=${closed.length}&failedn=${failed.length}` +
      (closed.length ? `&closedlist=${encodeURIComponent(closed.join(", ").slice(0, 300))}` : "") +
      (failed.length ? `&failedlist=${encodeURIComponent(failed.join("; ").slice(0, 400))}` : "");
  } catch (e) {
    console.error("Putting changed and cancelled entries right could not run:", e);
    q = "fixerror=1";
  }
  refreshScreens("/accounting/health", "/accounting/reports");
  redirect(`/accounting/health?${q}#integrity`);
}
