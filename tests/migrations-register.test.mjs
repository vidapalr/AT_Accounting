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
import { readFileSync } from "node:fs";
import { buildRows, changeKinds, defaultStatus, isShallow, markerText, STATUSES, undoNote } from "../scripts/migration-register.mjs";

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
  assert.match(v, /'118_[^']+' AS file, 0 AS expected, 0 AS found, 'structure change: check by hand'/);
});

test("go-live uses the app list and the live record", () => {
  const go = read("docs/GO_LIVE.md");
  assert.match(go, /verify-migrations\.sql/);
  assert.match(go, /LIVE_DATABASE\.md/);
  assert.doesNotMatch(go, /Only files after 090 are pending/);
  assert.doesNotMatch(go, /git checkout <newest merge> -- docs\/releases docs\/MIGRATIONS\.md/, "after an undo keep the live record, not the newer app list");
  assert.match(read("docs/ROADMAP.md"), /docs\/MIGRATIONS\.md/);
});
