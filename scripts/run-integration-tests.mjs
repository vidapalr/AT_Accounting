/**
 * Author: Ravi Shanker Vidapalapati
 * Created (16 Dec 2026, tracker 1.70, review D16e "include the new database suite in GitHub execution"): runs EVERY
 * database test file (tests/*.integration.test.mjs, found automatically) against the fresh test database, and fails
 * the check when:
 *  - a required suite listed below is missing from the repository;
 *  - a suite fails, cannot start, runs no tests, or skips ALL of its tests (for example because no test database was
 *    given, which would otherwise look green);
 * and prints, per suite and in total, how many tests ran, passed, failed and were skipped.
 * Before: each suite was named by hand in .github/workflows/checks.yml, so a new suite (money-form-references, added
 * on 16 Dec 2026) did not run in GitHub at all, and a suite that skipped everything still passed.
 * Usage: node scripts/run-integration-tests.mjs   (needs DB_* of a database whose name ends in _test)
 */
import { readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";

/** Suites that must exist. New files are run even before they are added here; add them so they cannot vanish. */
// Review D18 (17 Dec 2026): added refunds, new-expense recovery, payroll and dues, supplier verify date, GST payment.
// Review D25 (20 Dec 2026): added company-only backups, one draft per message and the inbox, and the reviewer's probes.
// Review D25 retest (21 Dec 2026): added WhatsApp retries. Review D26 (21 Dec 2026): a real backup restore, D26 probes.
// Tracker 1.77 (21 Dec 2026): the clean start of My money and the Plans and ideas notebook. Review D27: its probes.
const REQUIRED = [
  "money-flow", "agreement-versions", "month-close", "operation-keys", "books-integrity", "integrity-fix",
  "tax-challan-save", "auto-post-fair", "pay-person-transfer", "money-form-references", "cash-drawer",
  "refunds", "expense-recovery", "payroll-pay", "supplier-verify-date", "gst-payment", "advance-cancel", "funding-receipt", "held-by-place", "bill-payment",
  "backup-company", "ai-draft-once", "review-d25-probes", "whatsapp-retry",
  "backup-restore", "review-d26-probes", "my-money-start", "review-d27-probes", "purchase-list", "contacts-broadcast", "broadcast-send", "bot-replies", "order-to-shop", "my-money-tax", "form16-reading", "scheduled-payments", "review-d33", "ai-provider", "review-d34", "forecasts", "festivals", "budgets-ageing", "approval-design", "bot-ai", "auto-setoff", "approval-race", "auth-fr01", "my-money-reset", "health-cash-trace", "my-money-year", "my-money-loan-more", "chits", "chit-holder", "chit-cancel",
];
/** Suites that run without tsx (plain type stripping). */
const PLAIN = new Set(["money-flow"]);

if (!/_test$/.test(process.env.DB_DATABASE ?? "")) {
  console.error("DB_DATABASE must name a test database (ending in _test); otherwise every suite would be skipped.");
  process.exit(1);
}
const found = readdirSync("tests").filter((f) => f.endsWith(".integration.test.mjs")).map((f) => f.replace(".integration.test.mjs", "")).sort();
const missing = REQUIRED.filter((r) => !found.includes(r));
const rows = [];
let bad = missing.length > 0;
for (const name of found) {
  const args = PLAIN.has(name) ? ["--experimental-strip-types", "--test", "--test-reporter=tap", `tests/${name}.integration.test.mjs`]
    : ["--import", "tsx", "--test", "--test-reporter=tap", `tests/${name}.integration.test.mjs`];
  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (23 Dec 2026, release 2026-12-24-a): each suite is named as it starts and stopped after 10 minutes.
   * Before: no limit and no output until the end, so one suite that never finished held the GitHub check for an hour
   * with nothing in the log. Now: a suite that does not finish fails with its name and its output so far.
   */
  console.log(`Running ${name} ...`);
  const r = spawnSync(process.execPath, args, { encoding: "utf8", env: { ...process.env, NODE_PATH: "tests/stubs" }, maxBuffer: 64 * 1024 * 1024, timeout: 10 * 60 * 1000, killSignal: "SIGKILL" });
  const timedOut = r.error?.code === "ETIMEDOUT" || (r.status === null && r.signal === "SIGKILL");
  const out = `${r.stdout ?? ""}\n${r.stderr ?? ""}`;
  const n = (k) => Number(out.match(new RegExp(`^# ${k} (\\d+)$`, "m"))?.[1] ?? NaN);
  const row = { suite: name, tests: n("tests"), pass: n("pass"), fail: n("fail"), skipped: n("skipped"), required: REQUIRED.includes(name) };
  const problem = timedOut ? "did not finish in 10 minutes" : r.status !== 0 ? "failed" : !(row.tests > 0) ? "ran no tests" : row.fail > 0 ? "failed" : row.skipped >= row.tests ? "skipped entirely" : "";
  rows.push({ ...row, result: problem || "ok" });
  if (problem) {
    bad = true;
    // 25 Dec 2026 (Ravi Shanker Vidapalapati): the failure's own lines (message, expected, actual, database code) are
    // printed too, so an intermittent failure leaves its evidence in the log (before: only "error:" was shown).
    console.log(out.split("\n").filter((l) => /^not ok|^\s+(error|expected|actual|code|errno|sqlMessage|failureType):|^\s{4,}\S|^#|^ok /.test(l) && !/^\s+at /.test(l)).slice(0, 160).join("\n"));
  }
}
console.log("\nDatabase test suites (executed, passed, failed, skipped):");
console.table(rows);
const sum = (k) => rows.reduce((t, r) => t + (Number.isFinite(r[k]) ? r[k] : 0), 0);
console.log(`Total: ${rows.length} suites; ${sum("tests")} tests executed, ${sum("pass")} passed, ${sum("fail")} failed, ${sum("skipped")} skipped.`);
if (missing.length) console.error(`Required suites missing: ${missing.join(", ")}`);
if (bad) process.exit(1);
