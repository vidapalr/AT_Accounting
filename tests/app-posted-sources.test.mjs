import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { APP_POSTED_SOURCES } from "../src/lib/ledger/reversible-sources.ts";

// Every kind of entry the app posts must be on this list, or the Reports page keeps showing it as
// "not yet in the ledger" after it was posted (found 6 Dec 2026 with opening stock).
test("every journal source the app makes is known to the ledger status", () => {
  const rules = fs.readFileSync(new URL("../src/lib/ledger/posting-rules.ts", import.meta.url), "utf8");
  const block = rules.match(/export type SourceType =([\s\S]*?);/)[1];
  const kinds = [...block.matchAll(/"([A-Z_]+)"/g)].map((m) => m[1]);
  const notApp = new Set(["OPENING_BALANCE", "AUDITOR_ADJUSTMENT"]);
  for (const k of kinds) if (!notApp.has(k)) assert.ok(APP_POSTED_SOURCES.includes(k), k);
});
