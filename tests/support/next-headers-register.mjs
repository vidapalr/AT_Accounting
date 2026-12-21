// Author: Ravi Shanker Vidapalapati
// Created (21 Dec 2026, review D27, backup test coverage): lets a test run the app's real sign-in code (auth.ts,
// two-step.ts) outside a web request, by standing in for "next/headers" only (cookies and request headers). The app's
// .ts files are loaded with require (CommonJS) by tsx, so the stand-in is put in front of require; ES imports are
// redirected too.
import { register, createRequire } from "node:module";
register("./next-headers-hook.mjs", import.meta.url);
const require = createRequire(import.meta.url);
const Module = require("node:module");
const stub = require.resolve("./next-headers-stub.cjs");
const original = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  if (request === "next/headers" || request === "next/headers.js") return stub;
  return original.call(this, request, ...rest);
};
