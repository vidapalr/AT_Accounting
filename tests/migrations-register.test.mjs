// Author: Ravi Shanker Vidapalapati
// Created (14 Dec 2026, tracker 1.59 part 3, review 3.1); extended in parts 4 and 5. Checks, against the files and
// the full Git history:
// - docs/MIGRATIONS.md (the app's list) has exactly one row per file in THIS version of the code, counted row by row
//   (no map, so a repeated row is caught); number, commit and date, whole description, what the file does, what the
//   live check looks for and the undo note all match the files;
// - docs/LIVE_DATABASE.md (the live record) lists every file at least once and no file twice, with one of the six
//   statuses; it may list files the code no longer has (after a rollback);
// - the live check covers every file from 041 and only reads; go-live uses both documents.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { buildRows, changeKinds, defaultStatus, droppedHandLines, withoutRowBlocks, markers, isShallow, keptFromText, liveRecordText, lostFromLive, markerText, notesAfterTable, STATUSES, undoNote } from "../scripts/migration-register.mjs";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const table = (doc) => {
  const lines = doc.split("\n");
  const header = lines.find((l) => l.startsWith("| No. |")).split("|").map((c) => c.trim());
  const rows = lines.filter((l) => /^\| \d{3} \| \d{3}_/.test(l)).map((l) => l.split("|").map((c) => c.trim()));
  return { col: (name) => header.indexOf(name), rows };
};
const files = buildRows();
const app = table(read("docs/MIGRATIONS.md"));
const live = table(read("docs/LIVE_DATABASE.md"));
const appRow = (file) => app.rows.find((r) => r[app.col("File")] === file);

test("app list: exactly one row per file of this code, in order, numbers match", () => {
  const listed = app.rows.map((r) => r[app.col("File")]);
  assert.deepEqual(listed, files.map((f) => f.file), "rows must be the files, once each, in number order");
  for (const r of app.rows) assert.equal(r[app.col("No.")], r[app.col("File")].slice(0, 3));
});

test("app list: commit and date that brought each file match the Git history", { skip: isShallow() ? "shallow copy: no full history" : false }, () => {
  const wrong = files.filter((f) => appRow(f.file)[app.col("Brought by (commit, date)")] !== `${f.commit} ${f.date}`.trim());
  assert.deepEqual(wrong.map((f) => f.file), []);
});

test("app list: descriptions whole; kinds, live-check objects and undo notes match the SQL", () => {
  for (const f of files) {
    const r = appRow(f.file);
    assert.ok(r[app.col("What it is for")].length > 10, `${f.file}: no description`);
    assert.doesNotMatch(r[app.col("What it is for")], /…$/, `${f.file}: description cut`);
    assert.equal(r[app.col("What it does to the database")], changeKinds(f.sql).join("; "), f.file);
    assert.equal(r[app.col("Undo on rollback")], undoNote(changeKinds(f.sql)), f.file);
    assert.equal(r[app.col("Creates (live check looks for)")], markerText(f.markers), f.file);
  }
});

test("live record: every file once (more allowed after a rollback), valid statuses, base files marked", () => {
  const names = live.rows.map((r) => r[live.col("File")]);
  assert.equal(new Set(names).size, names.length, "a file is listed twice in the live record");
  for (const f of files) assert.ok(names.includes(f.file), `${f.file} missing from the live record`);
  for (const r of live.rows) {
    assert.ok(STATUSES.includes(r[live.col("Live status")]), `${r[live.col("File")]}: status "${r[live.col("Live status")]}"`);
    if (Number(r[live.col("No.")]) <= 40) assert.equal(r[live.col("Live status")], "Included in base");
  }
});

test("known cases: 118 superseded and drops a constraint; 135's key is unique on exactly its two columns; 136 column exact", () => {
  const f118 = files.find((f) => f.file.startsWith("118_"));
  assert.match(changeKinds(f118.sql).join(), /changes or drops structure/);
  assert.equal(defaultStatus(118, f118.sql), "Superseded");
  assert.match(markerText(files.find((f) => f.file.startsWith("135_")).markers), /unique key acct_operation_keys\.uq_operation_key\(legal_business_id,op_key\)/);
  assert.match(markerText(files.find((f) => f.file.startsWith("136_")).markers), /post_attempt int unsigned not null default 0/);
  for (const f of files.filter((x) => /\bINSERT\s+(IGNORE\s+)?INTO\b/i.test(x.sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n")))) {
    assert.equal(undoNote(changeKinds(f.sql)), "Read the file before any rollback", f.file);
  }
});

test("the live check covers every file from 041, only reads, and says 'check by hand' where it cannot look", () => {
  const v = read("scripts/verify-migrations.sql");
  for (const f of files.filter((x) => Number(x.file.slice(0, 3)) > 40)) assert.ok(v.includes(`'${f.file}' AS file`), f.file);
  const code = v.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
  assert.doesNotMatch(code, /\b(UPDATE|DELETE|INSERT|ALTER|DROP|CREATE)\b/);
  assert.match(v, /'045_[^']+' AS file, 1 AS expected/, "045's MODIFY is checked, not 'data only'");
  assert.match(v, /'118_[^']+' AS file, 0 AS expected, 0 AS found, 0 AS exists_any, 'structure change: check by hand'/);
});

test("go-live uses the app list and the live record", () => {
  const go = read("docs/GO_LIVE.md");
  assert.match(go, /verify-migrations\.sql/);
  assert.match(go, /LIVE_DATABASE\.md/);
  assert.doesNotMatch(go, /Only files after 090 are pending/);
  assert.doesNotMatch(go, /git checkout <newest merge> -- docs\/releases docs\/MIGRATIONS\.md/, "after an undo keep the live record, not the newer app list");
  assert.match(read("docs/ROADMAP.md"), /docs\/MIGRATIONS\.md/);
});

// ---- Tracker 1.60 (review 09 D9-02, 15 Dec 2026), Author: Ravi Shanker Vidapalapati ----
const HOSTING = /u\d{6,}_|hstgr|auth-db\d|127\.0\.0\.1:3306/i;
// Change (16 Dec 2026, tracker 1.61 review D16-07), Ravi Shanker Vidapalapati: the evidence files are read from the
// folder. Before: the two files of 14 and 15 Dec were written here, so saving a new live check failed the test.
const EVIDENCE = readdirSync(new URL("../docs/live-checks/", import.meta.url)).filter((f) => f.endsWith(".md")).sort();

test("live record: regenerating keeps every row, every note pasted below the table, and lists the evidence files", () => {
  const now = read("docs/LIVE_DATABASE.md");
  const pasted = "\nfile\texpected\tfound\tresult\n066_bill_terms.sql\t2\t2\tPresent (data change: check by hand)\nOwner note: checked 087 by hand on 15 Dec";
  const withNotes = now.replace(/## Notes kept as written[\s\S]*$/, "").trimEnd() + "\n" + pasted + "\n";
  const once = liveRecordText(withNotes, keptFromText(withNotes), files, EVIDENCE);
  const twice = liveRecordText(once, keptFromText(once), files, EVIDENCE);
  for (const text of [once, twice]) {
    assert.match(text, /066_bill_terms\.sql\t2\t2\tPresent \(data change: check by hand\)/);
    assert.match(text, /Owner note: checked 087 by hand on 15 Dec/);
    assert.match(text, /\[2026-12-14-partial\]\(live-checks\/2026-12-14-partial\.md\)/);
    assert.deepEqual(lostFromLive(withNotes, text), []);
  }
  assert.equal(twice, once, "a second run changes nothing");
});

test("live record: the 14 Dec results pasted below the table (commit 2fae375) all survive a regeneration", { skip: isShallow() ? "shallow copy" : false }, () => {
  let old;
  try { old = execFileSync("git", ["show", "2fae375:docs/LIVE_DATABASE.md"], { encoding: "utf8" }); } catch { return; }
  const kept = notesAfterTable(old).split("\n").filter((l) => l.trim());
  assert.equal(kept.filter((l) => /^\d{3}_.*\.sql\t/.test(l)).length, 25, "all 25 pasted results are read as notes");
  const text = liveRecordText(old, keptFromText(old), files, []);
  assert.deepEqual(lostFromLive(old, text), [], "nothing pasted may be dropped");
});

test("live record: a lost row, a changed live column or a dropped note is caught before writing", () => {
  const now = read("docs/LIVE_DATABASE.md");
  const row = now.split("\n").find((l) => l.startsWith("| 067 |"));
  assert.deepEqual(lostFromLive(now, now.replace(row + "\n", "")), [row]);
  assert.equal(lostFromLive(now, now.replace(row, row.replace("Present (live check 15 Dec 2026)", ""))).length, 1);
  const noted = now.replace(/None\.\s*$/, "Pasted line one\n");
  assert.deepEqual(lostFromLive(noted, now), ["Pasted line one"]);
});

test("live evidence: dated files exist for every link, carry no database or hosting names, and match the record", () => {
  const dir = new URL("../docs/live-checks/", import.meta.url);
  const saved = readdirSync(dir).filter((f) => f.endsWith(".md"));
  assert.ok(saved.length >= 1);
  for (const f of saved) {
    assert.match(f, /^\d{4}-\d{2}-\d{2}/, "evidence files are dated");
    assert.doesNotMatch(readFileSync(new URL(f, dir), "utf8"), HOSTING, `${f} must not name the database or server`);
  }
  const doc = read("docs/LIVE_DATABASE.md");
  assert.doesNotMatch(doc, HOSTING, "the live record must not name the database or server");
  for (const [, link] of doc.matchAll(/\]\((live-checks\/[^)]+)\)/g)) assert.ok(existsSync(new URL(`../docs/${link}`, import.meta.url)), link);
  // Every row marked Verified from a live check is Present (with nothing by hand) in the evidence file it links to;
  // every "check by hand" row stays Unknown. Updated 15 Dec 2026 (tracker 1.60): the full check of 15 Dec.
  for (const r of live.rows.filter((x) => /live check/.test(x[live.col("Live: result")]))) {
    const file = r[live.col("File")];
    const link = r[live.col("Live: check after")].match(/\((live-checks\/[^)]+)\)/)?.[1];
    assert.ok(link, `${file} links to its evidence`);
    const ev = readFileSync(new URL(`../docs/${link}`, import.meta.url), "utf8");
    const line = ev.split("\n").find((l) => l.startsWith(`| ${file} |`));
    assert.ok(line, `${file} is in ${link}`);
    if (r[live.col("Live status")] === "Verified") assert.match(line, /\| Present \|$/, `${file} is Present with no hand check`);
    else assert.match(line, /check by hand/, `${file} is Unknown only because of a hand check`);
  }
  for (const n of ["066", "074", "083", "086", "087", "088", "090"]) {
    assert.equal(live.rows.find((x) => x[live.col("No.")] === n)[live.col("Live status")], "Unknown", `${n} still needs a hand check`);
  }
  for (const n of ["135", "136"]) assert.equal(live.rows.find((x) => x[live.col("No.")] === n)[live.col("Live status")], "Verified", `${n} was Present on live, 15 Dec 2026`);
});

// Tracker 1.60 (review D9-02 follow-up), Ravi Shanker Vidapalapati: a note written in ANY section is kept and checked.
test("live record: a note written in every section (top, legend, just below the table, among the evidence, in notes) is kept", () => {
  const now = read("docs/LIVE_DATABASE.md");
  const lines = now.split("\n");
  const put = (afterPrefix, note) => { const i = lines.findIndex((l) => l.startsWith(afterPrefix)); assert.ok(i >= 0, afterPrefix); lines.splice(i + 1, 0, note); };
  put("# Live database record", "Note A: written under the title");
  put("| Superseded |", "Note B: written between the legend and the table");
  put("| 136 |", "Note C: written just below the table, before Evidence");
  put("- [2026-12-14-partial]", "Note D: written among the evidence links");
  put("## Notes kept as written", "Note E: written in the notes");
  const edited = lines.join("\n");
  const once = liveRecordText(edited, keptFromText(edited), files, EVIDENCE);
  for (const n of ["A", "B", "C", "D", "E"]) assert.match(once, new RegExp(`Note ${n}:`), `note ${n} kept`);
  assert.deepEqual(lostFromLive(edited, once), []);
  const twice = liveRecordText(once, keptFromText(once), files, EVIDENCE);
  assert.equal(twice, once, "stable on a second run");
  // The loss check sees a note dropped from any section, e.g. the one just below the table.
  assert.deepEqual(lostFromLive(edited, once.replace("Note C: written just below the table, before Evidence\n", "")), ["Note C: written just below the table, before Evidence"]);
  // And an evidence link that disappears.
  assert.deepEqual(lostFromLive(once, once.replace("- [2026-12-15-full](live-checks/2026-12-15-full.md)\n", "")), ["- [2026-12-15-full](live-checks/2026-12-15-full.md)"]);
  // The generator's own text (this and earlier versions) is never mistaken for a note.
  assert.match(liveRecordText(now, keptFromText(now), files, []), /## Notes kept as written\n\n_Kept by the generator[^\n]*\n\nNone\./);
});

test("app list and live check script: a hand-written line would be lost, so the generator stops", () => {
  const reg = read("docs/MIGRATIONS.md");
  const row = (l) => /^\| \d{3} \| \d{3}_/.test(l);
  assert.deepEqual(droppedHandLines(reg, reg, row), []);
  assert.deepEqual(droppedHandLines(`${reg}\nMy own note`, reg, row), ["My own note"]);
  assert.deepEqual(droppedHandLines(reg, reg.replace(/^\| 041 .*$/m, "| 041 | changed row |"), row), [], "file rows are rebuilt, not hand lines");
});

// Added 21 Dec 2026 (review D27, migration verification), Ravi Shanker Vidapalapati.
test("a comment after ';' on the same line no longer hides the next statement (145 now checks every column)", () => {
  const sql = "CREATE TABLE IF NOT EXISTS t1 (id INT);\nALTER TABLE t2 ADD COLUMN IF NOT EXISTS a INT NULL;   -- note one\nALTER TABLE t2 ADD COLUMN IF NOT EXISTS b TEXT NULL;  -- note two\n";
  assert.deepEqual(markers(sql).map((m) => `${m.type}:${m.name ?? m.table}`), ["table:t1", "column:a", "column:b"]);
});

test("a check row over several lines is rebuilt whole; a hand-written line around it is still kept", () => {
  const old = "-- header\nSELECT '145_x.sql' AS file, (SELECT 1\n      FROM k\n    WHERE k.nu = 0) AS found\nUNION ALL\nSELECT '146_y.sql' AS file\nORDER BY file;\nMy own note";
  const fresh = "-- header\nSELECT '145_x.sql' AS file, (SELECT 2\n      FROM k2\n    WHERE k2.nu = 0) AS found\nUNION ALL\nSELECT '146_y.sql' AS file\nORDER BY file;";
  const row = (l) => /^(SELECT '\d{3}_|UNION ALL$|ORDER BY file;$)/.test(l.trim());
  assert.deepEqual(droppedHandLines(withoutRowBlocks(old), fresh, row), ["My own note"]);
});
