import "server-only";

import { randomBytes } from "node:crypto";
import type { RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { isMissingTable } from "@/lib/db-errors";
import { businessSettings } from "@/lib/business-settings";
import { readMediaRange } from "@/lib/media-storage";
import { DOC_KINDS, makeCheckCode, type DocKind } from "@/lib/esign-core";

export const ESIGN_KEYS = { image: "esign_image_key", name: "esign_name", title: "esign_title" } as const;

export type Signatory = { imageKey: string; name: string; title: string };

/** The owner's saved signature, or null when none is saved yet (papers then keep a plain signature line). */
export async function signatory(businessId: number): Promise<Signatory | null> {
  const s = await businessSettings(businessId, Object.values(ESIGN_KEYS));
  const imageKey = s[ESIGN_KEYS.image] ?? "";
  const name = s[ESIGN_KEYS.name] ?? "";
  if (!imageKey || !name) return null;
  return { imageKey, name, title: s[ESIGN_KEYS.title] ?? "" };
}

/** The signature picture as a data URL (for PDFs and printed pages), or null. */
export async function signatureImage(sig: Signatory | null): Promise<string | null> {
  if (!sig) return null;
  const data = await readMediaRange(sig.imageKey).catch(() => null);
  if (!data) return null;
  const png = data[0] === 0x89 && data[1] === 0x50;
  return `data:image/${png ? "png" : "jpeg"};base64,${Buffer.from(data).toString("base64")}`;
}

export type SignedMark = {
  name: string; title: string; image: string | null; signedAt: string; code: string | null; verifyUrl: string | null;
};

/**
 * Signs a finished paper once: the first time it is shown after it became final, its check code is made and kept,
 * so the same paper always shows the same code and date. Null when no signature is saved. Before migration 119
 * the signature still shows, without a check code.
 */
export async function signDocument(p: {
  businessId: number; kind: DocKind; docId: number; title: string; person: string | null; origin: string;
}): Promise<SignedMark | null> {
  const sig = await signatory(p.businessId);
  if (!sig) return null;
  const image = await signatureImage(sig);
  const today = new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }).format(new Date());
  try {
    const [have] = await db.execute<RowDataPacket[]>(
      `SELECT check_code, signed_by_name, signed_by_title, DATE_FORMAT(signed_at, '%d %b %Y') AS d FROM acct_document_signatures
        WHERE legal_business_id = ? AND doc_type = ? AND doc_id = ?`, [p.businessId, p.kind, p.docId]);
    if (have[0]) {
      return { name: String(have[0].signed_by_name), title: String(have[0].signed_by_title ?? ""), image, signedAt: String(have[0].d),
        code: String(have[0].check_code), verifyUrl: `${p.origin}/verify/${have[0].check_code}` };
    }
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const code = makeCheckCode(p.kind, randomBytes(8));
      try {
        await db.execute(
          `INSERT INTO acct_document_signatures (legal_business_id, doc_type, doc_id, check_code, title, person_label, signed_by_name, signed_by_title)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [p.businessId, p.kind, p.docId, code, p.title.slice(0, 150), p.person?.slice(0, 150) ?? null, sig.name, sig.title || null]);
        return { name: sig.name, title: sig.title, image, signedAt: today, code, verifyUrl: `${p.origin}/verify/${code}` };
      } catch (e) {
        const dup = (e as { code?: string }).code === "ER_DUP_ENTRY";
        if (!dup) throw e;
        // Two people opened the same paper at once: use the code the other one made.
        const [again] = await db.execute<RowDataPacket[]>(
          `SELECT check_code FROM acct_document_signatures WHERE legal_business_id = ? AND doc_type = ? AND doc_id = ?`, [p.businessId, p.kind, p.docId]);
        if (again[0]) return { name: sig.name, title: sig.title, image, signedAt: today, code: String(again[0].check_code), verifyUrl: `${p.origin}/verify/${again[0].check_code}` };
      }
    }
    return { name: sig.name, title: sig.title, image, signedAt: today, code: null, verifyUrl: null };
  } catch (e) {
    if (isMissingTable(e)) return { name: sig.name, title: sig.title, image, signedAt: today, code: null, verifyUrl: null };
    throw e;
  }
}

/** What the public check page shows for a code: no amounts, the person's name mostly hidden. */
export async function lookupCheckCode(code: string): Promise<null | { kind: string; title: string; person: string | null; company: string; signedBy: string; signedTitle: string; signedAt: string }> {
  try {
    const [rows] = await db.execute<RowDataPacket[]>(
      `SELECT s.doc_type, s.title, s.person_label, s.signed_by_name, s.signed_by_title, DATE_FORMAT(s.signed_at, '%d %b %Y') AS d,
              COALESCE(NULLIF(b.trading_name, ''), b.legal_name) AS company
         FROM acct_document_signatures s JOIN acct_legal_businesses b ON b.id = s.legal_business_id
        WHERE s.check_code = ?`, [code]);
    const r = rows[0];
    if (!r) return null;
    const kind = DOC_KINDS[String(r.doc_type) as DocKind]?.words ?? "Paper";
    return { kind, title: String(r.title), person: r.person_label ? String(r.person_label) : null, company: String(r.company ?? ""),
      signedBy: String(r.signed_by_name), signedTitle: String(r.signed_by_title ?? ""), signedAt: String(r.d) };
  } catch (e) {
    if (isMissingTable(e)) return null;
    throw e;
  }
}

/** The signature as it will look, for a paper on screen that is not final yet (no check code). Null when none saved. */
export async function previewMark(businessId: number): Promise<SignedMark | null> {
  const sig = await signatory(businessId);
  if (!sig) return null;
  const today = new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }).format(new Date());
  return { name: sig.name, title: sig.title, image: await signatureImage(sig), signedAt: today, code: null, verifyUrl: null };
}

/** The picture of a mark as bytes, for PDFs. */
export function markImageBytes(mark: SignedMark | null): Buffer | null {
  if (!mark?.image) return null;
  const b64 = mark.image.split(",")[1];
  return b64 ? Buffer.from(b64, "base64") : null;
}
