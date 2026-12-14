/**
 * Author: Ravi Shanker Vidapalapati
 * Created (14 Dec 2026, tracker 1.59 part 2, review 3.1 on 05 / D2-02): which way an assistant shop-spending draft
 * goes when it is approved.
 * Before: the limit was worked out again on every try, so a draft that had already sent a ₹10,000 request could,
 * after the person's limit went up to ₹15,000, also be saved directly: ₹20,000 booked for ₹10,000 spent.
 * Now: what the draft already did decides first. Already sent for approval: stays with that request, whatever the
 * limit says now. Already saved: stays saved. Only a draft that has done nothing yet looks at the limit.
 * (The database also stops both: the request and the save claim the same reference, ai-draft-<id>.) Pure.
 */
export type SpendingRoute = "already-requested" | "already-saved" | "request" | "save";

export function spendingRoute(done: { recordType: string | null } | null, overLimit: () => boolean): SpendingRoute {
  if (done) return done.recordType === "APPROVAL_REQUEST" ? "already-requested" : "already-saved";
  return overLimit() ? "request" : "save";
}
