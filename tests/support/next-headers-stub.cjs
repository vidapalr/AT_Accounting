// Author: Ravi Shanker Vidapalapati
// Created (21 Dec 2026): a stand-in for "next/headers" in tests: one cookie jar for the process and fixed headers.
const jar = new Map();
async function cookies() {
  return {
    get: (name) => (jar.has(name) ? { name, value: jar.get(name) } : undefined),
    set: (name, value) => { jar.set(name, typeof value === "object" && value ? value.value : value); },
    delete: (name) => { jar.delete(name); },
  };
}
async function headers() {
  return new Map([["host", "localhost"], ["user-agent", "restore-test"]]);
}
module.exports = { cookies, headers };
