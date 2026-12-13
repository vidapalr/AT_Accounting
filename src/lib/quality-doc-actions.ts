"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { audit } from "@/lib/audit";
import { nextCode } from "@/lib/codes";
import { todayInIndia } from "@/lib/format";
import { canApproveDocs, canDraftDocs, checkDraft, DOC_KINDS, reviewDue } from "@/lib/quality-docs";

type Row = RowDataPacket & Record<string, string | number | null>;
const LIST = "/quality/documents";
const t = (f: FormData, k: string, max = 300) => String(f.get(k) ?? "").trim().slice(0, max);
const go = (path: string, kind: "saved" | "error", msg: string): never => redirect(`${path}?${kind}=${encodeURIComponent(msg.slice(0, 260))}`);

async function drafter(path: string) {
  const user = await requireAccess("quality");
  if (!canDraftDocs(user.role) || !canAccess(user, "quality", "EDIT")) go(path, "error", "Only the owner, the accountant or a manager can write procedures and forms.");
  return user;
}

async function validDocument(businessId: number, raw: string): Promise<number | null> {
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n <= 0) return null;
  const [d] = await db.execute<Row[]>(`SELECT id FROM acct_business_documents WHERE legal_business_id = ? AND id = ? AND status = 'ACTIVE'`, [businessId, n]);
  return d[0] ? n : null;
}

async function keeper(businessId: number, raw: string): Promise<number | null> {
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n <= 0) return null;
  const [u] = await db.execute<Row[]>(`SELECT user_id FROM acct_user_access WHERE legal_business_id = ? AND user_id = ? LIMIT 1`, [businessId, n]);
  return u[0] ? n : null;
}

/** A new paper with its first version as a draft (code QD-001 made by the app). */
export async function createDocAction(form: FormData): Promise<void> {
  const user = await drafter(LIST);
  const businessId = user.legal_business_id;
  const title = t(form, "title", 150);
  const kind = t(form, "kind");
  const months = Number(t(form, "review_months") || "12");
  const body = t(form, "body", 100000);
  const changeNote = t(form, "change_note") || "First version";
  if (title.length < 3) go(LIST, "error", "Give the paper a name.");
  if (!(kind in DOC_KINDS)) go(LIST, "error", "Choose what kind of paper it is.");
  if (!Number.isInteger(months) || months < 1 || months > 60) go(LIST, "error", "Review every 1 to 60 months.");
  const documentId = await validDocument(businessId, t(form, "document_id"));
  const problem = checkDraft({ body, documentId, changeNote });
  if (problem) go(LIST, "error", problem);
  const keeperId = await keeper(businessId, t(form, "keeper_user_id"));

  const conn = await db.getConnection();
  let id = 0;
  let code = "";
  try {
    await conn.beginTransaction();
    await conn.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [businessId]);
    code = await nextCode(conn, { table: "acct_quality_docs", column: "doc_code", prefix: "QD-", width: 3, where: "legal_business_id = ?", params: [businessId] });
    const [res] = await conn.execute(
      `INSERT INTO acct_quality_docs (legal_business_id, doc_code, title, kind, keeper_user_id, review_months, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [businessId, code, title, kind, keeperId, months, user.id]
    );
    id = Number((res as { insertId: number }).insertId);
    await conn.execute(
      `INSERT INTO acct_quality_doc_versions (legal_business_id, doc_id, version_no, body, business_document_id, change_note, prepared_by) VALUES (?, ?, 1, ?, ?, ?, ?)`,
      [businessId, id, body || null, documentId, changeNote, user.id]
    );
    await audit(conn, { businessId, userId: user.id, action: "quality_doc.create", subject: "quality_doc", subjectId: id, details: { code, title, kind, keeperId, reviewMonths: months } });
    await conn.commit();
  } catch (e) {
    await conn.rollback().catch(() => {});
    if ((e as { code?: string }).code === "ER_NO_SUCH_TABLE") go(LIST, "error", "Run database file 134_quality_documents.sql in phpMyAdmin first.");
    throw e;
  } finally {
    conn.release();
  }
  revalidatePath(LIST);
  go(`${LIST}/${id}`, "saved", `${code} saved as a draft (version 1). ${canApproveDocs(user.role) ? "Approve it below to make it current." : "The owner approves it to make it current."}`);
}

/** A new draft version of an existing paper. Only one draft at a time. */
export async function newVersionAction(form: FormData): Promise<void> {
  const id = Number(form.get("doc_id"));
  const page = `${LIST}/${Number.isSafeInteger(id) ? id : 0}`;
  const user = await drafter(page);
  const businessId = user.legal_business_id;
  const body = t(form, "body", 100000);
  const changeNote = t(form, "change_note");
  const documentId = await validDocument(businessId, t(form, "document_id"));
  const problem = checkDraft({ body, documentId, changeNote });
  if (problem) go(page, "error", problem);
  const conn = await db.getConnection();
  let no = 0;
  let err = "";
  try {
    await conn.beginTransaction();
    const [d] = await conn.execute<Row[]>(`SELECT doc_code, status FROM acct_quality_docs WHERE legal_business_id = ? AND id = ? FOR UPDATE`, [businessId, id]);
    if (!d[0]) err = "That paper was not found.";
    else if (d[0].status !== "ACTIVE") err = "This paper is withdrawn.";
    else {
      const [v] = await conn.execute<Row[]>(`SELECT MAX(version_no) AS n, SUM(status = 'DRAFT') AS drafts FROM acct_quality_doc_versions WHERE doc_id = ?`, [id]);
      if (Number(v[0]?.drafts ?? 0) > 0) err = "There is already a draft waiting for approval. Approve or reject it first.";
      else {
        no = Number(v[0]?.n ?? 0) + 1;
        await conn.execute(
          `INSERT INTO acct_quality_doc_versions (legal_business_id, doc_id, version_no, body, business_document_id, change_note, prepared_by) VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [businessId, id, no, body || null, documentId, changeNote, user.id]
        );
        await audit(conn, { businessId, userId: user.id, action: "quality_doc.draft", subject: "quality_doc", subjectId: id, details: { code: d[0].doc_code, version: no, changeNote } });
      }
    }
    if (err) await conn.rollback(); else await conn.commit();
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  } finally {
    conn.release();
  }
  if (err) go(page, "error", err);
  revalidatePath(page);
  go(page, "saved", `Version ${no} saved as a draft.`);
}

/**
 * Approve (owner): the draft becomes current, the old current one is kept as replaced, and the review date is set
 * from the paper's review period. Reject: the draft is kept as "not approved" with the reason.
 */
export async function decideVersionAction(form: FormData): Promise<void> {
  const id = Number(form.get("doc_id"));
  const page = `${LIST}/${Number.isSafeInteger(id) ? id : 0}`;
  const user = await requireAccess("quality");
  if (!canApproveDocs(user.role)) go(page, "error", "Only the owner approves procedures and forms.");
  const businessId = user.legal_business_id;
  const approve = form.get("decision") === "approve";
  const note = t(form, "decision_note");
  if (!approve && note.length < 3) go(page, "error", "Write why it is not approved, so the writer can fix it.");
  const today = todayInIndia();
  const conn = await db.getConnection();
  let msg = "";
  let err = "";
  try {
    await conn.beginTransaction();
    const [d] = await conn.execute<Row[]>(`SELECT doc_code, review_months, status FROM acct_quality_docs WHERE legal_business_id = ? AND id = ? FOR UPDATE`, [businessId, id]);
    const [v] = await conn.execute<Row[]>(`SELECT id, version_no FROM acct_quality_doc_versions WHERE legal_business_id = ? AND doc_id = ? AND status = 'DRAFT' FOR UPDATE`, [businessId, id]);
    if (!d[0] || d[0].status !== "ACTIVE") err = "That paper was not found or is withdrawn.";
    else if (!v[0]) err = "There is no draft to decide on.";
    else if (approve) {
      const due = reviewDue(today, Number(d[0].review_months));
      const [old] = await conn.execute<Row[]>(`SELECT version_no FROM acct_quality_doc_versions WHERE doc_id = ? AND status = 'CURRENT'`, [id]);
      await conn.execute(`UPDATE acct_quality_doc_versions SET status = 'REPLACED' WHERE doc_id = ? AND status = 'CURRENT'`, [id]);
      await conn.execute(
        `UPDATE acct_quality_doc_versions SET status = 'CURRENT', decided_by = ?, decided_at = NOW(), decision_note = ?, review_due = ? WHERE id = ?`,
        [user.id, note || null, due, Number(v[0].id)]
      );
      await audit(conn, { businessId, userId: user.id, action: "quality_doc.approve", subject: "quality_doc", subjectId: id, details: { code: d[0].doc_code, version: Number(v[0].version_no), replaced: old[0] ? Number(old[0].version_no) : null, reviewDue: due } });
      msg = `Version ${v[0].version_no} approved: it is now the current one. Review by ${due}.`;
    } else {
      await conn.execute(`UPDATE acct_quality_doc_versions SET status = 'REJECTED', decided_by = ?, decided_at = NOW(), decision_note = ? WHERE id = ?`, [user.id, note, Number(v[0].id)]);
      await audit(conn, { businessId, userId: user.id, action: "quality_doc.reject", subject: "quality_doc", subjectId: id, details: { code: d[0].doc_code, version: Number(v[0].version_no), reason: note } });
      msg = `Version ${v[0].version_no} not approved. The writer can make a new draft.`;
    }
    if (err) await conn.rollback(); else await conn.commit();
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  } finally {
    conn.release();
  }
  if (err) go(page, "error", err);
  revalidatePath(LIST);
  revalidatePath(page);
  go(page, "saved", msg);
}

/** Reviewed and still right: the current version stays, the next review date moves on (owner). */
export async function confirmReviewAction(form: FormData): Promise<void> {
  const id = Number(form.get("doc_id"));
  const page = `${LIST}/${Number.isSafeInteger(id) ? id : 0}`;
  const user = await requireAccess("quality");
  if (!canApproveDocs(user.role)) go(page, "error", "Only the owner confirms a review.");
  const businessId = user.legal_business_id;
  const [d] = await db.execute<Row[]>(
    `SELECT q.doc_code, q.review_months, v.id AS vid, v.version_no, DATE_FORMAT(v.review_due, '%Y-%m-%d') AS due
       FROM acct_quality_docs q JOIN acct_quality_doc_versions v ON v.doc_id = q.id AND v.status = 'CURRENT'
      WHERE q.legal_business_id = ? AND q.id = ? AND q.status = 'ACTIVE'`,
    [businessId, id]
  );
  if (!d[0]) go(page, "error", "There is no current version to review.");
  const due = reviewDue(todayInIndia(), Number(d[0].review_months));
  await db.execute(`UPDATE acct_quality_doc_versions SET review_due = ? WHERE id = ?`, [due, Number(d[0].vid)]);
  await audit(db, { businessId, userId: user.id, action: "quality_doc.reviewed", subject: "quality_doc", subjectId: id, details: { code: d[0].doc_code, version: Number(d[0].version_no), before: { reviewDue: d[0].due }, after: { reviewDue: due } } });
  revalidatePath(LIST);
  go(page, "saved", `Reviewed: version ${d[0].version_no} stays. Next review by ${due}.`);
}

/** Withdraws a paper no longer used (owner), with a reason. Kept with all versions. */
export async function withdrawDocAction(form: FormData): Promise<void> {
  const id = Number(form.get("doc_id"));
  const page = `${LIST}/${Number.isSafeInteger(id) ? id : 0}`;
  const user = await requireAccess("quality");
  if (!canApproveDocs(user.role)) go(page, "error", "Only the owner withdraws a paper.");
  const reason = t(form, "reason");
  if (reason.length < 3) go(page, "error", "Write why it is withdrawn.");
  const businessId = user.legal_business_id;
  const [d] = await db.execute<Row[]>(`SELECT doc_code, status FROM acct_quality_docs WHERE legal_business_id = ? AND id = ?`, [businessId, id]);
  if (!d[0] || d[0].status !== "ACTIVE") go(page, "error", "That paper was not found or is already withdrawn.");
  await db.execute(`UPDATE acct_quality_docs SET status = 'WITHDRAWN', withdraw_reason = ?, withdrawn_by = ?, withdrawn_at = NOW() WHERE legal_business_id = ? AND id = ?`, [reason, user.id, businessId, id]);
  await audit(db, { businessId, userId: user.id, action: "quality_doc.withdraw", subject: "quality_doc", subjectId: id, details: { code: d[0].doc_code, before: { status: "ACTIVE" }, after: { status: "WITHDRAWN" }, reason } });
  revalidatePath(LIST);
  go(page, "saved", "Withdrawn. It stays in the list under Withdrawn with all its versions.");
}

/** Changes who keeps the paper up to date and how often it is reviewed (owner). */
export async function updateDocSettingsAction(form: FormData): Promise<void> {
  const id = Number(form.get("doc_id"));
  const page = `${LIST}/${Number.isSafeInteger(id) ? id : 0}`;
  const user = await requireAccess("quality");
  if (!canApproveDocs(user.role)) go(page, "error", "Only the owner changes these.");
  const businessId = user.legal_business_id;
  const months = Number(t(form, "review_months"));
  if (!Number.isInteger(months) || months < 1 || months > 60) go(page, "error", "Review every 1 to 60 months.");
  const keeperId = await keeper(businessId, t(form, "keeper_user_id"));
  const [d] = await db.execute<Row[]>(`SELECT doc_code, keeper_user_id, review_months FROM acct_quality_docs WHERE legal_business_id = ? AND id = ?`, [businessId, id]);
  if (!d[0]) go(page, "error", "That paper was not found.");
  await db.execute(`UPDATE acct_quality_docs SET keeper_user_id = ?, review_months = ? WHERE legal_business_id = ? AND id = ?`, [keeperId, months, businessId, id]);
  await audit(db, { businessId, userId: user.id, action: "quality_doc.settings", subject: "quality_doc", subjectId: id, details: { code: d[0].doc_code, before: { keeper: d[0].keeper_user_id, reviewMonths: d[0].review_months }, after: { keeper: keeperId, reviewMonths: months } } });
  revalidatePath(page);
  go(page, "saved", "Saved. The new review period applies from the next approval or review.");
}
