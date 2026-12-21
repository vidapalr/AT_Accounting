"use server";
/**
 * Author: Ravi Shanker Vidapalapati
 * Created (21 Dec 2026, review D25-F02): the owner's buttons on "Incoming WhatsApp messages".
 *  - Try again: takes the next attempt of a failed or stuck message (this company's only) and runs the same steps as
 *    the webhook; the steps each do their work once, so a draft or report already saved is not made again.
 *  - Close: the owner dealt with it by hand; a note is required, and it is kept with who and when.
 * Owner only, checked here on the server.
 */
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { db } from "@/lib/db";
import { requireGroupOwner } from "@/lib/auth";
import { closeByPerson, failMessage, finishMessage, linkServerNumber, retryByPerson } from "@/lib/whatsapp-inbox";
import { handleWhatsAppMessage, SupersededAttempt, type IncomingMessage } from "@/lib/whatsapp-message";

const BACK = "/accounting/whatsapp-inbox";

async function audit(businessId: number, userId: number, action: string, details: Record<string, unknown>) {
  await db.execute(
    `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, ?, 'WHATSAPP_MESSAGE', 0, ?)`,
    [businessId, userId, action, JSON.stringify(details)]);
}

export async function tryMessageAgainAction(form: FormData) {
  const user = await requireGroupOwner();
  const providerId = String(form.get("id") ?? "").slice(0, 128);
  if (!providerId) redirect(`${BACK}?result=gone`);
  const taken = await retryByPerson(db, user.legal_business_id, providerId, user.id);
  if (!taken) redirect(`${BACK}?result=gone`);
  const message = taken.payload as (IncomingMessage & { from?: string }) | null;
  let result = "done";
  if (!message?.from) {
    await failMessage(db, providerId, taken.attempt, new Error("The message itself was not kept (it arrived before database file 144)."));
    result = "no-copy";
  } else {
    try {
      // Review D27-02: "Send the reply again" is the owner's decision after checking with the person, so it sends even
      // when it is not known whether an earlier reply went.
      await handleWhatsAppMessage(user.legal_business_id, { ...message, from: message.from }, taken.contactName, taken.attempt, { forceReply: form.get("force_reply") === "1" });
      await finishMessage(db, providerId, taken.attempt);
    } catch (error) {
      // Review D29-03: the message was closed while this try ran: the close stands, nothing more is done.
      if (error instanceof SupersededAttempt) { result = "gone"; }
      else {
      console.error("WhatsApp message failed again:", error);
      await failMessage(db, providerId, taken.attempt, error);
      result = "failed";
      }
    }
  }
  await audit(user.legal_business_id, user.id, "WHATSAPP_MESSAGE_RETRIED", { providerId, attempt: taken.attempt, result });
  revalidatePath(BACK);
  redirect(`${BACK}?result=${result}`);
}

export async function closeMessageAction(form: FormData) {
  const user = await requireGroupOwner();
  const providerId = String(form.get("id") ?? "").slice(0, 128);
  const note = String(form.get("note") ?? "").trim().slice(0, 300);
  if (note.length < 3) redirect(`${BACK}?result=note`);
  const closed = await closeByPerson(db, user.legal_business_id, providerId, user.id, `Closed by hand: ${note}`);
  if (!closed) redirect(`${BACK}?result=gone`);
  await audit(user.legal_business_id, user.id, "WHATSAPP_MESSAGE_CLOSED", { providerId, note });
  revalidatePath(BACK);
  redirect(`${BACK}?result=closed`);
}

/** Review D27-03 (21 Dec 2026): the owner links this server's WhatsApp number to the company (one-company server only). */
export async function linkWhatsAppNumberAction() {
  const user = await requireGroupOwner();
  const number = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  if (!number) redirect(`${BACK}?result=no-number`);
  const r = await linkServerNumber(db, user.legal_business_id, number, user.id);
  revalidatePath(BACK);
  if ("refused" in r) redirect(`${BACK}?result=link-refused&why=${encodeURIComponent(r.refused)}`);
  redirect(`${BACK}?result=linked&held=${r.released}`);
}
