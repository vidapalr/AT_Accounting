// Author: Ravi Shanker Vidapalapati
// Created (14 Dec 2026, tracker 1.59 part 3, review 3.1): every numbered database file has exactly one row in the
// register docs/MIGRATIONS.md, and go-live points to the register instead of keeping its own list.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("every migration file is in the register once, and nothing else is", () => {
  const files = readdirSync(new URL("../migrations/", import.meta.url)).filter((f) => /^\d{3}_.*\.sql$/.test(f)).sort();
  const reg = read("docs/MIGRATIONS.md");
  const listed = [...reg.matchAll(/^\| (\d{3}) \| (\d{3}_[^ |]+\.sql) \|/gm)].map((m) => m[2]);
  assert.deepEqual([...listed].sort(), files, "add a row for each new file (and remove rows for files that do not exist)");
  assert.equal(new Set(listed).size, listed.length, "a file is listed twice");
  assert.match(reg, /135_operation_keys\.sql \| Duplicate protection/, "135 is named as required");
});

test("go-live and the roadmap point to the register, not to an old list", () => {
  const go = read("docs/GO_LIVE.md");
  assert.match(go, /docs\/MIGRATIONS\.md|\(MIGRATIONS\.md\)/);
  assert.doesNotMatch(go, /Only files after 090 are pending/);
  assert.match(read("docs/ROADMAP.md"), /docs\/MIGRATIONS\.md/);
});
