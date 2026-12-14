// Author: Ravi Shanker Vidapalapati
// Created (14 Dec 2026, tracker 1.56): only numbered database files live in migrations/.
// Why: the GitHub check and the owner run every NNN_name.sql in order; an unnumbered old script there failed the
// check (14 Dec) and could be pasted into phpMyAdmin by mistake. Old one-off scripts belong in scripts/.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";

test("every .sql file in migrations/ is numbered NNN_name.sql, with no number used twice", () => {
  const files = readdirSync(new URL("../migrations/", import.meta.url)).filter((f) => f.endsWith(".sql"));
  const bad = files.filter((f) => !/^\d{3}_[a-z0-9_]+\.sql$/.test(f));
  assert.deepEqual(bad, [], `move these to scripts/ or give them the next number: ${bad.join(", ")}`);
  const nums = files.map((f) => f.slice(0, 3));
  const twice = nums.filter((n, i) => nums.indexOf(n) !== i);
  assert.deepEqual(twice, [], `numbers used twice: ${twice.join(", ")}`);
});
