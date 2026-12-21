/**
 * Author: Ravi Shanker Vidapalapati
 * Created (21 Dec 2026, review D27-04, continuing D26-05): the list of separate actions one WhatsApp message or chat
 * request asks for, written down before any draft is saved (migration 147), and ticked off only by a saved draft.
 * Before: whether a message was finished rested on the assistant's own words ("Everything is saved"), so a missing
 * second action could pass. Now: the app decides: a message is finished only when every action on its list has a
 * saved draft (pendingActions is empty). Items can be added to the list on a later attempt but never removed or
 * changed, so a retry cannot shrink the work. Only the owner closing the message on "Incoming WhatsApp messages"
 * settles an action by hand. Before migration 147 the list is "unavailable" and drafts are saved as with 145.
 */
import "server-only";
import type { Pool, RowDataPacket } from "mysql2/promise";

import { isMissingTable } from "@/lib/db-errors";

type Row = RowDataPacket & Record<string, unknown>;
type Q = Pick<Pool, "execute">;
export type PlanItem = { seq: number; kind: string; summary: string; draftId: number | null };

const words = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/** The list for one message or request (oldest first), or "unavailable" before migration 147. */
export async function planOf(db: Q, businessId: number, ref: string): Promise<PlanItem[] | "unavailable"> {
  try {
    const [rows] = await db.execute<Row[]>(
      `SELECT seq, kind, summary, draft_id FROM acct_ai_request_actions WHERE legal_business_id = ? AND source_ref = ? ORDER BY seq`, [businessId, ref.slice(0, 140)]);
    if (!Array.isArray(rows)) return [];
    return rows.map((r) => ({ seq: Number(r.seq), kind: String(r.kind), summary: String(r.summary), draftId: r.draft_id == null ? null : Number(r.draft_id) }));
  } catch (e) {
    if (isMissingTable(e)) return "unavailable";
    throw e;
  }
}

/**
 * Adds the actions not already on the list (same kind and words), in order. Two attempts at once: the unique
 * (company, ref, seq) key makes one of them retry with the next number, so nothing is lost or written twice.
 */
export async function addToPlan(db: Q, businessId: number, ref: string, actions: Array<{ kind: string; summary: string }>): Promise<PlanItem[] | "unavailable"> {
  for (const a of actions) {
    for (let tries = 0; tries < 5; tries++) {
      const now = await planOf(db, businessId, ref);
      if (now === "unavailable") return now;
      if (now.some((i) => i.kind === a.kind && words(i.summary) === words(a.summary))) break;
      try {
        await db.execute(
          `INSERT INTO acct_ai_request_actions (legal_business_id, source_ref, seq, kind, summary) VALUES (?, ?, ?, ?, ?)`,
          [businessId, ref.slice(0, 140), now.length + 1, a.kind.slice(0, 20), a.summary.slice(0, 300)]);
        break;
      } catch (e) {
        if ((e as { code?: string }).code !== "ER_DUP_ENTRY") throw e;
      }
    }
  }
  return planOf(db, businessId, ref);
}

/** Ticks an action off with the draft that did it: the given number if it is still to do and of this kind, else the first such. */
export async function tickOff(db: Q, businessId: number, ref: string, kind: string, draftId: number, wanted: number | null): Promise<number | null> {
  const plan = await planOf(db, businessId, ref);
  if (plan === "unavailable") return null;
  if (plan.some((i) => i.draftId === draftId)) return plan.find((i) => i.draftId === draftId)!.seq; // already ticked by this draft
  const open = plan.filter((i) => i.draftId === null && i.kind === kind);
  const item = open.find((i) => i.seq === wanted) ?? open[0];
  if (!item) return null;
  await db.execute(
    `UPDATE acct_ai_request_actions SET draft_id = ? WHERE legal_business_id = ? AND source_ref = ? AND seq = ? AND draft_id IS NULL`,
    [draftId, businessId, ref.slice(0, 140), item.seq]);
  return item.seq;
}

/** What is still to do (empty: finished). Before 147: nothing is known to be missing. */
export async function pendingActions(db: Q, businessId: number, ref: string): Promise<PlanItem[]> {
  const plan = await planOf(db, businessId, ref);
  return plan === "unavailable" ? [] : plan.filter((i) => i.draftId === null);
}
