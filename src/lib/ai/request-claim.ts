/**
 * Author: Ravi Shanker Vidapalapati
 * Created (21 Dec 2026, review D26-02 and D26-05): one assistant request is worked on once, and a request that stopped
 * part way finishes only what is missing.
 *  - claimChatRequest: the first arrival of a chat request's reference starts it (WORKING). The same reference again
 *    while it is running is told to wait; once DONE, its answer is shown again without asking the assistant; after a
 *    FAILED run (or one running longer than STUCK_MINUTES) it is tried again as the next attempt. Before: a request sent
 *    twice started two runs, and the assistant could word the same draft differently in each (migration 145).
 *  - finishChatRequest / failChatRequest: change only the attempt that is still the current one.
 *  - savedFor: the drafts already saved from one request or WhatsApp message (by their source), so a later attempt
 *    tells the assistant what is done and it does only the rest (alreadySavedNote). Before: a WhatsApp retry that
 *    found any draft answered "already received" and never did the parts still missing.
 * Before migration 145 the chat claim answers "no-claims" and requests run as with 144.
 */
import "server-only";
import type { Pool, ResultSetHeader, RowDataPacket } from "mysql2/promise";

import { isMissingColumn, isMissingTable } from "@/lib/db-errors";

type Row = RowDataPacket & Record<string, unknown>;
export const STUCK_MINUTES = 5;

export type ChatClaim =
  | { claim: "start"; attempt: number }
  | { claim: "running" }
  | { claim: "done"; answer: string; tools: string[] | null }
  | { claim: "no-claims" };

export async function claimChatRequest(db: Pool, businessId: number, ref: string, userId: number): Promise<ChatClaim> {
  try {
    const [ins] = await db.execute<ResultSetHeader>(
      `INSERT IGNORE INTO acct_ai_requests (legal_business_id, request_ref, user_id, status, attempts, started_at) VALUES (?, ?, ?, 'WORKING', 1, NOW())`,
      [businessId, ref, userId]);
    if (ins.affectedRows === 1) return { claim: "start", attempt: 1 };
    const [again] = await db.execute<ResultSetHeader>(
      `UPDATE acct_ai_requests SET status = 'WORKING', attempts = attempts + 1, started_at = NOW(), last_error = NULL
        WHERE legal_business_id = ? AND request_ref = ? AND user_id <=> ?
          AND (status = 'FAILED' OR (status = 'WORKING' AND started_at < NOW() - INTERVAL ${STUCK_MINUTES} MINUTE))`,
      [businessId, ref, userId]);
    let rows: Row[];
    try {
      [rows] = await db.execute<Row[]>(`SELECT status, attempts, answer_text, user_id, tools_used FROM acct_ai_requests WHERE legal_business_id = ? AND request_ref = ?`, [businessId, ref]);
    } catch (e) {
      if (!isMissingColumn(e)) throw e;
      [rows] = await db.execute<Row[]>(`SELECT status, attempts, answer_text, user_id, NULL AS tools_used FROM acct_ai_requests WHERE legal_business_id = ? AND request_ref = ?`, [businessId, ref]); // before 147
    }
    const r = rows[0];
    if (!r || Number(r.user_id) !== userId) return { claim: "running" }; // another person's reference: never theirs to see
    if (again.affectedRows === 1) return { claim: "start", attempt: Number(r.attempts) };
    // Review D27 (21 Dec 2026): with the lookups it used (NULL before 147: unknown, so the caller does not show it again).
    if (String(r.status) === "DONE") return { claim: "done", answer: String(r.answer_text ?? ""), tools: r.tools_used == null ? null : String(r.tools_used).split(",").filter(Boolean) };
    return { claim: "running" };
  } catch (e) {
    if (isMissingTable(e)) return { claim: "no-claims" };
    throw e;
  }
}

export async function finishChatRequest(db: Pool, businessId: number, ref: string, attempt: number, answer: string, tools: string[] = []): Promise<void> {
  const used = [...new Set(tools)].join(",").slice(0, 500);
  await db.execute(
    `UPDATE acct_ai_requests SET status = 'DONE', answer_text = ?, tools_used = ?, finished_at = NOW() WHERE legal_business_id = ? AND request_ref = ? AND status = 'WORKING' AND attempts = ?`,
    [answer.slice(0, 8000), used, businessId, ref, attempt]).catch(async (e) => {
    if (isMissingTable(e)) return;
    if (!isMissingColumn(e)) throw e;
    await db.execute( // before 147
      `UPDATE acct_ai_requests SET status = 'DONE', answer_text = ?, finished_at = NOW() WHERE legal_business_id = ? AND request_ref = ? AND status = 'WORKING' AND attempts = ?`,
      [answer.slice(0, 8000), businessId, ref, attempt]);
  });
}

export async function failChatRequest(db: Pool, businessId: number, ref: string, attempt: number, error: unknown): Promise<void> {
  await db.execute(
    `UPDATE acct_ai_requests SET status = 'FAILED', last_error = ? WHERE legal_business_id = ? AND request_ref = ? AND status = 'WORKING' AND attempts = ?`,
    [String(error instanceof Error ? error.message : error).slice(0, 300), businessId, ref, attempt]).catch((e) => { if (!isMissingTable(e)) throw e; });
}

export type SavedDraft = { id: number; kind: string; summary: string };

/** Drafts already saved from one source (wa:<message id> or chat:<request id>), oldest first. Before 144: none known. */
export async function savedFor(db: Pick<Pool, "execute">, businessId: number, sourceRef: string): Promise<SavedDraft[]> {
  try {
    const [rows] = await db.execute<Row[]>(
      `SELECT id, kind, summary FROM acct_ai_drafts WHERE legal_business_id = ? AND source_ref = ? ORDER BY id`, [businessId, sourceRef.slice(0, 140)]);
    return rows.map((r) => ({ id: Number(r.id), kind: String(r.kind), summary: String(r.summary) }));
  } catch (e) {
    if (isMissingColumn(e)) return [];
    throw e;
  }
}

/** Words added to the request on a later attempt: what is already saved, so only what is missing is done. */
export function alreadySavedNote(saved: SavedDraft[]): string {
  if (saved.length === 0) return "";
  return `\n\nAlready saved from this same request on an earlier attempt (do NOT save these again): ${saved.map((d) => `draft ${d.id} ${d.kind}: ${d.summary}`).join("; ")}. Save only what this request asks for that is not in that list. If everything is already saved, say so in one line.`;
}
