import "server-only";

import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import type { PaperLine } from "@/lib/loan-papers";

type Row = RowDataPacket & Record<string, string | number | null>;

/** Active checklist lines with their document's name; `ready` false before migration 132. */
export async function loadPaperLines(businessId: number): Promise<{ ready: boolean; lines: PaperLine[] }> {
  try {
    const [rows] = await db.execute<Row[]>(
      `SELECT p.id, p.paper_key, p.custom_name, p.document_id, d.document_name, d.status AS doc_status, p.period_label,
              DATE_FORMAT(p.expires_on, '%Y-%m-%d') AS expires_on, p.not_needed, p.note
         FROM acct_loan_paper_items p
         LEFT JOIN acct_business_documents d ON d.id = p.document_id AND d.legal_business_id = p.legal_business_id
        WHERE p.legal_business_id = ? AND p.status = 'ACTIVE' ORDER BY p.created_at, p.id`,
      [businessId]
    );
    return {
      ready: true,
      lines: rows.map((r) => ({
        id: Number(r.id), paperKey: String(r.paper_key), customName: r.custom_name === null ? null : String(r.custom_name),
        // An archived document no longer counts.
        documentId: r.document_id === null || r.doc_status !== "ACTIVE" ? null : Number(r.document_id),
        documentName: r.document_name === null ? null : `${r.document_name}${r.doc_status !== "ACTIVE" ? " (archived)" : ""}`,
        periodLabel: r.period_label === null ? null : String(r.period_label),
        expiresOn: r.expires_on === null ? null : String(r.expires_on),
        notNeeded: Number(r.not_needed) === 1, note: r.note === null ? null : String(r.note),
      })),
    };
  } catch (e) {
    if ((e as { code?: string }).code === "ER_NO_SUCH_TABLE") return { ready: false, lines: [] };
    throw e;
  }
}

/** Uploaded business documents to choose from (newest first). */
export async function loadDocumentChoices(businessId: number): Promise<{ id: number; name: string; uploaded: string }[]> {
  const [rows] = await db.execute<Row[]>(
    `SELECT id, document_name, DATE_FORMAT(created_at, '%Y-%m-%d') AS d FROM acct_business_documents
      WHERE legal_business_id = ? AND status = 'ACTIVE' AND funding_agreement_id IS NULL ORDER BY created_at DESC, id DESC LIMIT 300`,
    [businessId]
  );
  return rows.map((r) => ({ id: Number(r.id), name: String(r.document_name), uploaded: String(r.d) }));
}
