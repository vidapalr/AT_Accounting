"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireGroupOwner } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { paperKeyOf, PAPERS } from "@/lib/loan-papers";

type Row = RowDataPacket & Record<string, string | number | null>;
const PAGE = "/documents/bank-papers";
const back = (kind: "saved" | "error", msg: string, anchor = ""): never => redirect(`${PAGE}?${kind}=${encodeURIComponent(msg.slice(0, 240))}${anchor}`);

/** Adds a line to the checklist: an uploaded document for a paper (with its period and end date), or "not needed". */
export async function addPaperLineAction(form: FormData): Promise<void> {
  const user = await requireGroupOwner();
  const businessId = user.legal_business_id;
  const text = (k: string) => String(form.get(k) ?? "").trim();
  const which = paperKeyOf(text("paper_key"), text("custom_name"));
  if (!which) back("error", "Choose the paper (or type the name of the paper the bank asked for).");
  const notNeeded = text("not_needed") === "1";
  const docRaw = Number(text("document_id"));
  const documentId = Number.isSafeInteger(docRaw) && docRaw > 0 ? docRaw : null;
  const expires = text("expires_on");
  const period = text("period_label").slice(0, 60) || null;
  const note = text("note").slice(0, 300) || null;
  if (!notNeeded && documentId === null) back("error", "Choose the uploaded document (upload it on Business documents first), or tick Not needed.");
  if (expires && !/^\d{4}-\d{2}-\d{2}$/.test(expires)) back("error", "The end date is not a date.");
  const def = PAPERS.find((p) => p.key === which!.key);
  if (!notNeeded && def?.expires && !expires) back("error", `${def.name} has an end date: type it so the app can warn before it runs out.`);
  if (documentId !== null) {
    const [d] = await db.execute<Row[]>(`SELECT id FROM acct_business_documents WHERE legal_business_id = ? AND id = ? AND status = 'ACTIVE'`, [businessId, documentId]);
    if (!d.length) back("error", "That document was not found.");
  }
  try {
    const [res] = await db.execute(
      `INSERT INTO acct_loan_paper_items (legal_business_id, paper_key, custom_name, document_id, period_label, expires_on, not_needed, note, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [businessId, which!.key, which!.customName, notNeeded ? null : documentId, period, notNeeded || !expires ? null : expires, notNeeded ? 1 : 0, note, user.id]
    );
    await audit(db, {
      businessId, userId: user.id, action: "loan_paper.add", subject: "loan_paper", subjectId: Number((res as { insertId: number }).insertId),
      details: { paper: which!.customName ?? which!.key, documentId, period, expires: expires || null, notNeeded },
    });
  } catch (e) {
    if ((e as { code?: string }).code === "ER_NO_SUCH_TABLE") back("error", "Run database file 132_loan_papers.sql in phpMyAdmin first.");
    throw e;
  }
  revalidatePath(PAGE);
  back("saved", notNeeded ? "Marked as not needed." : "Added to the checklist.", `#p-${which!.customName ? "CUSTOM" : which!.key}`);
}

/** Takes a line off the checklist (kept as REMOVED with who and when; the document itself stays). */
export async function removePaperLineAction(form: FormData): Promise<void> {
  const user = await requireGroupOwner();
  const businessId = user.legal_business_id;
  const id = Number(form.get("line_id"));
  const [r] = await db.execute<Row[]>(`SELECT paper_key, custom_name, document_id, period_label FROM acct_loan_paper_items WHERE legal_business_id = ? AND id = ? AND status = 'ACTIVE'`, [businessId, Number.isSafeInteger(id) ? id : 0]);
  if (!r[0]) back("error", "That line was not found.");
  await db.execute(`UPDATE acct_loan_paper_items SET status = 'REMOVED', removed_by = ?, removed_at = NOW() WHERE legal_business_id = ? AND id = ?`, [user.id, businessId, id]);
  await audit(db, { businessId, userId: user.id, action: "loan_paper.remove", subject: "loan_paper", subjectId: id, details: { before: { status: "ACTIVE", ...r[0] }, after: { status: "REMOVED" } } });
  revalidatePath(PAGE);
  back("saved", "Taken off the checklist. The document itself is still in Business documents.");
}
