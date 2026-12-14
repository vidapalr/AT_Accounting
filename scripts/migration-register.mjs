/**
 * Author: Ravi Shanker Vidapalapati
 * Created (14 Dec 2026, tracker 1.59 part 4, review 3.1 and 3.2): builds the database files register
 * (docs/MIGRATIONS.md) and the live check script (scripts/verify-migrations.sql) from the files themselves and the
 * full Git history, and keeps what the owner has filled in (status, live date, run by, result, check after).
 *
 * Before: the register was written once by hand from a shallow copy of the history, so 81 files showed the wrong
 * commit and date (the commit that copied them, not the one that brought them), descriptions were cut with "…",
 * and the undo note missed constraint drops and inserted settings. Now: commits and dates come from the oldest
 * commit that added each file (needs the full history: `git fetch --unshallow`), descriptions are the file's whole
 * opening comment, the kind of change is read from the SQL, and the objects each file creates are listed so the
 * live database can be checked file by file. The test (tests/migrations-register.test.mjs) uses the same functions.
 *
 * Run: node scripts/migration-register.mjs   (rewrites both files; owner columns are kept)
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const STATUSES = ["Included in base", "Verified", "Pending", "Unknown", "Failed", "Superseded"];
const BASE_LAST = 40; // 001-040 are inside db/base_schema_2026-10-28.sql

export function migrationFiles() {
  return readdirSync(join(ROOT, "migrations")).filter((f) => /^\d{3}_.*\.sql$/.test(f)).sort();
}

export function isShallow() {
  return execFileSync("git", ["rev-parse", "--is-shallow-repository"], { cwd: ROOT }).toString().trim() === "true";
}

/** The oldest commit that added the file, with its date (YYYY-MM-DD). */
export function introducedBy(file) {
  const out = execFileSync("git", ["log", "--diff-filter=A", "--format=%h %ad", "--date=short", "--", `migrations/${file}`], { cwd: ROOT }).toString().trim().split("\n");
  const last = out[out.length - 1] ?? "";
  const [commit, date] = last.split(" ");
  if (!commit) return { commit: "(not committed yet)", date: "" };
  return { commit: commit.slice(0, 7), date: date ?? "" };
}

/** The file's whole opening comment, without the number, the author and change lines, as one line. */
export function description(sql) {
  const head = [];
  for (const line of sql.split("\n")) {
    if (!line.startsWith("--")) { if (head.length && line.trim() === "") break; if (line.trim() !== "") break; continue; }
    head.push(line.replace(/^--\s?/, ""));
  }
  // The author and change block (Author: … Change (…): … Before … Now … Why …) is not the description: skip from
  // "Author:" up to the next line that starts with the file number ("135: …"), or to the end of the opening comment.
  const kept = [];
  let skipping = false;
  for (const l of head) {
    const t = l.trim();
    if (/^Author:/.test(t)) { skipping = true; continue; }
    if (skipping && /^\d{3}:/.test(t)) skipping = false;
    if (skipping || /^Idempotent|^-+$/.test(t)) continue;
    kept.push(l);
  }
  let text = kept.join(" ").replace(/\s+/g, " ").trim();
  text = text.replace(/^\d{3}[:_\s-]*(?:[a-z0-9_]+:)?\s*/i, "");
  return text.replace(/\|/g, "/");
}

/** What the file does to the database, read from its SQL (comments removed). */
export function changeKinds(sql) {
  const code = sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n").replace(/\/\*[\s\S]*?\*\//g, "").toUpperCase();
  const kinds = [];
  if (/\bCREATE TABLE\b|\bADD COLUMN\b|\bADD (UNIQUE )?(KEY|INDEX)\b|\bCREATE (UNIQUE )?INDEX\b/.test(code)) kinds.push("adds structure");
  if (/\bDROP (TABLE|COLUMN|INDEX|KEY|CONSTRAINT|FOREIGN KEY|CHECK)\b|\bMODIFY( COLUMN)?\b|\bCHANGE( COLUMN)?\b|\bRENAME\b/.test(code)) kinds.push("changes or drops structure");
  if (/\bINSERT\s+(IGNORE\s+)?INTO\b/.test(code)) kinds.push("inserts rows (settings, accounts or places)");
  if (/\bUPDATE\s+[A-Z_`]+\s/.test(code) || /\bDELETE\s+FROM\b/.test(code)) kinds.push("changes existing data");
  return kinds.length ? kinds : ["no database change"];
}

export const undoNote = (kinds) =>
  kinds.every((k) => k === "adds structure" || k === "no database change")
    ? "Additive: can stay"
    : "Read the file before any rollback";

/** Tables, columns and keys the file creates: what the live check looks for. */
export function markers(sql) {
  const code = sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n").replace(/\/\*[\s\S]*?\*\//g, "");
  const found = [];
  for (const stmt of code.split(/;\s*(?:\n|$)/)) {
    const t = stmt.replace(/`/g, "");
    const create = t.match(/CREATE TABLE\s+(?:IF NOT EXISTS\s+)?([a-z0-9_]+)/i);
    if (create) {
      found.push({ type: "table", table: create[1] });
      const uq = [...t.matchAll(/UNIQUE KEY\s+([a-z0-9_]+)/gi)].map((m) => m[1]);
      for (const k of uq) found.push({ type: "key", table: create[1], name: k });
      continue;
    }
    const alter = t.match(/ALTER TABLE\s+([a-z0-9_]+)/i);
    if (alter) {
      for (const m of t.matchAll(/ADD COLUMN\s+(?:IF NOT EXISTS\s+)?([a-z0-9_]+)/gi)) found.push({ type: "column", table: alter[1], name: m[1] });
      for (const m of t.matchAll(/ADD (?:UNIQUE )?(?:KEY|INDEX)\s+(?:IF NOT EXISTS\s+)?([a-z0-9_]+)/gi)) found.push({ type: "key", table: alter[1], name: m[1] });
    }
    const idx = t.match(/CREATE (?:UNIQUE )?INDEX\s+(?:IF NOT EXISTS\s+)?([a-z0-9_]+)\s+ON\s+([a-z0-9_]+)/i);
    if (idx) found.push({ type: "key", table: idx[2], name: idx[1] });
  }
  const seen = new Set();
  return found.filter((m) => { const k = JSON.stringify(m); if (seen.has(k)) return false; seen.add(k); return true; });
}

export const markerText = (ms) => ms.length === 0 ? "none (data only: check by hand)" : ms.map((m) => m.type === "table" ? `table ${m.table}` : m.type === "column" ? `${m.table}.${m.name}` : `key ${m.table}.${m.name}`).join(", ");

/** Owner columns already in the register (status and the four live columns), by file name. */
function keptColumns(path) {
  const kept = new Map();
  if (!existsSync(path)) return kept;
  const header = readFileSync(path, "utf8").split("\n").find((l) => l.startsWith("| No. |")) ?? "";
  const cols = header.split("|").map((c) => c.trim());
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const m = line.match(/^\| (\d{3}) \| (\d{3}_[^ |]+\.sql) \|/);
    if (!m) continue;
    const cells = line.split("|").map((c) => c.trim());
    const get = (name) => { const i = cols.indexOf(name); return i >= 0 ? cells[i] ?? "" : ""; };
    // "Live (owner confirmed up to 090 on 18 Nov 2026)" was a note, not evidence of a run: not kept (review 3.2).
    const date = get("Live: date run").startsWith("Live (owner") ? "" : get("Live: date run");
    kept.set(m[2], { status: get("Live status"), date, by: get("Live: run by"), result: get("Live: result"), check: get("Live: check after") });
  }
  return kept;
}

export function defaultStatus(n, sql) {
  if (n <= BASE_LAST) return "Included in base";
  if (/^--\s*\d{3}:\s*NOT NEEDED/m.test(sql)) return "Superseded";
  return "Unknown";
}

export function buildRows() {
  return migrationFiles().map((f) => {
    const n = Number(f.slice(0, 3));
    const sql = readFileSync(join(ROOT, "migrations", f), "utf8");
    const kinds = changeKinds(sql);
    return { n, file: f, ...introducedBy(f), desc: description(sql), kinds, undo: undoNote(kinds), markers: markers(sql), sql };
  });
}

function main() {
  if (isShallow()) {
    console.error("This copy has only part of the Git history. Run: git fetch --unshallow   then run this again.");
    process.exit(1);
  }
  const regPath = join(ROOT, "docs", "MIGRATIONS.md");
  const kept = keptColumns(regPath);
  const rows = buildRows();
  const out = [
    "# Database files register (migrations)",
    "",
    "Author: Ravi Shanker Vidapalapati. Created 14 Dec 2026 (tracker 1.59 part 3); rebuilt 14 Dec 2026 (part 4, review 3.1",
    "and 3.2) from the full Git history by `node scripts/migration-register.mjs`, which keeps the status and live columns",
    "filled in by hand. This is the one authoritative list of database files; `docs/GO_LIVE.md` and every release record",
    "point here.",
    "",
    "## Status of each file on the LIVE database",
    "",
    "| Status | Meaning |",
    "|---|---|",
    "| Included in base | Part of `db/base_schema_2026-10-28.sql` (001 to 040): a new database has it. |",
    "| Verified | The live check (`scripts/verify-migrations.sql`) found everything this file creates, or for a data-only file, the owner checked the data by hand. |",
    "| Pending | Confirmed missing on live and needed: run it. |",
    "| Unknown | No evidence yet. **Do not run it just because the date is blank.** Run the live check first. |",
    "| Failed | Run on live and gave an error: see the result column. |",
    "| Superseded | Not needed any more (the file says so); running it does nothing harmful. |",
    "",
    "## How to use it",
    "",
    "1. Paste `scripts/verify-migrations.sql` in phpMyAdmin on the LIVE database. It lists every file 041 onwards with",
    "   Present, Partly present, Missing, or Data only (check by hand), and checks the unique key 135 needs.",
    "2. Present: set Live status to **Verified** (date and \"live check\" in the columns). Missing: set **Pending**.",
    "   Partly present or Data only: read the file and decide with the developer before running anything; files whose",
    "   undo note says \"Read the file\" change existing data or structure, and running them again on live data needs care.",
    "3. Run only **Pending** files, in number order. Fill the four live columns. Run the check again.",
    "4. A new file gets its row in the same commit (run the builder; the test fails otherwise) and is named in the release record.",
    "",
    "Order and dependency: files run in number order and each assumes every lower number. Test evidence: every file from",
    "041 is run twice on a fresh database by the GitHub check on each push (\"Build a fresh database\").",
    "",
    "## Required for the current release",
    "",
    "| File | Why |",
    "|---|---|",
    "| 135_operation_keys.sql | Duplicate protection: approvals, assistant drafts and forms are saved once. The live check must show table acct_operation_keys AND its unique key uq_operation_key. |",
    "| 136_approval_post_attempt.sql | Only the current \"Post it now\" attempt writes an approval's result (tracker 1.59 part 4). Without it posting works as before, without that protection. |",
    "",
    "## Register",
    "",
    "| No. | File | Brought by (commit, date) | What it is for | Needs first | What it does to the database | Creates (live check looks for) | Test database | Live status | Live: date run | Live: run by | Live: result | Live: check after | Undo on rollback |",
    "|---|---|---|---|---|---|---|---|---|---|---|---|---|---|",
  ];
  for (const r of rows) {
    const k = kept.get(r.file) ?? {};
    const status = STATUSES.includes(k.status) ? k.status : defaultStatus(r.n, r.sql);
    const test = r.n <= BASE_LAST ? "In base schema" : "Passes in GitHub check";
    const needs = r.n === 1 ? "—" : `${String(r.n - 1).padStart(3, "0")} and lower`;
    out.push(`| ${String(r.n).padStart(3, "0")} | ${r.file} | ${`${r.commit} ${r.date}`.trim()} | ${r.desc} | ${needs} | ${r.kinds.join("; ")} | ${markerText(r.markers)} | ${test} | ${status} | ${k.date ?? ""} | ${k.by ?? ""} | ${k.result ?? ""} | ${k.check ?? ""} | ${r.undo} |`);
  }
  out.push("");
  writeFileSync(regPath, out.join("\n"));

  // The live check: one row per file from 041, found / expected objects.
  const q = (s) => `'${s.replace(/'/g, "''")}'`;
  const parts = rows.filter((r) => r.n > BASE_LAST).map((r) => {
    if (r.markers.length === 0) return `SELECT ${q(r.file)} AS file, 0 AS expected, 0 AS found, 'Data only: check by hand' AS result`;
    const checks = r.markers.map((m) => m.type === "table"
      ? `(SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ${q(m.table)})`
      : m.type === "column"
        ? `(SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ${q(m.table)} AND COLUMN_NAME = ${q(m.name)})`
        : `(SELECT COUNT(*) > 0 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ${q(m.table)} AND INDEX_NAME = ${q(m.name)})`);
    const found = checks.join(" + ");
    return `SELECT ${q(r.file)} AS file, ${r.markers.length} AS expected, ${found} AS found, CASE WHEN ${found} = ${r.markers.length} THEN 'Present' WHEN ${found} = 0 THEN 'Missing' ELSE 'Partly present' END AS result`;
  });
  const verify = [
    "-- Author: Ravi Shanker Vidapalapati",
    "-- Created (14 Dec 2026, tracker 1.59 part 4, review 3.2) by scripts/migration-register.mjs. Do not edit by hand.",
    "-- What it does: READS ONLY. For each database file from 041 it counts how many of the tables, columns and keys the",
    "-- file creates exist on THIS database (information_schema), and says Present, Partly present, Missing, or",
    "-- Data only (the file only changes data: check by hand). Paste it whole in phpMyAdmin (SQL tab) on the LIVE",
    "-- database and copy the result into docs/MIGRATIONS.md (Live status). It changes nothing.",
    "",
    parts.join("\nUNION ALL\n") + "\nORDER BY file;",
    "",
  ].join("\n");
  writeFileSync(join(ROOT, "scripts", "verify-migrations.sql"), verify);
  console.log(`Register: ${rows.length} files. Live check: ${parts.length} files.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
