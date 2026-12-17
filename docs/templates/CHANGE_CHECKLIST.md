# Change checklist (use for every update)

Copy this list into the pull request or delivery note and tick each line. A change is not done until every line is ticked or marked "not needed" with a reason.

## 0. Think first (owner, 16 Dec 2026; full text docs/ENGINEERING_STANDARDS.md)
- [ ] Whole business flow understood end to end; existing code, related modules, tables, reports and background jobs listed.
- [ ] Similar functionality searched for and reused.
- [ ] Positive, negative, boundary and failure scenarios written down before coding (double click, two users, lost connection, half-done, retry, job twice, older finishing after newer, saved but not refreshed).
- [ ] Existing production data and older records considered; missing requirements shared with the owner before building.
- [ ] Money: accounts, amount, date, method, account / drawer / funding source, partial / excess, cancel / refund / reversal, closed periods, rounding; effect on stock, cash, bank, dues, P&L, balance sheet, trial balance.
- [ ] The same issue looked for elsewhere in the application.
- [ ] Transaction lifecycle (owner, 16 Dec 2026): the reference shows started / partly done / done / failed, never "done" by itself; every retry, cancel, reversal or delete re-reads the saved records and checks identity, amounts, links and status; same rule for screens, approvals, assistant drafts, timed jobs and recovery; tested with a stop just before and just after each commit and a lost commit confirmation.
- [ ] Every way the transaction can be created, approved, interrupted, retried, cancelled, reversed, replaced or closed is listed; the saved transaction is read back and compared before "saved" is shown; conflicting actions (Save vs Cancel, Finish vs Close, older vs newer attempt) tested at the same moment; records, entries, documents, history and screen messages agree; tested through the real actions and database routines; every fixed defect has a regression test.
- [ ] Recovery (owner, 16 Dec 2026, 20:13): a timeout never proves the earlier process stopped; an older attempt cannot finish after a newer one or a close; nothing existing is changed before it is compared; missing required details are mismatches; unknown database or storage results stay pending; status and history saved together; closing never hides an unresolved exception; conflicts tested before, during and after the timeout; every reported defect has a regression test.
- [ ] Balances (owner, 16 Dec 2026, 20:13): balance checked before and after, including later-dated transactions; no missing direction, account, unreadable balance or failed query taken as valid; every who / how much / when / which account / company / division / branch field verified; commit-succeeds-reply-lost tested (never "nothing saved" unless established); related screens tested at the same moment (deposit vs closing, withdrawal vs deposit, payment vs cancel, backdated vs existing); every new test file runs in GitHub (no skipped required suites); existing work and review history checked before building.
- [ ] Impact and cash (owner, 17 Dec 2026, 18:36): complete impact on cash, bank, stock, customer, supplier, investor and the books worked out first; the cash physically leaving or entering a drawer checked (change by UPI included); transaction, payment, scheduled, creation and closing dates and times kept apart; the real transaction read again before anything is marked failed, cancelled, closed or completed; "investigated" never taken as "paid"; interruptions tested before, during, right after the money commit, before the status, before the history and before the screen reply; an intermittent failure recorded with attempt id, reference, times, database error, rows changed and status changes (passing again later does not close it).
- [ ] Every stage (owner, 17 Dec 2026, 20:10): full validation repeated when anything is checked, verified, approved, resumed or posted (dates included, older records included); edits correct every linked record (notes, UPI change, drawer, bank, books) together or are refused; drawer balance after the change (removing the old, applying the new), across closings; old statuses kept distinct from new ones; database tests through real routines that fail on the previous version; no "enter it again" based on a limited list; no source-search tests as evidence; no absolute claims in comments.
- [ ] Delivery has the 11-point completion report.

## 1. Plan
- [ ] The item is on the Master Tracker with its priority; the tracker line says what "done" means.
- [ ] Decided which module it belongs to (see `src/lib/navigation.ts` modules) and which roles may use it (`src/lib/access.ts`).

## 2. Code rules (no exceptions)
- [ ] **No fixed company values.** No business id, division id, branch id, company name, phone, address, domain, logo path or account code written in code. Use:
  - company: `currentBusinessId()` (`src/lib/tenant.ts`) or `user.legal_business_id`
  - division: `getActiveDivisionId(user)` / `getActiveDivision(user)`
  - names, phones, logos: `getBrand()` (`src/lib/brand.ts`)
  - other per-company choices: `businessSetting()` (`src/lib/business-settings.ts`)
  - ledger accounts: a role from `ACCOUNT` (`src/lib/ledger/posting-rules.ts`); the company's own code comes from Account mapping
  - installation settings (hosts, secrets): `src/lib/app-config.ts` and environment variables
- [ ] **No copied code.** Styles from `src/lib/ui/styles.ts`, money and dates from `src/lib/format.ts`, screen parts from `src/components/ui`. If you are about to paste a block from another file, move it to a shared module instead.
- [ ] Every page and server action starts with `requireAccess()` / `requireGroupOwner()`; every query filters by `legal_business_id`.
- [ ] Money in paise (`bigint`); posted journals never edited (reverse instead).
- [ ] **Author and change comments (owner, 14 Dec 2026).** New files start with a header comment `Author: Ravi Shanker Vidapalapati`, date, tracker item and purpose. Every changed function or block has a comment above it with the author, date, tracker item and the change of logic: Before / Now / Why. See CLAUDE.md "Code comments".
- [ ] **Records (ISO 9001 7.5.3).** Every change to an existing record, every removal and every setting writes to the change log with `audit()` (`src/lib/audit.ts`), with the old and new value, inside the same transaction. New records keep `created_by`. Records are never hard-deleted: mark them REMOVED / CANCELLED / VOID and keep files. Settings go through `saveBusinessSettings()` (logs itself).
- [ ] Documents people sign or print (letters, terms, agreements) keep their earlier versions (change log or a version table).
- [ ] Business logic in `src/lib` (pure functions where possible), not inside pages, so the future mobile app can reuse it.
- [ ] Plain words on screen, big buttons, works on a phone (owner's design rules in `CLAUDE.md`).

## 3. Database
- [ ] New migration file `migrations/NNN_short_name.sql` from `docs/templates/MIGRATION_TEMPLATE.sql`: idempotent, `legal_business_id` on every new table, no data for one company except clearly labelled seed rows.
- [ ] Code still works before the migration is run (missing table = feature hidden, not a crash) where possible.

## 4. Tests and checks
- [ ] Unit test for every new pure function (`tests/*.test.mjs`).
- [ ] `npm.cmd test`, `npm.cmd run lint` (no warnings), `npm.cmd run build` all pass; `npm audit` shows no known weaknesses.
- [ ] Opened the screen on a phone-sized window and a desktop.

## 5. Delivery
- [ ] Docs updated: `docs/ROADMAP.md` (technical record), `docs/current/*` regenerated with `node scripts/generate-project-docs.mjs`, env names in `docs/current/ENVIRONMENT.md`.
- [ ] Master Tracker: status changed, change-log line added.
- [ ] Delivery note ends with the three-step block from `CLAUDE.md` (pull, migrations, build and what to check).
