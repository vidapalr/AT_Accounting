/**
 * Author: Ravi Shanker Vidapalapati
 * Created (22 Dec 2026 evening, tracker 1.76, owner's real Form 16 came as two files): the Form 16 PDFs chosen on
 * My money > Business and tax. Part A and Part B may be separate files: at most two, each a real PDF up to 5 MB.
 * They are read together and kept as one PDF (Part A first, as chosen).
 */
import "server-only";
import { PDFDocument } from "pdf-lib";

import { MAX_DOCUMENT_SIZE } from "@/lib/document-storage";

export type Form16Files = { ok: true; buffers: Buffer[]; names: string[] } | { ok: false; problem: string };

/** The chosen files: none, or one or two PDFs. Anything else is refused with the reason. */
export async function form16Files(form: FormData): Promise<Form16Files> {
  const files = form.getAll("file").filter((f): f is File => f instanceof File && f.size > 0);
  if (files.length > 2) return { ok: false, problem: "Choose at most two PDFs: Part A and Part B of the same Form 16." };
  const buffers: Buffer[] = [];
  for (const f of files) {
    if (f.size > MAX_DOCUMENT_SIZE) return { ok: false, problem: `${f.name} is bigger than 5 MB.` };
    const b = Buffer.from(await f.arrayBuffer());
    if (b.subarray(0, 5).toString("ascii") !== "%PDF-") return { ok: false, problem: `${f.name} is not a PDF.` };
    buffers.push(b);
  }
  return { ok: true, buffers, names: files.map((f) => f.name) };
}

/** One PDF of all the parts, to keep. A single part is kept as it is (its signature stays intact). */
export async function joinPdfs(buffers: Buffer[]): Promise<Buffer> {
  if (buffers.length === 1) return buffers[0];
  const out = await PDFDocument.create();
  for (const b of buffers) {
    const doc = await PDFDocument.load(b, { ignoreEncryption: false });
    for (const page of await out.copyPages(doc, doc.getPageIndices())) out.addPage(page);
  }
  return Buffer.from(await out.save());
}
