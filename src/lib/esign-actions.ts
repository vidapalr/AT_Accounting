"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import sharp from "sharp";

import { db } from "@/lib/db";
import { requireGroupOwner } from "@/lib/auth";
import { businessSettings, saveBusinessSettings } from "@/lib/business-settings";
import { deleteMedia, saveMedia } from "@/lib/media-storage";
import { ESIGN_KEYS } from "@/lib/esign";
import { signatureDataProblem } from "@/lib/esign-core";

const PAGE = "/accounting/signature";

/** Save the owner's electronic signature (drawn or a picture), name and title. Owner only. */
export async function saveSignatureAction(form: FormData) {
  const user = await requireGroupOwner();
  const biz = user.legal_business_id;
  const name = String(form.get("name") ?? "").trim();
  const title = String(form.get("title") ?? "").trim();
  const drawn = String(form.get("signature") ?? "");
  const current = await businessSettings(biz, Object.values(ESIGN_KEYS));
  if (name.length < 2 || name.length > 120 || title.length > 120) redirect(`${PAGE}?error=${encodeURIComponent("Type the name (2 to 120 letters) and, if you like, a title.")}`);

  let key = current[ESIGN_KEYS.image] ?? "";
  if (drawn) {
    const problem = signatureDataProblem(drawn);
    if (problem) redirect(`${PAGE}?error=${encodeURIComponent(problem)}`);
    const raw = Buffer.from(drawn.split(",")[1], "base64");
    // Trim the empty space around the strokes and keep it small and sharp for printing.
    const png = await sharp(raw).trim().resize(900, 300, { fit: "inside", withoutEnlargement: true }).png().toBuffer().catch(() => null);
    if (!png) redirect(`${PAGE}?error=${encodeURIComponent("That picture could not be read. Draw the signature or choose another picture.")}`);
    const old = key;
    key = await saveMedia(png!, "png");
    if (old && old !== key) await deleteMedia(old).catch(() => {});
  }
  if (!key) redirect(`${PAGE}?error=${encodeURIComponent("Draw your signature (or choose a picture of it) before saving.")}`);
  await saveBusinessSettings(biz, { [ESIGN_KEYS.image]: key, [ESIGN_KEYS.name]: name, [ESIGN_KEYS.title]: title }, user.id);
  await db.execute(
    `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, 'ESIGN_SAVED', 'BUSINESS', ?, ?)`,
    [biz, user.id, biz, JSON.stringify({ name, title, newPicture: Boolean(drawn) })]).catch(() => {});
  revalidatePath(PAGE);
  redirect(`${PAGE}?saved=1`);
}

/** Stop signing papers electronically (they go back to a plain line for a pen). Codes already given still check. */
export async function removeSignatureAction() {
  const user = await requireGroupOwner();
  await saveBusinessSettings(user.legal_business_id, { [ESIGN_KEYS.image]: "", [ESIGN_KEYS.name]: "", [ESIGN_KEYS.title]: "" }, user.id);
  await db.execute(
    `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, 'ESIGN_REMOVED', 'BUSINESS', ?, '{}')`,
    [user.legal_business_id, user.id, user.legal_business_id]).catch(() => {});
  revalidatePath(PAGE);
  redirect(`${PAGE}?removed=1`);
}
