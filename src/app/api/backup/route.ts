import { createGzip } from "node:zlib";
import { Readable } from "node:stream";

import { getSessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { dumpSql } from "@/lib/backup-dump";
import { getBrand } from "@/lib/brand";

/**
 * Owner only: a copy of the accounting data of THIS company as a compressed SQL file.
 * Change (20 Dec 2026, review D25: SAAS-01, P0), Ravi Shanker Vidapalapati: before, every company's rows; now only the
 * signed-in owner's company (backup-dump.ts). The copy of the whole server is the hosting provider's job.
 * Change (21 Dec 2026, review D28-01): and only the signed-in owner's own private My money rows (not another owner's).
 */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return new Response("Sign in first.", { status: 401 });
  if (user.role !== "GROUP_OWNER") return new Response("Not allowed.", { status: 403 });

  const stamp = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 16).replace("T", "_").replace(":", "");
  const source = Readable.from(
    dumpSql(db, async (summary) => {
      await db.execute(
        `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json)
         VALUES (?, ?, 'BACKUP_DOWNLOADED', 'BACKUP', 0, ?)`,
        [user.legal_business_id, user.id, JSON.stringify(summary)]
      );
    }, user.legal_business_id, user.id), // review D28-01: only this owner's own private rows
    { objectMode: false, encoding: "utf8" }
  );
  const gzip = source.pipe(createGzip());
  source.on("error", (e) => {
    console.error("Backup failed:", e);
    gzip.destroy(e);
  });

  return new Response(Readable.toWeb(gzip) as ReadableStream, {
    headers: {
      "Content-Type": "application/gzip",
      "Content-Disposition": `attachment; filename="${(await getBrand(user.legal_business_id)).fileSlug}-backup-${stamp}.sql.gz"`,
      "Cache-Control": "no-store",
    },
  });
}
