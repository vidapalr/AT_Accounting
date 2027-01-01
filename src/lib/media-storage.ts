import { PRIVATE_ROOT as PRIVATE_BASE } from "@/lib/private-root";
import "server-only";

import { randomUUID } from "node:crypto";
import { mkdir, readFile, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

/**
 * Where product photos and videos live. Set MEDIA_DIR on the hosting service to
 * a folder OUTSIDE the app folder, so a redeploy from git never deletes them.
 */
export const MEDIA_DIR =
  process.env.MEDIA_DIR || path.join(PRIVATE_BASE, "media");

export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 60 * 1024 * 1024;
export const MAX_AUDIO_BYTES = 15 * 1024 * 1024;

export type DetectedMedia = {
  type: "IMAGE" | "VIDEO";
  mime: string;
  ext: string;
};

/** Decide what a file really is from its first bytes, never from its name. */
export function detectMedia(b: Buffer): DetectedMedia | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    return { type: "IMAGE", mime: "image/jpeg", ext: "jpg" };
  }
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))) {
    return { type: "IMAGE", mime: "image/png", ext: "png" };
  }
  if (
    b.length >= 12 &&
    b.subarray(0, 4).toString("ascii") === "RIFF" &&
    b.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return { type: "IMAGE", mime: "image/webp", ext: "webp" };
  }
  if (b.length >= 12 && b.subarray(4, 8).toString("ascii") === "ftyp") {
    const brand = b.subarray(8, 12).toString("ascii");
    if (brand === "qt  ") return { type: "VIDEO", mime: "video/quicktime", ext: "mov" };
    return { type: "VIDEO", mime: "video/mp4", ext: "mp4" };
  }
  if (b.length >= 4 && b.subarray(0, 4).equals(Buffer.from("1a45dfa3", "hex"))) {
    return { type: "VIDEO", mime: "video/webm", ext: "webm" };
  }
  return null;
}

/** Music file kinds the browser can play, from the first bytes. */
export function detectAudio(b: Buffer): { mime: string; ext: string } | null {
  if (b.length >= 3 && b.subarray(0, 3).toString("ascii") === "ID3") return { mime: "audio/mpeg", ext: "mp3" };
  if (b.length >= 2 && b[0] === 0xff && (b[1] & 0xe0) === 0xe0) return { mime: "audio/mpeg", ext: "mp3" };
  if (b.length >= 4 && b.subarray(0, 4).toString("ascii") === "OggS") return { mime: "audio/ogg", ext: "ogg" };
  if (b.length >= 12 && b.subarray(0, 4).toString("ascii") === "RIFF" && b.subarray(8, 12).toString("ascii") === "WAVE") return { mime: "audio/wav", ext: "wav" };
  if (b.length >= 12 && b.subarray(4, 8).toString("ascii") === "ftyp") return { mime: "audio/mp4", ext: "m4a" };
  return null;
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Change (1 Jan 2027, build warning): mark runtime media paths as outside the build trace.
 * Before: Turbopack tried to trace environment-selected media paths into the deployment.
 * Now: save operations use the runtime filesystem without including that directory in tracing.
 * Why: media is uploaded to runtime storage and must not cause the whole project to be traced.
 */
export async function saveMedia(buffer: Buffer, ext: string): Promise<string> {
  await mkdir(MEDIA_DIR, { recursive: true, mode: 0o700 });
  const key = `${randomUUID()}.${ext}`;
  await writeFile(path.join(/*turbopackIgnore: true*/ MEDIA_DIR, key), buffer, { flag: "wx", mode: 0o600 });
  return key;
}

function safePath(key: string): string | null {
  if (!/^[a-f0-9-]{36}\.(jpg|png|webp|mp4|mov|webm|mp3|m4a|ogg|wav)$/.test(key)) return null;
  return path.join(MEDIA_DIR, key);
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Change (1 Jan 2027, build warning): mark runtime media inspection as outside the build trace.
 * Before: stat on an environment-selected path caused Turbopack project tracing.
 * Now: stat reads runtime storage only and is excluded from build tracing.
 * Why: media size is read at request time, not from a build-time source file.
 */
export async function mediaSize(key: string): Promise<number | null> {
  const full = safePath(key);
  if (!full) return null;
  try {
    return (await stat(/*turbopackIgnore: true*/ full)).size;
  } catch {
    return null;
  }
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Change (1 Jan 2027, build warning): mark runtime media reads as outside the build trace.
 * Before: readFile on an environment-selected path caused Turbopack project tracing.
 * Now: range and full-file reads happen from runtime storage without build tracing.
 * Why: uploaded media must remain outside deployment source tracing.
 */
export async function readMediaRange(key: string, start?: number, end?: number): Promise<Buffer | null> {
  const full = safePath(key);
  if (!full) return null;
  try {
    const data = await readFile(/*turbopackIgnore: true*/ full);
    return start === undefined ? data : data.subarray(start, (end ?? data.length - 1) + 1);
  } catch {
    return null;
  }
}

export async function deleteMedia(key: string): Promise<void> {
  const full = safePath(key);
  if (!full) return;
  try {
    await unlink(full);
  } catch {
    // Already gone.
  }
}
