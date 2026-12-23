
import { PRIVATE_ROOT as PRIVATE_BASE } from "@/lib/private-root";
import "server-only";

import { createHash, randomUUID } from "node:crypto";
import {
  mkdir,
  readFile,
  unlink,
  writeFile,
} from "node:fs/promises";
import path from "node:path";

const STORAGE_DIR = PRIVATE_BASE;

export const MAX_DOCUMENT_SIZE = 5 * 1024 * 1024;

export type AllowedDocumentType =
  | "application/pdf"
  | "image/jpeg"
  | "image/png";

export function detectDocumentType(
  buffer: Buffer
): AllowedDocumentType | null {
  if (
    buffer.length >= 5 &&
    buffer.subarray(0, 5).toString("ascii") === "%PDF-"
  ) {
    return "application/pdf";
  }

  if (
    buffer.length >= 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff
  ) {
    return "image/jpeg";
  }

  if (
    buffer.length >= 8 &&
    buffer.subarray(0, 8).equals(
      Buffer.from("89504e470d0a1a0a", "hex")
    )
  ) {
    return "image/png";
  }

  return null;
}

/**
 * Change (16 Dec 2026, tracker 1.61 review D16c), Author: Ravi Shanker Vidapalapati: `fixedKey` lets a caller note
 * the key in the database BEFORE the file is written (tax receipts), so a file can always be traced to its record.
 */
export function newDocumentKey(mimeType: AllowedDocumentType): string {
  return `${randomUUID()}.${mimeType === "application/pdf" ? "pdf" : mimeType === "image/jpeg" ? "jpg" : "png"}`;
}

/**
 * Change (16 Dec 2026, tracker 1.61 review D16d), Author: Ravi Shanker Vidapalapati: checks a stored document against
 * its saved size and SHA-256 fingerprint. "ok": the whole file is there; "missing": no such file; "different": a file
 * is there but cut off or changed; "unknown": the storage could not be read just now (never taken as "missing").
 * Before: a file of that name counted as there, even a cut-off one, and any read error counted as missing.
 */
export async function checkPrivateDocument(storageKey: string, size: number, sha256: string | null): Promise<"ok" | "missing" | "different" | "unknown"> {
  if (!/^[0-9a-f-]{36}\.(pdf|jpg|png)$/.test(storageKey)) return "missing";
  let buf: Buffer;
  try { buf = await readFile(path.join(STORAGE_DIR, storageKey)); }
  catch (e) { return (e as { code?: string }).code === "ENOENT" ? "missing" : "unknown"; }
  if (buf.length !== size) return "different";
  if (sha256 && createHash("sha256").update(buf).digest("hex") !== sha256) return "different";
  return "ok";
}

export async function savePrivateDocument(
  buffer: Buffer,
  mimeType: AllowedDocumentType,
  fixedKey?: string
) {
  await mkdir(STORAGE_DIR, {
    recursive: true,
    mode: 0o700,
  });

  const extension =
    mimeType === "application/pdf"
      ? "pdf"
      : mimeType === "image/jpeg"
        ? "jpg"
        : "png";

  const storageKey = fixedKey && /^[0-9a-f-]{36}\.(pdf|jpg|png)$/.test(fixedKey) ? fixedKey : `${randomUUID()}.${extension}`;

  const fullPath = path.join(
    STORAGE_DIR,
    storageKey
  );

  await writeFile(fullPath, buffer, {
    flag: "wx",
    mode: 0o600,
  });

  return storageKey;
}

export async function readPrivateDocument(
  storageKey: string
) {
  if (
    !/^[0-9a-f-]{36}\.(pdf|jpg|png)$/.test(storageKey)
  ) {
    throw new Error("Invalid storage key.");
  }

  return readFile(path.join(STORAGE_DIR, storageKey));
}

export async function deletePrivateDocument(
  storageKey: string
) {
  if (
    !/^[0-9a-f-]{36}\.(pdf|jpg|png)$/.test(storageKey)
  ) {
    throw new Error("Invalid storage key.");
  }

  await unlink(path.join(STORAGE_DIR, storageKey));
}

/**
 * A folder of files for one member of staff, kept outside the app folder:
 *   PRIVATE_DIR/staff/<company id>/<person id>/<name>.pdf|jpg|png
 * The storage key is the path under PRIVATE_DIR, so the file can be found again.
 */
const STAFF_KEY = /^staff\/[1-9]\d*\/[1-9]\d*\/[0-9a-f-]{36}\.(pdf|jpg|png)$/;

export function staffFolderPath(businessId: number, employeeId: number): string {
  return path.join(STORAGE_DIR, "staff", String(businessId), String(employeeId));
}

export async function saveStaffFile(
  businessId: number,
  employeeId: number,
  buffer: Buffer,
  mimeType: AllowedDocumentType
): Promise<string> {
  const folder = staffFolderPath(businessId, employeeId);
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const extension = mimeType === "application/pdf" ? "pdf" : mimeType === "image/jpeg" ? "jpg" : "png";
  const name = `${randomUUID()}.${extension}`;
  await writeFile(path.join(folder, name), buffer, { flag: "wx", mode: 0o600 });
  return `staff/${businessId}/${employeeId}/${name}`;
}

export async function readStaffFile(storageKey: string): Promise<Buffer> {
  if (!STAFF_KEY.test(storageKey)) throw new Error("Invalid storage key.");
  return readFile(path.join(STORAGE_DIR, storageKey));
}

export async function deleteStaffFile(storageKey: string): Promise<void> {
  if (!STAFF_KEY.test(storageKey)) throw new Error("Invalid storage key.");
  await unlink(path.join(STORAGE_DIR, storageKey));
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (23 Dec 2026, review D34 on D33-05, P0 conditional): owner-private papers (Form 16) are kept in a folder of
 * their own per company and owner: personal/<company>/<owner>/<uuid>.pdf under the private folder. The files backup
 * gives the taker only their own folder, so a paper of another owner can never be in it, even one no record points to
 * any more (a replaced PDF). Papers saved before this change keep their old place (readStoredFile reads both).
 */
const PERSONAL_KEY = /^personal\/[1-9]\d{0,15}\/[1-9]\d{0,15}\/[0-9a-f-]{36}\.pdf$/;
const ROOT_KEY = /^[0-9a-f-]{36}\.(pdf|jpg|png)$/;

export function newPersonalKey(businessId: number, ownerId: number): string {
  return `personal/${businessId}/${ownerId}/${randomUUID()}.pdf`;
}

export function isPersonalKey(key: string): boolean {
  return PERSONAL_KEY.test(key);
}

export async function savePersonalFile(key: string, buffer: Buffer): Promise<void> {
  if (!PERSONAL_KEY.test(key)) throw new Error("Invalid storage key.");
  const full = path.join(STORAGE_DIR, key);
  await mkdir(path.dirname(full), { recursive: true, mode: 0o700 });
  await writeFile(full, buffer, { flag: "wx", mode: 0o600 });
}

/** A stored paper by its key: a personal one, or one saved in the shared folder before. */
export async function readStoredFile(key: string): Promise<Buffer> {
  if (!PERSONAL_KEY.test(key) && !ROOT_KEY.test(key)) throw new Error("Invalid storage key.");
  return readFile(path.join(STORAGE_DIR, key));
}

/** Removes a stored paper; a file already gone is not an error. */
export async function deleteStoredFile(key: string): Promise<void> {
  if (!PERSONAL_KEY.test(key) && !ROOT_KEY.test(key)) throw new Error("Invalid storage key.");
  await unlink(path.join(STORAGE_DIR, key)).catch((e) => { if ((e as { code?: string }).code !== "ENOENT") throw e; });
}
