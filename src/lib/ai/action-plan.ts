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

import { isMissingColumn, isMissingTable } from "@/lib/db-errors";
import { factsProblems, type Expected } from "./draft-kinds";

type Row = RowDataPacket & Record<string, unknown>;
type Q = Pick<Pool, "execute">;
export type PlanItem = { seq: number; kind: string; summary: string; draftId: number | null; expected: Expected | null };

const words = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/** The list for one message or request (oldest first), or "unavailable" before migration 147. */
export async function planOf(db: Q, businessId: number, ref: string): Promise<PlanItem[] | "unavailable"> {
  const read = (cols: string) => db.execute<Row[]>(
    `SELECT seq, kind, summary, draft_id${cols} FROM acct_ai_request_actions WHERE legal_business_id = ? AND source_ref = ? ORDER BY seq`, [businessId, ref.slice(0, 140)]);
  let rows: Row[];
  try {
    // Review D29-02 (21 Dec 2026): each action's expected facts (migration 148); before 148 there are none.
    try { [rows] = await read(", expected_json"); } catch (e) { if (!isMissingColumn(e)) throw e; [rows] = await read(""); }
  } catch (e) {
    if (isMissingTable(e)) return "unavailable";
    throw e;
  }
  if (!Array.isArray(rows)) return [];
  return rows.map((r) => ({
    seq: Number(r.seq), kind: String(r.kind), summary: String(r.summary), draftId: r.draft_id == null ? null : Number(r.draft_id),
    expected: parseExpected(r.expected_json),
  }));
}

function parseExpected(v: unknown): Expected | null {
  if (v == null || v === "") return null;
  try { const o = JSON.parse(String(v)) as Expected; return o && typeof o === "object" ? o : null; } catch { return null; }
}

/**
 * Adds the actions not already on the list (same kind and words), in order. Two attempts at once: the unique
 * (company, ref, seq) key makes one of them retry with the next number, so nothing is lost or written twice.
 */
export async function addToPlan(db: Q, businessId: number, ref: string, actions: Array<{ kind: string; summary: string; expected?: Expected }>): Promise<PlanItem[] | "unavailable"> {
  for (const a of actions) {
    for (let tries = 0; tries < 5; tries++) {
      const now = await planOf(db, businessId, ref);
      if (now === "unavailable") return now;
      if (now.some((i) => i.kind === a.kind && words(i.summary) === words(a.summary))) break;
      const values = [businessId, ref.slice(0, 140), now.length + 1, a.kind.slice(0, 20), a.summary.slice(0, 300)];
      try {
        try {
          await db.execute(
            `INSERT INTO acct_ai_request_actions (legal_business_id, source_ref, seq, kind, summary, expected_json) VALUES (?, ?, ?, ?, ?, ?)`,
            [...values, a.expected ? JSON.stringify(a.expected).slice(0, 500) : null]);
        } catch (e) {
          if (!isMissingColumn(e)) throw e; // before 148: kept without its facts (money actions then wait for the owner)
          await db.execute(`INSERT INTO acct_ai_request_actions (legal_business_id, source_ref, seq, kind, summary) VALUES (?, ?, ?, ?, ?)`, values);
        }
        break;
      } catch (e) {
        if ((e as { code?: string }).code !== "ER_DUP_ENTRY") throw e;
      }
    }
  }
  return planOf(db, businessId, ref);
}

/**
 * The open action of this kind that this draft does: the given number first, else the first whose facts agree.
 * Review D29-02: an action whose facts differ from the draft's is not it. Returns the problems when none agrees.
 */
export function matchAction(plan: PlanItem[], kind: string, facts: Expected, wanted: number | null): { item: PlanItem } | { problems: string[] } {
  const open = plan.filter((i) => i.draftId === null && i.kind === kind);
  const ordered = [...open.filter((i) => i.seq === wanted), ...open.filter((i) => i.seq !== wanted)];
  const problems: string[] = [];
  for (const i of ordered) {
    const p = factsProblems(kind, i.expected, facts);
    if (p.length === 0) return { item: i };
    problems.push(`action ${i.seq} (${i.summary}): ${p.join("; ")}`);
  }
  return { problems };
}

/**
 * Ticks an action off with the draft that did it.
 * Change (21 Dec 2026, review D29-02): Before: the given number if still to do and of this kind, else the first of that
 * kind, whatever the draft said. Now: only an action whose listed facts agree with the draft's (amount to the paisa,
 * person, date); none agreeing = nothing ticked, so the message stays unfinished.
 */
export async function tickOff(db: Q, businessId: number, ref: string, kind: string, draftId: number, wanted: number | null, facts: Expected): Promise<number | null> {
  const plan = await planOf(db, businessId, ref);
  if (plan === "unavailable") return null;
  if (plan.some((i) => i.draftId === draftId)) return plan.find((i) => i.draftId === draftId)!.seq; // already ticked by this draft
  const m = matchAction(plan, kind, facts, wanted);
  if (!("item" in m)) return null;
  const [res] = await db.execute<import("mysql2").ResultSetHeader>(
    `UPDATE acct_ai_request_actions SET draft_id = ? WHERE legal_business_id = ? AND source_ref = ? AND seq = ? AND draft_id IS NULL`,
    [draftId, businessId, ref.slice(0, 140), m.item.seq]);
  return res.affectedRows === 1 ? m.item.seq : null;
}

/** What is still to do (empty: finished). Before 147: nothing is known to be missing. */
export async function pendingActions(db: Q, businessId: number, ref: string): Promise<PlanItem[]> {
  const plan = await planOf(db, businessId, ref);
  return plan === "unavailable" ? [] : plan.filter((i) => i.draftId === null);
}
