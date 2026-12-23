/**
 * Author: Ravi Shanker Vidapalapati
 * Created (23 Dec 2026, review D33-05, P0 conditional): the uploaded-files backup must not carry another owner's
 * private papers (Form 16 PDFs in My money). Private papers are kept in the same folder as the company's other
 * documents, so the backup leaves out every file named in a table that has both owner_user_id and file_key, for any
 * owner other than the one taking the backup (removed rows too: the file stays on disk). Tables are found from the
 * database itself, so a new owner-private table with files is covered without changing this list. Any failure to read
 * them stops the backup (never given unfiltered).
 */
import "server-only";
import { readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { Pool, RowDataPacket } from "mysql2/promise";

/** File keys of other owners' private papers in this company. */
export async function otherOwnersFiles(db: Pick<Pool, "query">, businessId: number, userId: number): Promise<string[]> {
  const [tables] = await db.query<RowDataPacket[]>(
    `SELECT c1.TABLE_NAME AS t FROM information_schema.COLUMNS c1
       JOIN information_schema.COLUMNS c2 ON c2.TABLE_SCHEMA = c1.TABLE_SCHEMA AND c2.TABLE_NAME = c1.TABLE_NAME AND c2.COLUMN_NAME = 'file_key'
       JOIN information_schema.COLUMNS c3 ON c3.TABLE_SCHEMA = c1.TABLE_SCHEMA AND c3.TABLE_NAME = c1.TABLE_NAME AND c3.COLUMN_NAME = 'legal_business_id'
      WHERE c1.TABLE_SCHEMA = DATABASE() AND c1.COLUMN_NAME = 'owner_user_id'`);
  const keys: string[] = [];
  for (const { t } of tables) {
    if (!/^[a-z0-9_]+$/.test(String(t))) throw new Error(`Unexpected table name ${String(t)}`);
    const [rows] = await db.query<RowDataPacket[]>(
      `SELECT file_key FROM \`${t}\` WHERE legal_business_id = ? AND file_key IS NOT NULL AND (owner_user_id IS NULL OR owner_user_id <> ?)`, [businessId, userId]);
    for (const r of rows) keys.push(String(r.file_key));
  }
  return keys;
}

/**
 * The tar arguments for the files backup: each folder by its own name, leaving out the listed files of the private
 * folder (exact names, no patterns). Writes the list to a temporary file; the caller removes it when tar ends.
 */
export async function filesBackupArgs(folders: string[], privateFolder: string, leaveOut: string[]): Promise<{ args: string[]; listFile: string | null }> {
  let listFile: string | null = null;
  const args = ["-czf", "-"];
  if (leaveOut.length) {
    listFile = path.join(tmpdir(), `backup-leave-out-${randomUUID()}.txt`);
    const base = path.basename(privateFolder);
    await writeFile(listFile, leaveOut.map((k) => `${base}/${k}`).join("\n") + "\n", { mode: 0o600 });
    args.push("--no-wildcards", "--anchored", `--exclude-from=${listFile}`);
  }
  for (const f of folders) args.push(`-C${path.dirname(f)}`, path.basename(f));
  return { args, listFile };
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (23 Dec 2026, review D34 on D33-05): the personal folders the taker may not have: every
 * personal/<company>/<owner> folder on disk except the taker's own, found by looking at the disk itself, so a paper
 * that no record points to any more (a replaced Form 16) is left out too. A folder that cannot be read stops the
 * backup (never given unfiltered); no personal folder yet is not an error.
 */
export async function otherOwnersFolders(privateFolder: string, businessId: number, userId: number): Promise<string[]> {
  const base = path.join(privateFolder, "personal");
  const list = async (dir: string) => {
    try { return await readdir(dir, { withFileTypes: true }); }
    catch (e) { if ((e as { code?: string }).code === "ENOENT") return []; throw e; }
  };
  const out: string[] = [];
  for (const company of await list(base)) {
    const companyPath = path.join(base, company.name);
    if (!company.isDirectory()) { out.push(`personal/${company.name}`); continue; }
    for (const owner of await list(companyPath)) {
      if (company.name === String(businessId) && owner.name === String(userId) && owner.isDirectory()) continue;
      out.push(`personal/${company.name}/${owner.name}`);
    }
  }
  return out;
}
