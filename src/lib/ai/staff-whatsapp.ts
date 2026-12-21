import "server-only";

import { db } from "@/lib/db";
import { getBrand } from "@/lib/brand";
import { businessSetting } from "@/lib/business-settings";
import { todayInIndia } from "@/lib/reports/money";
import { findStaffByPhone } from "@/lib/attendance-data";
import { askAssistant, assistantReady } from "./assistant";
import { alreadySavedNote, savedFor } from "./request-claim";
import { planOf } from "./action-plan";

/**
 * A staff member's WhatsApp message in plain words becomes a draft for the owner to approve (stock received,
 * a supplier bill, money spent from the drawer, attendance, an advance request, a note). Returns the reply to
 * send, or null when this is not a staff number, the assistant is off, or the owner switched this off
 * (setting ai_staff_whatsapp = off). Staff never see business figures.
 */
/*
 * Author: Ravi Shanker Vidapalapati
 * Change (21 Dec 2026, review D25-F02): a failure is no longer swallowed. Before: when the assistant could not be
 * reached, the error was logged and null returned, so the message went on to the chatbot and counted as done: the
 * staff request was lost. Now: the failure is thrown, so the webhook records the attempt as FAILED and WhatsApp (or a
 * person on "Incoming WhatsApp messages") tries it again.
 * Change (21 Dec 2026, review D26-05): on a later attempt the assistant is told which drafts this message already
 * saved and does only what is still missing (a draft it saves again is the same draft: its key is the action's facts).
 * Before: any saved draft made the retry answer "already received", so the unfinished part of a message with two
 * requests was never done. The message stays unfinished until an attempt completes.
 */
export async function staffMessageToDraft(businessId: number, from: string, text: string, messageId: string | null = null, attempt = 1): Promise<string | null> {
  if (!assistantReady()) return null;
  if ((await businessSetting(businessId, "ai_staff_whatsapp").catch(() => "")) === "off") return null;
  const staff = await findStaffByPhone(businessId, from);
  if (!staff) return null;
  // Review D26-05 (21 Dec 2026): a later attempt is told what this message already saved, and does only the rest.
  const earlier = messageId && attempt > 1 ? alreadySavedNote(await savedFor(db, businessId, `wa:${messageId}`)) : "";
  const brand = await getBrand(businessId);
  const answer = await askAssistant(db, {
    businessId, shop: brand.groupName, today: todayInIndia(), history: [],
    question: `WhatsApp message from staff member ${staff.name}: ${text.slice(0, 1000)}${earlier}`,
    // Review D25 (AI-02): the WhatsApp message id makes its drafts once; staff never get buying costs (AI-01).
    work: { userId: null, source: "WHATSAPP", fromPhone: from.replace(/\D/g, "").slice(-10), messageId, seeCosts: false },
    staffName: staff.name,
    throwOnFailure: true,
  });
  if (!messageId) return answer.slice(0, 900);
  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (21 Dec 2026, review D27-04): the app, not the assistant, decides whether the message is finished, and the
   * reply is built from the drafts actually saved. Before: the assistant's words ("Everything is saved") were sent and
   * the message counted as done even when its second action had no draft. Now: an action on the message's list with no
   * draft keeps the message unfinished (the attempt fails, so it is tried again or waits for the owner); drafts saved
   * with no list (an older attempt) cannot be confirmed complete and wait for the owner; the reply lists what was saved.
   * Before migration 147 (no list), the assistant's reply is sent as with 145.
   */
  const ref = `wa:${messageId}`;
  const plan = await planOf(db, businessId, ref);
  if (plan === "unavailable") return answer.slice(0, 900);
  const pending = plan.filter((i) => i.draftId === null);
  if (pending.length > 0) throw new Error(`Not finished: ${pending.map((i) => i.summary).join("; ")}`.slice(0, 290));
  const saved = await savedFor(db, businessId, ref);
  if (plan.length === 0 && saved.length > 0) throw new Error("Drafts were saved for this message without its list of actions, so it cannot be confirmed complete. Check them on Assistant drafts to approve, then close this message.");
  if (saved.length > 0) return `Saved for the owner to approve: ${saved.map((d) => d.summary).join("; ")}.`.slice(0, 900);
  return answer.slice(0, 900);
}
