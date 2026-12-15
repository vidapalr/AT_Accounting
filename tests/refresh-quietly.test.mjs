// Author: Ravi Shanker Vidapalapati
// Created (15 Dec 2026, tracker 1.60, review D11-01): a screen refresh failing after a committed save never turns
// into an error for the person; every path is still tried.
import test from "node:test";
import assert from "node:assert/strict";
import { refreshQuietly } from "../src/lib/refresh-quietly.ts";

test("a failing refresh is reported back, not thrown, and the other screens are still refreshed", () => {
  const done = [];
  const failed = refreshQuietly((p) => { if (p === "/b") throw new Error("store missing"); done.push(p); }, ["/a", "/b", "/c"]);
  assert.deepEqual(failed, ["/b"]);
  assert.deepEqual(done, ["/a", "/c"]);
  assert.deepEqual(refreshQuietly(() => {}, []), []);
});
