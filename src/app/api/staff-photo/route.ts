import { NextRequest } from "next/server";
import type { RowDataPacket } from "mysql2";
import sharp from "sharp";

import { db } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { isMissingColumn } from "@/lib/db-errors";
import { deleteMedia, detectMedia, saveMedia, MAX_IMAGE_BYTES } from "@/lib/media-storage";
import { seeOther } from "@/lib/redirect";

/**
 * Upload a staff photo (owner, 4 Dec 2026): the person themselves, or someone who may change staff records.
 * The photo is made small (480 px, JPEG) so pages stay fast on a phone; the old one is deleted.
 */
export async function POST(request: NextRequest) {
  const user = await getSessionUser();
  if (!user || user.role === "INVESTOR") return seeOther("/login");
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return seeOther("/home?photo=toolarge");
  }
  const employeeId = Number(form.get("employee_id"));
  const back = String(form.get("back") ?? "/home");
  const go = (result: string) => seeOther(`${back.startsWith("/") && !back.startsWith("//") ? back.split("?")[0] : "/home"}?photo=${result}`);
  if (!Number.isSafeInteger(employeeId) || employeeId <= 0) return go("failed");

  const [rows] = await db.execute<RowDataPacket[]>(`SELECT id, user_id FROM acct_employees WHERE legal_business_id = ? AND id = ?`, [user.legal_business_id, employeeId]);
  const e = rows[0];
  if (!e) return go("failed");
  if (Number(e.user_id) !== user.id && !canAccess(user, "salary", "EDIT")) return go("not-allowed");

  const file = form.get("photo");
  if (!(file instanceof File) || file.size === 0) return go("none");
  if (file.size > MAX_IMAGE_BYTES) return go("toolarge");
  const raw = Buffer.from(await file.arrayBuffer());
  if (detectMedia(raw)?.type !== "IMAGE") return go("not-photo");

  let small: Buffer;
  try {
    small = await sharp(raw).rotate().resize(480, 480, { fit: "cover", position: "attention" }).jpeg({ quality: 82 }).toBuffer();
  } catch {
    return go("not-photo");
  }

  let old: string | null = null;
  try {
    const [o] = await db.execute<RowDataPacket[]>(`SELECT photo_key FROM acct_employees WHERE legal_business_id = ? AND id = ?`, [user.legal_business_id, employeeId]);
    old = o[0]?.photo_key ? String(o[0].photo_key) : null;
  } catch (err) {
    if (isMissingColumn(err)) return go("setup");
    throw err;
  }
  const key = await saveMedia(small, "jpg");
  await db.execute(`UPDATE acct_employees SET photo_key = ? WHERE legal_business_id = ? AND id = ?`, [key, user.legal_business_id, employeeId]);
  if (old && old !== key) await deleteMedia(old);
  await db.execute(
    `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json) VALUES (?, ?, 'STAFF_PHOTO_CHANGED', 'EMPLOYEE', ?, '{}')`,
    [user.legal_business_id, user.id, employeeId]).catch(() => {});
  return go("saved");
}
