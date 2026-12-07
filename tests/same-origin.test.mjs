import test from "node:test";
import assert from "node:assert/strict";
import { fromThisSite } from "../src/lib/same-origin.ts";

const req = (origin, host, inside) => ({ headers: new Headers({ ...(origin ? { origin } : {}), host }), nextUrl: { origin: inside } });

// The live hosting passes requests on from an inside address (found 7 Dec 2026: document uploads were refused).
test("an upload from the live site is accepted even though the server sees an inside address", () => {
  const old = process.env.NODE_ENV; process.env.NODE_ENV = "production";
  try {
    assert.equal(fromThisSite(req("https://accounting.example.com", "accounting.example.com", "http://localhost:3000")), true);
    assert.equal(fromThisSite(req("https://evil.example.net", "accounting.example.com", "http://localhost:3000")), false);
    assert.equal(fromThisSite(req(null, "accounting.example.com", "http://localhost:3000")), false);
  } finally { process.env.NODE_ENV = old; }
});
