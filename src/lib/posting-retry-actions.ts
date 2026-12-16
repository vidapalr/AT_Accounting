"use server";

import { redirect } from "next/navigation";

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
 * Change (16 Dec 2026, tracker 1.61 review D16b, then D16d): the older "Put these right" button. Before (until
 * D16b): its own loop reversed entries record by record, reversed unconfirmed cancellations, and kept reversals when
 * the record could not be posted again. D16b: it ran the shared Books integrity routine. Now (D16d): it changes
 * nothing, because a page opened before the update cannot say which findings the owner reviewed; it asks to reopen
 * Health, where every "Put right" carries the findings that were on the screen. The Health screen no longer shows it.
 */
export async function reverseStaleEntriesAction(): Promise<void> {
  await requireGroupOwner();
  // Review D16d (16 Dec 2026): this button came from a page opened before the update and carries no record of what was
  // reviewed, so it changes nothing and asks to reopen Health (where each "Put right" carries its reviewed findings).
  redirect("/accounting/health?changed=reopen#integrity");
}

