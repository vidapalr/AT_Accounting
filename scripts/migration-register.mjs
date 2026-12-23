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
  // Change (23 Dec 2026, review D33-08), Ravi Shanker Vidapalapati: a comment at the end of a code line is removed too.
  // Before: only whole comment lines were, so 151's column note "raised on every change" read as a CHANGE statement and
  // the file was wrongly listed as changing structure ("check by hand").
  const code = sql.split("\n").filter((l) => !l.trim().startsWith("--")).map((l) => l.replace(/\s--\s.*$/, "")).join("\n").replace(/\/\*[\s\S]*?\*\//g, "").toUpperCase();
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

/**
 * Tables, columns and keys the file creates or changes: what the live check looks for.
 * Change (14 Dec 2026, tracker 1.59 part 5, review 3.1 and 4.4), Ravi Shanker Vidapalapati: before, a key was "found"
 * when an index of that name existed (a non-unique index, or one on other columns, also passed) and a column when its
 * name existed; files that only MODIFY a column counted as "data only". Now: a key is checked for uniqueness and its
 * exact columns in order (with prefix lengths); a column for its data type, unsigned, NOT NULL and, where the file
 * gives a number, its default; a MODIFY for the resulting column type.
 */
function columnDef(rest) {
  const m = rest.trim().match(/^([a-z]+)(\s*\([^)]*\))?(.*)$/i);
  if (!m) return null;
  const base = m[1].toLowerCase();
  const tail = (m[3] ?? "").toUpperCase();
  const def = { dataType: base === "integer" ? "int" : base, unsigned: /\bUNSIGNED\b/.test(tail), notNull: /\bNOT NULL\b/.test(tail) };
  const dm = tail.match(/\bDEFAULT\s+(-?\d+(?:\.\d+)?)\b/);
  if (dm) def.defaultNumber = dm[1];
  if (base === "enum") def.columnType = `enum${m[2].replace(/\s+/g, "")}`.toLowerCase();
  return def;
}

function splitCols(list) {
  return list.split(",").map((c) => {
    const m = c.trim().replace(/`/g, "").match(/^([a-z0-9_]+)\s*(?:\((\d+)\))?/i);
    return m ? { name: m[1], sub: m[2] ? Number(m[2]) : null } : null;
  }).filter(Boolean);
}

export function markers(sql) {
  // Change (21 Dec 2026, review D27, migration verification): a comment after a statement's ";" or a column's "," on
  // the same line is removed too. Before: it kept the ";" from ending the statement, so in 145 the three ALTERs were
  // read as one and only work_done was checked (reply_text, replied_at and hold_reason were missed).
  const code = sql.split("\n").filter((l) => !l.trim().startsWith("--")).map((l) => l.replace(/([;,])\s+--\s.*$/, "$1")).join("\n").replace(/\/\*[\s\S]*?\*\//g, "");
  const found = [];
  for (const stmt of code.split(/;\s*(?:\n|$)/)) {
    const t = stmt.replace(/`/g, "");
    const create = t.match(/CREATE TABLE\s+(?:IF NOT EXISTS\s+)?([a-z0-9_]+)/i);
    if (create) {
      found.push({ type: "table", table: create[1] });
      for (const k of t.matchAll(/UNIQUE KEY\s+([a-z0-9_]+)\s*\(((?:[^()]|\(\d+\))*)\)/gi)) found.push({ type: "key", table: create[1], name: k[1], unique: true, cols: splitCols(k[2]) });
      continue;
    }
    const alter = t.match(/ALTER TABLE\s+([a-z0-9_]+)/i);
    if (alter) {
      for (const part of t.slice(alter.index + alter[0].length).split(/,(?![^()]*\))/)) {
        const add = part.match(/ADD COLUMN\s+(?:IF NOT EXISTS\s+)?([a-z0-9_]+)\s+([\s\S]*)/i);
        if (add) { found.push({ type: "column", table: alter[1], name: add[1], def: columnDef(add[2]) }); continue; }
        const key = part.match(/ADD (UNIQUE )?(?:KEY|INDEX)\s+(?:IF NOT EXISTS\s+)?([a-z0-9_]+)\s*\(((?:[^()]|\(\d+\))*)\)/i);
        if (key) { found.push({ type: "key", table: alter[1], name: key[2], unique: !!key[1], cols: splitCols(key[3]) }); continue; }
        const mod = part.match(/MODIFY(?: COLUMN)?\s+([a-z0-9_]+)\s+([\s\S]*)/i);
        if (mod) {
          const def = columnDef(mod[2]);
          const i = found.findIndex((f) => f.type === "column" && f.table === alter[1] && f.name === mod[1]);
          if (i >= 0) found.splice(i, 1); // a later MODIFY decides what the column must look like now
          found.push({ type: "column", table: alter[1], name: mod[1], def, modified: true });
        }
      }
    }
    const idx = t.match(/CREATE (UNIQUE )?INDEX\s+(?:IF NOT EXISTS\s+)?([a-z0-9_]+)\s+ON\s+([a-z0-9_]+)\s*\(((?:[^()]|\(\d+\))*)\)/i);
    if (idx) found.push({ type: "key", table: idx[3], name: idx[2], unique: !!idx[1], cols: splitCols(idx[4]) });
  }
  const seen = new Set();
  return found.filter((m) => { const k = `${m.type}:${m.table}:${m.name ?? ""}`; if (seen.has(k)) return false; seen.add(k); return true; });
}

const colList = (cols) => cols.map((c) => c.sub ? `${c.name}(${c.sub})` : c.name).join(",");
export const markerText = (ms) => ms.length === 0 ? "nothing to look for" : ms.map((m) =>
  m.extra ? `${m.type === "key" ? "key " : ""}${m.table}.${m.name} (must exist)`
  : m.loose ? `${m.type === "key" ? "key" : ""}${m.type === "key" ? " " : ""}${m.table}.${m.name} (exists; a later file changes it)`
  : m.type === "table" ? `table ${m.table}`
    : m.type === "column" ? `${m.table}.${m.name}${m.def ? ` ${m.def.columnType ?? m.def.dataType}${m.def.unsigned ? " unsigned" : ""}${m.def.notNull ? " not null" : ""}${m.def.defaultNumber !== undefined ? ` default ${m.def.defaultNumber}` : ""}` : ""}`
      : `${m.unique ? "unique key" : "key"} ${m.table}.${m.name}(${colList(m.cols)})`).join(", ");

/** One SQL test per marker: 1 when the live database has it exactly as the file makes it, else 0. */
export function markerCheck(m) {
  const q = (v) => `'${String(v).replace(/'/g, "''")}'`;
  const where = `TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ${q(m.table)}`;
  if (m.type === "table") return `(SELECT COUNT(*) FROM information_schema.TABLES WHERE ${where})`;
  if (m.loose && m.type === "column") return `(SELECT COUNT(*) FROM information_schema.COLUMNS WHERE ${where} AND COLUMN_NAME = ${q(m.name)})`;
  if (m.loose) return `(SELECT COUNT(DISTINCT INDEX_NAME) FROM information_schema.STATISTICS WHERE ${where} AND INDEX_NAME = ${q(m.name)})`;
  if (m.type === "column") {
    const conds = [`COLUMN_NAME = ${q(m.name)}`];
    const d = m.def;
    if (d) {
      if (d.columnType) conds.push(`REPLACE(LOWER(COLUMN_TYPE), ' ', '') = ${q(d.columnType)}`);
      else conds.push(d.dataType === "json" ? `DATA_TYPE IN ('json', 'longtext')` : `DATA_TYPE = ${q(d.dataType)}`);
      if (d.unsigned) conds.push(`COLUMN_TYPE LIKE '%unsigned%'`);
      if (d.notNull) conds.push(`IS_NULLABLE = 'NO'`);
      if (d.defaultNumber !== undefined) conds.push(`TRIM(BOTH CHAR(39) FROM COLUMN_DEFAULT) + 0 = ${d.defaultNumber}`);
    }
    return `(SELECT COUNT(*) FROM information_schema.COLUMNS WHERE ${where} AND ${conds.join(" AND ")})`;
  }
  const expectCols = colList(m.cols);
  return `(SELECT COUNT(*) FROM (SELECT INDEX_NAME, MIN(NON_UNIQUE) AS nu,
      GROUP_CONCAT(CONCAT(COLUMN_NAME, IF(SUB_PART IS NULL, '', CONCAT('(', SUB_PART, ')'))) ORDER BY SEQ_IN_INDEX SEPARATOR ',') AS cols
      FROM information_schema.STATISTICS WHERE ${where} AND INDEX_NAME = ${q(m.name)} GROUP BY INDEX_NAME) k
    WHERE k.cols = ${q(expectCols)}${m.unique ? " AND k.nu = 0" : ""})`;
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (15 Dec 2026, tracker 1.60, review 09 P1): whether the object exists in ANY form (table, column or key by
 * name). Used so that something that is there but not as the file makes it says "Partly present or different", not
 * "Missing". Before: a column with the wrong type counted 0 found, so a one-object file said Missing, which reads as
 * "run the file", while running it would fail or do nothing.
 */
export function existsCheck(m) {
  return markerCheck({ ...m, loose: true });
}

/** Owner columns already in the register (status and the four live columns), by file name. */
function keptColumns(path) {
  return existsSync(path) ? keptFromText(readFileSync(path, "utf8")) : new Map();
}
export function keptFromText(text) {
  const kept = new Map();
  const header = text.split("\n").find((l) => l.startsWith("| No. |")) ?? "";
  const cols = header.split("|").map((c) => c.trim());
  for (const line of text.split("\n")) {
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

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (23 Dec 2026, review D33-08): more for the live check to look for in files whose tables are made with
 * columns and keys the parser does not list (it lists a new table and its unique keys only). Each is checked for being
 * there (not its exact type). Kept here, not in the files, so files already run on live are never edited.
 */
const EXTRA_CHECKS = {
  "150_personal_form16.sql": [
    ...["owner_user_id", "tax_year", "taxable_salary", "tds", "file_key", "file_sha256", "status"].map((name) => ({ type: "column", table: "acct_personal_form16", name, loose: true, extra: true })),
    { type: "key", table: "acct_personal_form16", name: "idx_form16_owner", loose: true, extra: true },
  ],
  "151_scheduled_payments.sql": [
    ...["kind", "expense_id", "supplier_id", "amount", "due_date", "status", "paid_record_no", "version"].map((name) => ({ type: "column", table: "acct_scheduled_payments", name, loose: true, extra: true })),
    { type: "key", table: "acct_scheduled_payments", name: "idx_sched_due", loose: true, extra: true },
  ],
};

export function buildRows() {
  const rows = migrationFiles().map((f) => {
    const n = Number(f.slice(0, 3));
    const sql = readFileSync(join(ROOT, "migrations", f), "utf8");
    const kinds = changeKinds(sql);
    return { n, file: f, ...introducedBy(f), desc: description(sql), kinds, undo: undoNote(kinds), markers: [...markers(sql), ...(EXTRA_CHECKS[f] ?? [])], sql };
  });
  // A column or key that a LATER file changes again is checked exactly only for that later file; the earlier file
  // only needs it to exist (for example 044 makes payment_method an ENUM that later files extend). Tracker 1.59 part 5.
  const last = new Map();
  rows.forEach((r, i) => r.markers.forEach((m) => { if (m.type !== "table") last.set(`${m.type}:${m.table}:${m.name}`, i); }));
  rows.forEach((r, i) => r.markers.forEach((m) => { if (m.type !== "table" && last.get(`${m.type}:${m.table}:${m.name}`) !== i) m.loose = true; }));
  return rows;
}

/** Heading under which text written by people is kept. */
export const NOTES_HEADING = "## Notes kept as written";
const NOTES_EXPLAINED = "_Kept by the generator exactly as written, wherever it was in this file. Move pasted results into a dated live-checks file._";
// Header lines written by earlier versions of this generator (14 and 15 Dec 2026): generated text, not notes.
const LEGACY_LIVE_LINES = [
  "# Live database record",
  "Author: Ravi Shanker Vidapalapati. Created 14 Dec 2026 (tracker 1.59 part 5). What has been run on the LIVE",
  "database, file by file. Kept by hand; `node scripts/migration-register.mjs` only adds rows for new files and never",
  "removes one. A file stays here after a code rollback (its table stays in the database). The app's own list is",
  "[MIGRATIONS.md](MIGRATIONS.md).",
  "| Status | Meaning |",
  "|---|---|",
  "| Included in base | Part of `db/base_schema_2026-10-28.sql` (001 to 040): a new database has it. |",
  "| Verified | `scripts/verify-migrations.sql` said Present (with no \"check by hand\"), or a person checked the data or structure by hand and wrote what in \"check after\". |",
  "| Pending | Confirmed missing on live and needed: run it. |",
  "| Unknown | No evidence yet. **Do not run it just because the date is blank.** Run the live check first. |",
  "| Failed | Run on live and gave an error: see the result column. |",
  "| Superseded | Not needed any more (the file says so); running it does nothing harmful. |",
  "How: paste `scripts/verify-migrations.sql` on live (it only reads). Present → Verified; Missing → Pending; \"Partly",
  "present or different\" or \"check by hand\" → read the file with the developer first. Run only Pending files, in number",
  "order; take a backup first for a file that changes data. Then fill the columns and run the check again.",
  "Required now: **135_operation_keys.sql** (the check must say Present: the table and a UNIQUE key on exactly",
  "legal_business_id, op_key) and **136_approval_post_attempt.sql** (column post_attempt INT UNSIGNED NOT NULL DEFAULT 0).",
  "Author: Ravi Shanker Vidapalapati. Created 14 Dec 2026 (tracker 1.59 part 5); 15 Dec 2026 (tracker 1.60): evidence",
  "files and notes are kept. What has been run on the LIVE database, file by file. Kept by hand;",
  "`node scripts/migration-register.mjs` only adds rows for new files and never removes a row, a note or an evidence",
  "link (it stops without writing if it would). A file stays here after a code rollback (its table stays in the",
  "database). The app's own list is [MIGRATIONS.md](MIGRATIONS.md).",
  "| Unknown | No evidence yet, or a \"check by hand\" is still open. **Do not run it just because the date is blank.** Run the live check first. |",
  "How: paste `scripts/verify-migrations.sql` on live (it only reads) and tick **Show all** so all rows are shown.",
  "Save the whole result as a new dated file in [live-checks/](live-checks/) (copy the latest one; leave out the",
  "database name, server and web addresses). Then update the rows here: Present → Verified; Missing → Pending;",
  "\"Partly present or different\" or \"check by hand\" → read the file with the developer first. Run only Pending files,",
  "in number order; take a backup first for a file that changes data. Then run the check again and save that too."
];

/**
 * Author: Ravi Shanker Vidapalapati
 * Change (15 Dec 2026, tracker 1.60, review D9-02 follow-up): a person's text is found ANYWHERE in the live record,
 * not only after the table. Before: only text after the table (or after the notes heading) was kept, so a note written
 * just below the table and before "Evidence", or above the table, was dropped and the loss check did not see it. Now:
 * every line that is not generated (header, legend, table, evidence links, older generator headers) is a person's
 * line; all of them are kept, in their order, under "Notes kept as written", and the loss check compares them all.
 */
function generatedLiveLines() {
  return new Set([...liveRecordText("", new Map(), [], []).split("\n"), ...LEGACY_LIVE_LINES, NOTES_EXPLAINED,
    "_Kept by the generator exactly as written below the table. Move pasted results into a dated live-checks file._", "None.", "None saved yet."]
    .map((l) => l.trimEnd()));
}
const isLiveRow = (l) => /^\| \d{3} \| \d{3}_/.test(l);
const isEvidenceLink = (l) => /^- \[[^\]]+\]\(live-checks\/[^)]+\)$/.test(l.trim());

/** A person's lines in the live record, in order, as blocks separated by one blank line. Pure. */
export function notesAfterTable(text) {
  if (!text) return "";
  const generated = generatedLiveLines();
  const isPersons = (l) => l.trim() !== "" && !isLiveRow(l) && !isEvidenceLink(l) && !generated.has(l.trimEnd());
  const blocks = [];
  let cur = [];
  for (const l of text.split("\n")) {
    if (isPersons(l)) { cur.push(l.trimEnd()); continue; }
    if (l.trim() === "" && cur.length) { cur.push(""); continue; }
    if (cur.length) { blocks.push(cur); cur = []; }
  }
  if (cur.length) blocks.push(cur);
  return blocks.map((b) => { while (b.length && b[b.length - 1] === "") b.pop(); return b.join("\n"); }).filter(Boolean).join("\n\n");
}

/**
 * The live record's text: header, the table (old rows kept as they are, new files added), the list of evidence
 * files, then every line a person wrote anywhere in the old record, unchanged. Pure, so it can be tested.
 */
export function liveRecordText(oldText, kept, rows, evidence) {
  const liveRows = new Map([...kept.entries()]);
  for (const r of rows) if (!liveRows.has(r.file)) liveRows.set(r.file, { status: defaultStatus(r.n, r.sql), date: "", by: "", result: "", check: "" });
  const live = [
    "# Live database record",
    "",
    "Author: Ravi Shanker Vidapalapati. Created 14 Dec 2026 (tracker 1.59 part 5); 15 Dec 2026 (tracker 1.60): evidence",
    "files and notes are kept. What has been run on the LIVE database, file by file. Kept by hand;",
    "`node scripts/migration-register.mjs` only adds rows for new files and never removes a row, a note or an evidence",
    "link (it stops without writing if it would). A file stays here after a code rollback (its table stays in the",
    "database). The app's own list is [MIGRATIONS.md](MIGRATIONS.md). Write your own notes under \"Notes kept as",
    "written\" at the end; a note written anywhere else is moved there, never deleted.",
    "",
    "| Status | Meaning |",
    "|---|---|",
    "| Included in base | Part of `db/base_schema_2026-10-28.sql` (001 to 040): a new database has it. |",
    "| Verified | `scripts/verify-migrations.sql` said Present (with no \"check by hand\"), or a person checked the data or structure by hand and wrote what in \"check after\". |",
    "| Pending | Confirmed missing on live and needed: run it. |",
    "| Unknown | No evidence yet, or a \"check by hand\" is still open. **Do not run it just because the date is blank.** Run the live check first. |",
    "| Failed | Run on live and gave an error: see the result column. |",
    "| Superseded | Not needed any more (the file says so); running it does nothing harmful. |",
    "",
    "How: paste `scripts/verify-migrations.sql` on live (it only reads) and tick **Show all** so all rows are shown.",
    "Save the whole result as a new dated file in [live-checks/](live-checks/) (copy the latest one; leave out the",
    "database name, server and web addresses). Then update the rows here: Present → Verified; Missing → Pending;",
    "\"Partly present or different\" or \"check by hand\" → read the file with the developer first. Run only Pending files,",
    "in number order; take a backup first for a file that changes data. Then run the check again and save that too.",
    "",
    "Required now: **135_operation_keys.sql** (the check must say Present: the table and a UNIQUE key on exactly",
    "legal_business_id, op_key) and **136_approval_post_attempt.sql** (column post_attempt INT UNSIGNED NOT NULL DEFAULT 0).",
    "",
    "| No. | File | Live status | Live: date run | Live: run by | Live: result | Live: check after |",
    "|---|---|---|---|---|---|---|",
  ];
  for (const [file, k] of [...liveRows.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const status = STATUSES.includes(k.status) ? k.status : defaultStatus(Number(file.slice(0, 3)), "");
    live.push(`| ${file.slice(0, 3)} | ${file} | ${status} | ${k.date ?? ""} | ${k.by ?? ""} | ${k.result ?? ""} | ${k.check ?? ""} |`);
  }
  live.push("", "## Evidence (live checks)", "");
  if (evidence.length === 0) live.push("None saved yet.");
  for (const f of evidence) live.push(`- [${f.replace(/\.md$/, "")}](live-checks/${f})`);
  const notes = oldText ? notesAfterTable(oldText) : "";
  live.push("", NOTES_HEADING, "", NOTES_EXPLAINED, "");
  live.push(notes || "None.");
  live.push("");
  return live.join("\n");
}

/**
 * Lines of the old record that the new text no longer has: table rows whose live columns changed or vanished, every
 * line a person wrote (anywhere), and evidence links. Empty = nothing lost.
 */
export function lostFromLive(oldText, newText) {
  const have = new Set(newText.split("\n").map((l) => l.trimEnd()));
  const rows = oldText.split("\n").filter(isLiveRow);
  const keptNew = keptFromText(newText);
  const lostRows = rows.filter((l) => {
    const f = l.split("|")[2].trim();
    const was = keptFromText(`| No. | File | Live status | Live: date run | Live: run by | Live: result | Live: check after |\n${l}`).get(f);
    const now = keptNew.get(f);
    return !now || ["date", "by", "result", "check"].some((k) => (was?.[k] ?? "") !== (now[k] ?? "")) || (STATUSES.includes(was?.status) && was.status !== now.status);
  });
  const persons = notesAfterTable(oldText).split("\n").filter((l) => l.trim() !== "");
  const links = oldText.split("\n").filter(isEvidenceLink);
  return [...lostRows, ...[...persons, ...links].filter((l) => !have.has(l.trimEnd()))];
}

/**
 * Author: Ravi Shanker Vidapalapati
 * Created (15 Dec 2026, tracker 1.60, review D9-02 "validate all user-written content before writing any generated
 * file"): lines of a fully generated file (the app list, the live check script) that a new run would drop, other than
 * the rows the generator rebuilds from the files. A hand edit there would be lost, so the run stops unless the
 * developer says the header change is intended (ACCEPT_GENERATED_HEADER_CHANGE=1). Pure.
 */
/**
 * Change (21 Dec 2026, review D27, migration verification), Ravi Shanker Vidapalapati: the live check's file rows can
 * run over several lines (a unique key's check is a sub-query). Before: only a row's first line counted as rebuilt, so
 * any change to such a row looked like lost hand-written lines and the run stopped. Now: the whole row, from its
 * "SELECT 'NNN_" line up to the next "UNION ALL" or "ORDER BY file;", counts as rebuilt. Pure.
 */
export function withoutRowBlocks(sqlText) {
  return sqlText.replace(/^SELECT '\d{3}_[\s\S]*?(?=^UNION ALL$|^ORDER BY file;$)/gm, "");
}

export function droppedHandLines(oldText, newText, isRebuiltRow) {
  const have = new Set(newText.split("\n").map((l) => l.trimEnd()));
  return oldText.split("\n").filter((l) => l.trim() !== "" && !isRebuiltRow(l) && !have.has(l.trimEnd()));
}

function main() {
  if (isShallow()) {
    console.error("This copy has only part of the Git history. Run: git fetch --unshallow   then run this again.");
    process.exit(1);
  }
  /*
   * Change (14 Dec 2026, tracker 1.59 part 5, review 3.4), Ravi Shanker Vidapalapati: two documents instead of one.
   * docs/MIGRATIONS.md is the APP register: exactly the files in this version of the code (its test checks that), no
   * live columns. docs/LIVE_DATABASE.md is the LIVE record: status and the four live columns, kept by hand, never
   * shortened (a file stays listed after a code rollback, because its table stays in the live database). Before: one
   * file held both, so after undoing a release the restored register listed 136 while the older code had only 135,
   * and the older version's own test failed. The release archive is docs/releases/.
   */
  const regPath = join(ROOT, "docs", "MIGRATIONS.md");
  const livePath = join(ROOT, "docs", "LIVE_DATABASE.md");
  const kept = existsSync(livePath) ? keptColumns(livePath) : keptColumns(regPath);
  const rows = buildRows();
  const out = [
    "# Database files register (migrations) — the app's list",
    "",
    "Author: Ravi Shanker Vidapalapati. Created 14 Dec 2026 (tracker 1.59 part 3); built from the full Git history by",
    "`node scripts/migration-register.mjs` (parts 4 and 5). It lists exactly the database files in this version of the",
    "code. What has been run on the LIVE database is kept separately in **[LIVE_DATABASE.md](LIVE_DATABASE.md)**; release",
    "records are in `docs/releases/`.",
    "",
    "Order and dependency: files run in number order and each assumes every lower number. Test evidence: every file from",
    "041 is run twice on a fresh database by the GitHub check on each push, and the live check script finds everything",
    "on that fresh database (a database test).",
    "",
    "## Register",
    "",
    "| No. | File | Brought by (commit, date) | What it is for | Needs first | What it does to the database | Creates (live check looks for) | Test database | Undo on rollback |",
    "|---|---|---|---|---|---|---|---|---|",
  ];
  for (const r of rows) {
    const test = r.n <= BASE_LAST ? "In base schema" : "Passes in GitHub check";
    const needs = r.n === 1 ? "—" : `${String(r.n - 1).padStart(3, "0")} and lower`;
    out.push(`| ${String(r.n).padStart(3, "0")} | ${r.file} | ${`${r.commit} ${r.date}`.trim()} | ${r.desc} | ${needs} | ${r.kinds.join("; ")} | ${markerText(r.markers)} | ${test} | ${r.undo} |`);
  }
  out.push("");
  const regText = out.join("\n");

  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (15 Dec 2026, tracker 1.60, review 09 D9-02): the live record keeps EVERYTHING the owner wrote. Before: only
   * the table rows were kept, so results pasted below the table (43 lines on 14 Dec) were silently dropped on the next
   * run. Now: text after the table is kept, as it is, under "Notes kept as written"; the dated evidence files in
   * docs/live-checks/ are listed; and the run stops without writing if anything old would be lost (checked line by line).
   */
  const oldLive = existsSync(livePath) ? readFileSync(livePath, "utf8") : null;
  const oldReg = existsSync(regPath) ? readFileSync(regPath, "utf8") : "";
  const evidence = existsSync(join(ROOT, "docs", "live-checks"))
    ? readdirSync(join(ROOT, "docs", "live-checks")).filter((f) => /^\d{4}-\d{2}-\d{2}.*\.md$/.test(f)).sort()
    : [];
  const liveText = liveRecordText(oldLive ?? "", kept, rows, evidence);
  const lost = oldLive === null ? [] : lostFromLive(oldLive, liveText);
  if (lost.length > 0) {
    console.error(`Not written: docs/LIVE_DATABASE.md would lose ${lost.length} line(s), for example:\n  ${lost.slice(0, 3).join("\n  ")}`);
    process.exit(1);
  }

  // The live check: one row per file from 041, found / expected, with what still needs a person.
  const q = (v) => `'${v.replace(/'/g, "''")}'`;
  const parts = rows.filter((r) => r.n > BASE_LAST).map((r) => {
    const structureByHand = r.kinds.includes("changes or drops structure") && !r.markers.some((m) => m.modified);
    const dataByHand = r.kinds.includes("changes existing data") || r.kinds.includes("inserts rows (settings, accounts or places)");
    const extra = [structureByHand ? "structure change: check by hand" : "", dataByHand ? "data change: check by hand" : ""].filter(Boolean).join("; ");
    if (r.markers.length === 0) return `SELECT ${q(r.file)} AS file, 0 AS expected, 0 AS found, 0 AS exists_any, ${q(extra || "nothing to check")} AS result`;
    const found = r.markers.map(markerCheck).join(" + ");
    const exists = r.markers.map(existsCheck).join(" + ");
    const tail = extra ? ` (${extra})` : "";
    // Tracker 1.60 (review 09 P1): Missing only when nothing exists at all; something there but different is "Partly".
    return `SELECT ${q(r.file)} AS file, ${r.markers.length} AS expected, ${found} AS found, ${exists} AS exists_any, CASE WHEN ${found} = ${r.markers.length} THEN ${q("Present" + tail)} WHEN ${exists} = 0 THEN ${q("Missing" + tail)} ELSE ${q("Partly present or different" + tail)} END AS result`;
  });
  const verify = [
    "-- Author: Ravi Shanker Vidapalapati",
    "-- Created (14 Dec 2026, tracker 1.59 part 4, review 3.2) by scripts/migration-register.mjs. Do not edit by hand.",
    "-- What it does: READS ONLY. For each database file from 041 it counts how many of the tables, columns and keys the",
    "-- file creates exist on THIS database exactly as the file makes them (a unique key must be unique with exactly its",
    "-- columns; a column must have its type, unsigned, NOT NULL and number default), and says Present, Missing (none of",
    "-- them exists in any form) or Partly present or different (exists_any counts objects there in any form; 15 Dec",
    "-- 2026, tracker 1.60). \"check by hand\" means part of the file (a data change, or a structure change it cannot look",
    "-- for) needs a person: such a file is not Verified by this script alone. Paste it whole in phpMyAdmin (SQL tab) on",
    "-- the LIVE database, tick Show all, and save every row as a dated file in docs/live-checks/. It changes nothing.",
    "",
    parts.join("\nUNION ALL\n") + "\nORDER BY file;",
    "",
  ].join("\n");
  // Tracker 1.60 (review D9-02): every file is checked BEFORE any is written; one problem writes nothing.
  const verifyPath = join(ROOT, "scripts", "verify-migrations.sql");
  const oldVerify = existsSync(verifyPath) ? readFileSync(verifyPath, "utf8") : "";
  const accept = process.env.ACCEPT_GENERATED_HEADER_CHANGE === "1";
  const regDropped = droppedHandLines(oldReg, regText, (l) => /^\| \d{3} \| \d{3}_/.test(l));
  const sqlDropped = droppedHandLines(withoutRowBlocks(oldVerify), verify, (l) => /^(SELECT '\d{3}_|UNION ALL$|ORDER BY file;$)/.test(l.trim()));
  if (!accept && (regDropped.length || sqlDropped.length)) {
    console.error(`Not written: a line written by hand (not a file row) would be lost:\n  ${[...regDropped, ...sqlDropped].slice(0, 5).join("\n  ")}`);
    console.error("If this is an intended change to the generator's own header, run again with ACCEPT_GENERATED_HEADER_CHANGE=1.");
    process.exit(1);
  }
  writeFileSync(regPath, regText);
  writeFileSync(livePath, liveText);
  writeFileSync(verifyPath, verify);
  console.log(`Register: ${rows.length} files. Live check: ${parts.length} files.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
