/**
 * Author: Ravi Shanker Vidapalapati
 * Created (21 Dec 2026, tracker 1.77): the owner's Plans and ideas notebook in the database (migration 146). Private
 * to the owner who wrote it: every query is scoped to the company and the owner, as the rest of My money. Nothing is
 * deleted: a dropped idea keeps its history. A note and the history line of each change are saved together.
 */
import "server-only";
import type { Pool, ResultSetHeader, RowDataPacket } from "mysql2/promise";

import { isMissingTable } from "@/lib/db-errors";
import { isOpenStage, type NoteKind, type NoteStage } from "@/lib/plans-notebook";

type Row = RowDataPacket & Record<string, unknown>;

export type NoteUpdate = { id: number; notedOn: string; words: string | null; from: NoteStage | null; to: NoteStage | null };
export type PlanNote = {
  id: number; notedOn: string; title: string; body: string | null; kind: NoteKind; stage: NoteStage; targetDate: string | null;
  updates: NoteUpdate[]; thoughts: string[];
};

export async function loadNotes(db: Pool, businessId: number, ownerId: number): Promise<PlanNote[] | "needs-146"> {
  try {
    const [notes] = await db.execute<Row[]>(
      `SELECT id, DATE_FORMAT(noted_on, '%Y-%m-%d') AS d, title, body, kind, status, DATE_FORMAT(target_date, '%Y-%m-%d') AS t
         FROM acct_personal_notes WHERE legal_business_id = ? AND owner_user_id = ? ORDER BY noted_on DESC, id DESC`, [businessId, ownerId]);
    const [ups] = await db.execute<Row[]>(
      `SELECT id, note_id, DATE_FORMAT(noted_on, '%Y-%m-%d') AS d, words, status_from, status_to
         FROM acct_personal_note_updates WHERE legal_business_id = ? AND owner_user_id = ? ORDER BY noted_on, id`, [businessId, ownerId]);
    const byNote = new Map<number, NoteUpdate[]>();
    for (const u of ups) {
      const list = byNote.get(Number(u.note_id)) ?? [];
      list.push({ id: Number(u.id), notedOn: String(u.d), words: u.words == null ? null : String(u.words),
        from: u.status_from == null ? null : (String(u.status_from) as NoteStage), to: u.status_to == null ? null : (String(u.status_to) as NoteStage) });
      byNote.set(Number(u.note_id), list);
    }
    return notes.map((n) => {
      const updates = byNote.get(Number(n.id)) ?? [];
      return {
        id: Number(n.id), notedOn: String(n.d), title: String(n.title), body: n.body == null ? null : String(n.body),
        kind: String(n.kind) as NoteKind, stage: String(n.status) as NoteStage, targetDate: n.t == null ? null : String(n.t),
        updates, thoughts: updates.map((u) => u.words ?? "").filter(Boolean),
      };
    });
  } catch (e) {
    if (isMissingTable(e)) return "needs-146";
    throw e;
  }
}

export async function addNote(db: Pool, businessId: number, ownerId: number, n: { notedOn: string; title: string; body: string | null; kind: NoteKind; stage: NoteStage; targetDate: string | null }): Promise<number> {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    /*
     * Review D28 (21 Dec 2026): the same idea sent twice at once (a double press, a slow screen) is saved once. The
     * owner is locked while checking; the same title, details, kind and date written in the last two
     * minutes is the same submission. A genuinely separate idea differs in title or details, or comes later.
     */
    // The lock: the owner's settings row (as for money in My money), so even the very first note is checked one at a time.
    await conn.execute(`INSERT INTO acct_personal_settings (legal_business_id, owner_user_id, start_date) VALUES (?, ?, NULL) ON DUPLICATE KEY UPDATE owner_user_id = owner_user_id`, [businessId, ownerId]);
    await conn.execute(`SELECT owner_user_id FROM acct_personal_settings WHERE legal_business_id = ? AND owner_user_id = ? FOR UPDATE`, [businessId, ownerId]);
    const [same] = await conn.execute<RowDataPacket[]>(
      `SELECT id FROM acct_personal_notes WHERE legal_business_id = ? AND owner_user_id = ? AND title = ? AND body <=> ? AND kind = ? AND noted_on = ?
          AND created_at >= NOW() - INTERVAL 2 MINUTE ORDER BY id LIMIT 1`, [businessId, ownerId, n.title, n.body, n.kind, n.notedOn]);
    if (same[0]) { await conn.rollback(); return Number(same[0].id); }
    const [ins] = await conn.execute<ResultSetHeader>(
      `INSERT INTO acct_personal_notes (legal_business_id, owner_user_id, noted_on, title, body, kind, status, target_date) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [businessId, ownerId, n.notedOn, n.title, n.body, n.kind, n.stage, n.targetDate]);
    await conn.execute(
      `INSERT INTO acct_personal_note_updates (note_id, legal_business_id, owner_user_id, noted_on, words, status_from, status_to) VALUES (?, ?, ?, ?, NULL, NULL, ?)`,
      [ins.insertId, businessId, ownerId, n.notedOn, n.stage]);
    await conn.commit();
    return ins.insertId;
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  } finally {
    conn.release();
  }
}

/**
 * Adds a dated thought and/or moves the note to another stage (and may change its target date), with its history line,
 * in one transaction. Only the owner's own note; returns false when it is not theirs (nothing saved).
 */
export async function updateNote(db: Pool, businessId: number, ownerId: number, noteId: number, u: { notedOn: string; words: string | null; stage: NoteStage | null; targetDate?: string | null }): Promise<boolean> {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.execute<Row[]>(
      `SELECT status, DATE_FORMAT(target_date, '%Y-%m-%d') AS t FROM acct_personal_notes WHERE id = ? AND legal_business_id = ? AND owner_user_id = ? FOR UPDATE`, [noteId, businessId, ownerId]);
    if (rows.length !== 1) { await conn.rollback(); return false; }
    const from = String(rows[0].status) as NoteStage;
    const oldTarget = rows[0].t == null ? null : String(rows[0].t);
    const moved = u.stage !== null && u.stage !== from;
    const retargeted = u.targetDate !== undefined && u.targetDate !== oldTarget;
    if (moved) await conn.execute(`UPDATE acct_personal_notes SET status = ? WHERE id = ?`, [u.stage, noteId]);
    if (retargeted) await conn.execute(`UPDATE acct_personal_notes SET target_date = ? WHERE id = ?`, [u.targetDate ?? null, noteId]);
    // A changed target date is written into the history too, so every change keeps its date.
    // Review D28 (21 Dec 2026): both the old and the new target date are kept in the history line.
    const words = [u.words, retargeted ? (u.targetDate ? (oldTarget ? `Target date changed from ${oldTarget} to ${u.targetDate}` : `Target date set to ${u.targetDate}`) : `Target date ${oldTarget} removed`) : null].filter(Boolean).join(" · ") || null;
    if (moved || words) {
      await conn.execute(
        `INSERT INTO acct_personal_note_updates (note_id, legal_business_id, owner_user_id, noted_on, words, status_from, status_to) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [noteId, businessId, ownerId, u.notedOn, words, moved ? from : null, moved ? u.stage : null]);
    }
    await conn.commit();
    return true;
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  } finally {
    conn.release();
  }
}

/** Counts for the tab: open ideas and plans. */
export const openCount = (notes: PlanNote[]) => notes.filter((n) => isOpenStage(n.stage)).length;
