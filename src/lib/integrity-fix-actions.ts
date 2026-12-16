"use server";
/**
 * Author: Ravi Shanker Vidapalapati
 * Created (16 Dec 2026, tracker 1.61 part B): the owner's "Put right" button for one integrity check. Owner only
 * (checked here, on the server). The fixes themselves are in src/lib/ledger/integrity-fix.ts.
 */
import { redirect } from "next/navigation";

import { db } from "@/lib/db";
import { requireGroupOwner } from "@/lib/auth";
import { refreshScreens } from "@/lib/refresh";
import { todayInIndia } from "@/lib/reports/money";
import { fixCheck } from "@/lib/ledger/integrity-fix";

export async function fixIntegrityCheckAction(form: FormData): Promise<void> {
  const user = await requireGroupOwner();
  const check = String(form.get("check") ?? "");
  // Review D16d (16 Dec 2026): the stamp of the findings the owner saw; required, and compared on the server.
  const reviewed = String(form.get("stamp") ?? "");
  if (!reviewed) redirect("/accounting/health?changed=reopen#integrity");
  let q: string;
  try {
    const s = await fixCheck(db, user, check, todayInIndia(), reviewed);
    q = `fixed=${s.fixed}&already=${s.already}&closedn=${s.closed.length}&failedn=${s.failed.length}` +
      (s.closed.length ? `&closedlist=${encodeURIComponent(s.closed.join(", ").slice(0, 300))}` : "") +
      (s.failed.length ? `&failedlist=${encodeURIComponent(s.failed.join("; ").slice(0, 400))}` : "");
    if (s.changed !== undefined) q = `changed=${s.changed}`;
  } catch (e) {
    console.error("Integrity fix could not run:", e);
    q = "fixerror=1";
  }
  refreshScreens("/accounting/health", "/accounting/reports");
  redirect(`/accounting/health?${q}#integrity`);
}
