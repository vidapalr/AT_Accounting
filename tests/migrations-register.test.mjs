// Author: Ravi Shanker Vidapalapati
// Created (14 Dec 2026, tracker 1.59 part 3, review 3.1); extended (part 4, review of 14 Dec 20:10): the register
// docs/MIGRATIONS.md must match the files and the full Git history, row by row. Checked: one row per file and number,
// the number matches the file, the commit and date that brought each file (from the history; skipped only in a
// shallow copy, the GitHub check fetches the whole history), the description is the file's whole opening comment
// (never cut with "…"), what the file does and the undo note match its SQL, the live status is one of the six, and
// go-live points here. The live check script lists every file from 041.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildRows, changeKinds, defaultStatus, isShallow, markerText, STATUSES, undoNote } from "../scripts/migration-register.mjs";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const reg = read("docs/MIGRATIONS.md");
const header = reg.split("\n").find((l) => l.startsWith("| No. |")).split("|").map((c) => c.trim());
const col = (name) => header.indexOf(name);
const rowsInReg = new Map(reg.split("\n").filter((l) => /^\| \d{3} \| \d{3}_/.test(l)).map((l) => {
  const cells = l.split("|").map((c) => c.trim());
  return [cells[col("File")], cells];
}));
const files = buildRows();

test("one row per file, numbers match, nothing extra", () => {
  assert.deepEqual([...rowsInReg.keys()].sort(), files.map((f) => f.file));
  for (const f of files) assert.equal(rowsInReg.get(f.file)[col("No.")], f.file.slice(0, 3));
});

test("commit and date that brought each file match the Git history", { skip: isShallow() ? "shallow copy: no full history" : false }, () => {
  const wrong = files.filter((f) => rowsInReg.get(f.file)[col("Brought by (commit, date)")] !== `${f.commit} ${f.date}`.trim());
  assert.deepEqual(wrong.map((f) => `${f.file}: register "${rowsInReg.get(f.file)[col("Brought by (commit, date)")]}", history "${f.commit} ${f.date}"`), []);
});

test("descriptions are whole, and what each file does matches its SQL", () => {
  for (const f of files) {
    const cells = rowsInReg.get(f.file);
    assert.ok(cells[col("What it is for")].length > 10, `${f.file}: no description`);
    assert.doesNotMatch(cells[col("What it is for")], /…$/, `${f.file}: description cut`);
    assert.equal(cells[col("What it does to the database")], changeKinds(f.sql).join("; "), f.file);
    assert.equal(cells[col("Undo on rollback")], undoNote(changeKinds(f.sql)), f.file);
    assert.equal(cells[col("Creates (live check looks for)")], markerText(f.markers), f.file);
    assert.ok(STATUSES.includes(cells[col("Live status")]), `${f.file}: status "${cells[col("Live status")]}"`);
    if (Number(f.file.slice(0, 3)) <= 40) assert.equal(cells[col("Live status")], "Included in base", f.file);
  }
});

test("known cases: 118 drops a constraint and is superseded; 135 needs its unique key; settings inserts are not 'additive'", () => {
  const f118 = files.find((f) => f.file.startsWith("118_"));
  assert.match(changeKinds(f118.sql).join(), /changes or drops structure/);
  assert.equal(defaultStatus(118, f118.sql), "Superseded");
  assert.match(markerText(files.find((f) => f.file.startsWith("135_")).markers), /key acct_operation_keys\.uq_operation_key/);
  for (const f of files.filter((x) => /\bINSERT\s+(IGNORE\s+)?INTO\b/i.test(x.sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n")))) {
    assert.equal(undoNote(changeKinds(f.sql)), "Read the file before any rollback", f.file);
  }
});

test("the live check covers every file from 041 and only reads", () => {
  const v = read("scripts/verify-migrations.sql");
  for (const f of files.filter((x) => Number(x.file.slice(0, 3)) > 40)) assert.ok(v.includes(`'${f.file}' AS file`), f.file);
  const code = v.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
  assert.doesNotMatch(code, /\b(UPDATE|DELETE|INSERT|ALTER|DROP|CREATE)\b/);
});

test("go-live and the roadmap use the register and its statuses", () => {
  const go = read("docs/GO_LIVE.md");
  assert.match(go, /verify-migrations\.sql/);
  assert.match(go, /Unknown/);
  assert.doesNotMatch(go, /Only files after 090 are pending/);
  assert.doesNotMatch(go, /find every file with no "Live: date run" yet/);
  assert.match(read("docs/ROADMAP.md"), /docs\/MIGRATIONS\.md/);
});
