"use server";

import { createHash } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { requireUser } from "@/lib/auth";
import { SESSION_COOKIE } from "@/lib/app-config";
import { changeOwnPasswordCore } from "@/lib/password-change";

const PAGE = "/account/password";
const go = (kind: "saved" | "error", m: string): never => redirect(`${PAGE}?${kind}=${encodeURIComponent(m)}`);

/**
 * Anyone signed in changes their own password: the old one first, the new one twice. Other devices are signed out.
 *
 * Author: Ravi Shanker Vidapalapati
 * Change (25 Dec 2026, review FR-01, FR-AUTH-03): the work is in changeOwnPasswordCore (one transaction).
 * Before: the new password, signing out the other devices and the history line were three separate steps; if the
 * second failed, the password was changed but old sessions stayed signed in, and half-finished two-step sign-ins were
 * never cancelled. Now: all of it, and cancelling those sign-ins, is saved together or not at all.
 */
export async function changeOwnPasswordAction(form: FormData) {
  const user = await requireUser();
  const token = (await cookies()).get(SESSION_COOKIE)?.value ?? "";
  const res = await changeOwnPasswordCore({
    userId: user.id, businessId: user.legal_business_id,
    current: String(form.get("current") ?? ""), next: String(form.get("next") ?? ""), again: String(form.get("again") ?? ""),
    keepTokenHash: createHash("sha256").update(token).digest("hex"),
  });
  go(res.ok ? "saved" : "error", res.message);
}
