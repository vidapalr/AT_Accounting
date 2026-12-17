// Author: Ravi Shanker Vidapalapati
// Created (17 Dec 2026, review D17 "security alerts"): the Word preview cleaning after updating sanitize-html.
import test from "node:test";
import assert from "node:assert/strict";
import { cleanWordHtml } from "../src/lib/safe-html.ts";

test("scripts, event handlers, styles, links and frames are removed; text stays", () => {
  const out = cleanWordHtml(`<p onclick="x()">Hi <script>alert(1)</script><a href="javascript:alert(1)">link</a></p>
    <img src="javascript:alert(1)" onerror="alert(1)"><iframe src="https://x"></iframe><svg><style>*{}</style></svg>
    <span style="color:red">red</span><xmp><img src=x onerror=alert(1)></xmp><!-- c --><table><tr><td colspan="2" onmouseover="y">c</td></tr></table>`);
  assert.doesNotMatch(out, /script|onclick|onerror|onmouseover|javascript:|iframe|<a |style=|<svg|<!--/i);
  assert.match(out, /Hi/); assert.match(out, /<td colspan="2">c<\/td>/); assert.match(out, /red/);
});

test("only data images keep their source", () => {
  assert.match(cleanWordHtml('<img src="data:image/png;base64,AAAA" alt="a">'), /src="data:image\/png;base64,AAAA"/);
  assert.doesNotMatch(cleanWordHtml('<img src="https://tracker.example/p.png">'), /src=/);
  assert.doesNotMatch(cleanWordHtml('<img srcset="a.png 1x, b.png 2x" src="data:image/png;base64,AA">'), /srcset/);
});

test("a long run of nested text finishes quickly", () => {
  const deep = "<div>".repeat(5000) + "x" + "</div>".repeat(5000);
  const t = Date.now();
  cleanWordHtml(deep + "<!--" + "-".repeat(100000));
  assert.ok(Date.now() - t < 3000);
});
