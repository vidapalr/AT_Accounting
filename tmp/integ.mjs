const { getBooksIntegrity } = await import("../src/lib/ledger/integrity.ts");
const mysql = (await import("mysql2/promise")).default;
const pool = mysql.createPool({ host: "127.0.0.1", user: "acct", password: "acctpw", database: process.argv[2] ?? "acct_test", supportBigNumbers: true, bigNumberStrings: true });
const r = await getBooksIntegrity(pool, 1, "2026-12-16");
for (const c of r.checks) console.log(c.ok ? "OK " : "XX ", c.key, c.findings.length, c.findings.slice(0, 2).map((f) => f.text.slice(0, 110)).join(" | "));
await pool.end();
