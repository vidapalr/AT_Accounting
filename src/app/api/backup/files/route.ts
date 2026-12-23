import { PRIVATE_ROOT as PRIVATE_BASE } from "@/lib/private-root";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";

import { getSessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { getBrand } from "@/lib/brand";
import { companyCount } from "@/lib/backup-dump";
import { filesBackupArgs, otherOwnersFiles, otherOwnersFolders } from "@/lib/backup-private-files";
import { unlink } from "node:fs/promises";

/** Owner only: a compressed copy of uploaded documents and product photos/videos (the database backup does not hold these). */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return new Response("Sign in first.", { status: 401 });
  if (user.role !== "GROUP_OWNER") return new Response("Not allowed.", { status: 403 });
  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (20 Dec 2026, review D25: SAAS-01, P0): uploaded files are kept in one shared folder, not one per company.
   * Before: any company's owner could download the whole folder, other companies' documents included. Now: while this
   * server holds more than one company, the files copy is refused here; the server operator takes it from the hosting
   * File Manager. With one company it works as before.
   */
  if ((await companyCount(db)) > 1) {
    return new Response("This server holds more than one company, and uploaded files are kept together, so a files copy is not given here. Ask the server operator for it (Hostinger File Manager).", { status: 403 });
  }

  const folders = [PRIVATE_BASE];
  if (process.env.MEDIA_DIR) {
    const media = path.resolve(process.env.MEDIA_DIR);
    if (media !== PRIVATE_BASE && !media.startsWith(PRIVATE_BASE + path.sep)) folders.push(media);
  }
  const present = folders.filter((f) => existsSync(f));
  if (present.length === 0) return new Response("There are no uploaded files to back up yet.", { status: 404 });

  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (23 Dec 2026, review D33-05): Before: the whole private folder, so with two owners in one company one could
   * receive the other's Form 16 PDFs. Now: other owners' private papers are left out by name; if their list cannot
   * be read, no backup is given.
   */
  let leaveOut: string[];
  try {
    // Review D34 (23 Dec 2026): also every other owner's personal folder, whatever is in it.
    leaveOut = [...await otherOwnersFiles(db, user.legal_business_id, user.id), ...await otherOwnersFolders(PRIVATE_BASE, user.legal_business_id, user.id)];
  } catch {
    return new Response("The files backup could not check which papers are private to other owners, so it was not given. Try again.", { status: 503 });
  }
  const { args, listFile } = await filesBackupArgs(present, PRIVATE_BASE, leaveOut);
  const tar = spawn("tar", args, { stdio: ["ignore", "pipe", "pipe"] });
  if (listFile) tar.on("close", () => { void unlink(listFile).catch(() => undefined); });
  const failed = new Promise<boolean>((resolve) => { tar.on("error", () => resolve(true)); });
  const first = await Promise.race([failed, new Promise<boolean>((r) => setTimeout(() => r(false), 300))]);
  if (first) return new Response("This server cannot make a file backup. Download the files from Hostinger File Manager instead.", { status: 501 });

  await db.execute(
    `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json)
     VALUES (?, ?, 'FILES_BACKUP_DOWNLOADED', 'BACKUP', 0, ?)`,
    [user.legal_business_id, user.id, JSON.stringify({ folders: present.map((f) => path.basename(f)), privateLeftOut: leaveOut.length })]
  ).catch(() => undefined);

  const stamp = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 16).replace("T", "_").replace(":", "");
  return new Response(Readable.toWeb(tar.stdout) as ReadableStream, {
    headers: {
      "Content-Type": "application/gzip",
      "Content-Disposition": `attachment; filename="${(await getBrand(user.legal_business_id)).fileSlug}-files-${stamp}.tar.gz"`,
      "Cache-Control": "no-store",
    },
  });
}
