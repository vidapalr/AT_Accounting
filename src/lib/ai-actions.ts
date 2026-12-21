"use server";

import { requireAccess } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { db } from "@/lib/db";
import { getBrand } from "@/lib/brand";
import { todayInIndia } from "@/lib/reports/money";
import { askAssistant, storedAnswerAllowed, STORED_ANSWER_VERSION, type ChatTurn } from "@/lib/ai/assistant";
import { alreadySavedNote, claimChatRequest, failChatRequest, finishChatRequest, savedFor } from "@/lib/ai/request-claim";
import { pendingActions } from "@/lib/ai/action-plan";
import type { Feature } from "@/lib/access";

export type ChatState = { turns: ChatTurn[]; error?: string };

const PHOTO_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);

/** One question (and maybe a photo of a bill) to the assistant; the conversation so far travels with the form. */
export async function askAssistantAction(prev: ChatState, form: FormData): Promise<ChatState> {
  const user = await requireAccess("reports");
  const question = String(form.get("question") ?? "").trim().slice(0, 1000);
  const photo = form.get("photo");
  const hasPhoto = photo instanceof File && photo.size > 0;
  if (!question && !hasPhoto) return { ...prev, error: "Type a question or add a photo." };
  let image: { mediaType: "image/jpeg" | "image/png" | "image/webp" | "image/gif"; base64: string } | null = null;
  if (hasPhoto) {
    if (!PHOTO_TYPES.has(photo.type)) return { ...prev, error: "The photo must be JPG, PNG or WebP." };
    if (photo.size > 4_500_000) return { ...prev, error: "The photo is too large. Take it again a little further away." };
    image = { mediaType: photo.type as "image/jpeg", base64: Buffer.from(await photo.arrayBuffer()).toString("base64") };
  }
  const brand = await getBrand(user.legal_business_id);
  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (20 Dec 2026, review D25: AI-04): preparing drafts needs EDIT on "Assistant work", and buying costs reach the
   * assistant only for people who may see purchases. Before: VIEW was enough to prepare drafts, and every lookup gave
   * the buying cost.
   */
  const canPrepare = canAccess(user, "ai_work", "EDIT");
  // Review D25-F05 (21 Dec 2026): the screen's reference for this one request, so it never makes a draft twice.
  const ref = String(form.get("requestId") ?? "");
  const requestId = /^[A-Za-z0-9-]{8,64}$/.test(ref) ? ref : null;
  const seeCosts = canAccess(user, "purchases");
  const said = image ? `${question || "Read this photo"} [photo]` : question;
  const reply = (text: string) => ({ turns: [...prev.turns, { role: "user" as const, text: said }, { role: "assistant" as const, text }].slice(-20) });
  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (21 Dec 2026, review D26-02 and D26-05): a request that can prepare work is claimed once by its reference
   * before the assistant starts (request-claim.ts). Before: the same request sent twice (a double press, a slow
   * screen) ran twice, and the assistant could word one draft two ways. Now: a second arrival while it runs is told to
   * wait; a finished one gets its first answer again; a failed one is tried again and the assistant is told what that
   * request already saved, so it does only the rest. A failure keeps the screen's reference, so "Ask" again continues
   * the same request.
   */
  const canSee = (feature: Feature) => (feature === "ai_work" ? canPrepare : canAccess(user, feature)); // review D25-F03: as on the screens
  let claim: Awaited<ReturnType<typeof claimChatRequest>> = { claim: "no-claims" };
  if (canPrepare && requestId) {
    claim = await claimChatRequest(db, user.legal_business_id, requestId, user.id);
    if (claim.claim === "running") return { ...prev, error: "This request is still being worked on. Wait a moment, then look at Assistant drafts to approve." };
    if (claim.claim === "done") {
      // Review D27 (21 Dec 2026): a stored answer is shown again only if the person may still see every lookup it used.
      // Review D29-01: and still may see buying costs if the answer was made with them.
      const still = storedAnswerAllowed(claim.tools, canSee);
      return reply(still ? claim.answer : "This request was answered earlier, but your access has changed since (or the answer is from before this check), so it is not shown again. Ask it as a new question.");
    }
  }
  const attempt = claim.claim === "start" ? claim.attempt : 1;
  // Review D29-01 (21 Dec 2026): what the stored answer depended on: the lookups (added as used), and buying costs.
  const used: string[] = [STORED_ANSWER_VERSION, ...(seeCosts ? ["costs"] : [])];
  const earlier = canPrepare && requestId && attempt > 1 ? alreadySavedNote(await savedFor(db, user.legal_business_id, `chat:${requestId}`)) : "";
  try {
    const answer = await askAssistant(db, {
      businessId: user.legal_business_id, shop: brand.groupName, today: todayInIndia(), history: prev.turns, question: question + earlier, image,
      work: canPrepare ? { userId: user.id, source: image ? "PHOTO" : "CHAT", seeCosts, requestId } : null,
      canSee,
      throwOnFailure: claim.claim === "start",
      onTool: (name) => { used.push(name); },
    });
    if (claim.claim !== "start") return reply(answer);
    /*
     * Author: Ravi Shanker Vidapalapati
     * Change (21 Dec 2026, review D27-04): the app checks the request's list of actions against the drafts saved before
     * calling it finished, and the answer ends with the drafts actually saved. Before: the assistant's words decided.
     */
    const ref = `chat:${requestId as string}`;
    const pending = await pendingActions(db, user.legal_business_id, ref);
    if (pending.length > 0) throw new Error(`Not finished: ${pending.map((i) => i.summary).join("; ")}`);
    const saved = await savedFor(db, user.legal_business_id, ref);
    const checked = saved.length > 0 ? `${answer}\n\nSaved for approval (checked): ${saved.map((d) => `draft ${d.id}, ${d.summary}`).join("; ")}.` : answer;
    await finishChatRequest(db, user.legal_business_id, requestId as string, attempt, checked, used);
    return reply(checked);
  } catch (error) {
    console.error("Assistant request failed:", error);
    if (claim.claim === "start") await failChatRequest(db, user.legal_business_id, requestId as string, attempt, error);
    const unfinished = error instanceof Error && error.message.startsWith("Not finished: ") ? ` ${error.message.replace("Not finished: ", "Still to do: ")}.` : "";
    return { ...prev, error: `The assistant could not finish this.${unfinished} Press Ask again: anything it already saved is kept and is not saved twice.` };
  }
}
