/**
 * Author: Ravi Shanker Vidapalapati
 * Created (22 Dec 2026, tracker 1.76): opens a Form 16 PDF kept in My money. Only the owner who saved it, in the same
 * company, can open it (owner_user_id and legal_business_id both checked here, on the server).
 */
import type { RowDataPacket } from "mysql2";

import { getSessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { readStoredFile } from "@/lib/document-storage";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return new Response("Sign in first.", { status: 401 });
  if (user.role !== "GROUP_OWNER") return new Response("Not allowed.", { status: 403 });
  const { id } = await context.params;
  if (!/^[1-9]\d{0,15}$/.test(id)) return new Response("Not found.", { status: 404 });
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT file_key, file_name FROM acct_personal_form16 WHERE id = ? AND legal_business_id = ? AND owner_user_id = ? AND status = 'ACTIVE' AND file_key IS NOT NULL`,
    [Number(id), user.legal_business_id, user.id]);
  const doc = rows[0];
  if (!doc) return new Response("Not found.", { status: 404 });
  const buffer = await readStoredFile(String(doc.file_key)); // review D34: personal folder or the older shared place
  const name = String(doc.file_name ?? "Form16.pdf").replace(/[^A-Za-z0-9 ._-]+/g, "_").slice(0, 80);
  return new Response(new Uint8Array(buffer), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${name}"`, "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store" },
  });
}
