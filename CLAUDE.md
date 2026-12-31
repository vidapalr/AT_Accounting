# AbhiCore (formerly AT Accounting) – standing instructions

The product is called **AbhiCore** (owner's decision, 30 Nov 2026). Use that name in screens, docs and messages. The product name lives in `src/lib/product.ts`; a company can still show its own name via Set-up > Brand and modules > "Name of this app". Repository, folder and web addresses keep their old names until the owner changes them.

Read `docs/ROADMAP.md` for goals, phases and the page audit. Read `AGENTS.md` before writing Next.js code.

## The owner and how to work with him

- The owner is a business owner, not a developer. He runs PowerShell on Windows (`npm.cmd`, not `npm`) and uses phpMyAdmin for database changes.
- **Every delivery ends with the same three-step block** (keep it short, exact, copy-paste):
  1. PowerShell: `cd E:\Projects\abhiram-accounting`, `git checkout feat/ledger-dry-run`, `git pull`
  2. Database changes: the named migration file(s) to paste in the phpMyAdmin SQL tab, or "none"
  3. `npm.cmd install` only if a package was added, then `npm.cmd run build`, `npm.cmd run dev`, open the page, and one line saying what to check. If red text appears he pastes it back.
- Ask him only what truly needs his decision; otherwise decide, go ahead, and say what was decided.
- **Say what is being built, in plain words (owner, 5 Dec 2026).** Before starting any piece of work, tell him in a few plain lines what will be built or fixed, why, and what he will see on screen. Every delivery starts with "What changed for you": the screens and buttons that are new or different, in plain words, before any detail.
- Hosting auto-deploys from git. Merging to `main` is going live, and migrations are NOT applied automatically: run them in phpMyAdmin first (see ROADMAP section 7). Keep work on `feat/ledger-dry-run` until he says to go live.

## Phase order (owner's instruction, 31 Dec 2026)

Finish the open issues of each phase before the next; AI and the mobile app come last: 1 financial integrity
(accounting, tax, BI), 2 branch handling, 3 My money (one income-tax package across all businesses, investment in
and profit or loss from each business), 4 inventory and WMS integrity, 5 ERP, CRM, HRMS/HCM and BI, 6 retail and POS,
7 forms for business verticals (construction, agriculture, software development, software consulting; the owner's
consulting app to be joined in), 8 test users and a demo video of all features, 9 marketing strategy and videos,
10 SEO strategy, 11 mobile app, 12 AI. Every piece follows the ISO-style standards below; public pages follow SEO
rules. The Master Tracker's "Phase order" section holds the open items under each phase.

## Engineering standards: think before coding (owner's instruction, 16 Dec 2026)

The full text is `docs/ENGINEERING_STANDARDS.md`: read it before every piece of work. In short:
- **Before code:** understand the whole business flow end to end, the existing code, every related module, table,
  report and background job; reuse what exists; list positive, negative, boundary and failure scenarios; think of
  existing production data and older records; **share missing requirements with the owner before building**.
- **Data:** missing is never zero; never ignore a database error or skip records silently; check relationships and
  company / branch / customer / supplier / employee ownership; no duplicates, but genuine identical transactions
  allowed; no half-saved data; check what was saved against what was asked; never rely on the screen alone.
- **Money:** right debit and credit accounts, amount, date, method, bank / drawer / funding source; partial and excess
  payments, cancellations, refunds, reversals, adjustments; effect on stock, cash, bank, dues, P&L, balance sheet,
  trial balance and ledger; year boundaries and closed periods; rounding and tax; reconcile independently. Money is
  never duplicated or lost.
- **Failures:** double clicks, two users at once, lost internet or database, half-done work, saved but screen not
  refreshed, app stopping midway, retries, a scheduled job running twice, an older operation finishing after a newer
  one: always recover without wrong or duplicate records.
- **Rules and security:** check blank / zero / negative / min / max, inactive / cancelled / deleted records, dates,
  time zones, month and year ends, settings or limits changing mid-way; no bypass through another screen; same rule
  everywhere; permissions on the server; company and branch separation; approval authority; full audit history.
- **Reports:** dashboards, reports, database and Excel agree; never silently cut by paging or limits; check
  calculations independently; opening + transactions = closing; history stays right after corrections; large volumes.
- **Code:** reuse, no duplicates, no hidden errors, comments that match the code, existing architecture.
- **Complete transaction lifecycle (owner, 16 Dec 2026):** For every financial operation, validate the complete transaction lifecycle. A one-time reference must establish whether the transaction was initiated, partially completed, successfully completed or failed. Never treat the existence of a reference alone as proof of success. Before retrying, cancelling, reversing or deleting anything, read the latest saved financial records and verify their identity, amounts, relationships and current status. Apply these rules consistently across direct submissions, approvals, assistant drafts, scheduled jobs and recovery actions. Test interruptions immediately before and after every database commit, including loss of commit confirmation.
- **Every way a transaction can go (owner, 16 Dec 2026, 19:03):** Before implementing any financial feature, identify every way the transaction can be created, approved, interrupted, retried, cancelled, reversed, replaced or closed. Verify the actual saved transaction before reporting success. A reference number alone is insufficient. Test conflicting actions happening simultaneously, including Save versus Cancel, Finish versus Close, and an older attempt versus a newer successful attempt. Verify that transaction records, accounting entries, supporting documents, history and screen messages always agree. Test through the actual application actions and real database routines. Every defect fixed must have a permanent regression test covering the original failure.
- **Recovery and balances (owner, 16 Dec 2026, 20:13; standards 15 and 16):** a timeout never proves the earlier process stopped; an older attempt must never complete after a newer one took ownership or the transaction was closed; never modify an existing payment before comparing it; missing mandatory financial details are mismatches; unknown database or storage results stay pending; every status change and its history saved together; closing never hides an unresolved exception. Validate balances before and after, including later-dated transactions; never take a missing direction, account, unreadable balance or failed query as a valid instruction; verify every who / how much / when / which account / company / division / branch field; test a commit that succeeds but loses its confirmation (never say "nothing saved" unless established); test related screens at the same moment (deposit vs closing, withdrawal vs deposit, payment vs cancel, backdated vs existing); every new automated test must actually run in GitHub (skipped required suites are not evidence); before building a tracker item, check what the app and earlier reviews already did.
- **Impact, physical cash, dates, investigations (owner, 17 Dec 2026, 18:36; standards 17):** work out the complete financial impact (cash, bank, inventory, customer, supplier, investor, books) before validating; validate the cash physically leaving or entering a drawer, including change returned another way (UPI); keep transaction, payment, scheduled, creation and closing dates/times apart; before marking anything failed, cancelled, closed or completed, read the real transaction again; a finished investigation does not mean a payment was made; test interruption before, during, right after the money commit, before the status update, before the history and before the screen reply; when a test fails intermittently, capture attempt id, reference, timestamps, database error, rows changed and status transitions; passing again later is not enough to close it.
- **Verification at every stage (owner, 17 Dec 2026, 20:10; standards 18):** "checked as paid" repeats the full payment validation (partial cancellations, original and active amounts, supplier, beneficiary, accounts); editing a refund corrects its notes, UPI change, drawer, bank and books together; a refund moved across closings is checked against the corrected drawer balance, not only the extra; date rules repeat at create, edit, approve, verify, resume and post (older drafts included); older CHECKED records stay separate from confirmed paid / not paid everywhere; no automatic Cash on refund forms; every defect gets a database test through the real routines shown failing before and passing after; test older records, partial cancellations, account and date changes across closings, simultaneous and interrupted actions; compare saved record, ledger, cash, bank, history and screen message; complete release identity and live database evidence; confirm security alerts separately. Never tell a person to re-enter money because it is missing from a limited list; source-code searches are not test evidence; no absolute claims in comments without full lifecycle tests.
- **Tests before "done":** positive, negative, boundary, database, integration, end to end, concurrent users, duplicate
  and retry, failure and recovery, regression, role access, financial reconciliation, older data, migration and
  rollback. Every fixed defect gets a permanent regression test.
- **Before delivery:** review every changed line and the related unchanged code; look for the same issue elsewhere and
  fix it within scope; migrations and rollback checked; documents and release records updated; say clearly what could
  not be tested; never claim "fully fixed" without evidence. No unrelated changes without asking.
- **Every delivery includes the completion report** (after "What changed for you", before the three-step block):
  1 what was requested, 2 what was implemented, 3 additional issues found, 4 related modules reviewed, 5 business
  rules validated, 6 edge cases, 7 testing done, 8 regression testing, 9 database changes, 10 remaining risks and
  limitations, 11 what to verify after deployment.

## Code comments: author and change of logic (owner's instruction, 14 Dec 2026)

From 14 Dec 2026 every change or enhancement carries a comment in the code, following the coding procedure:
- **New file:** a header comment at the top with `Author: Ravi Shanker Vidapalapati`, the date, the tracker item, and what the file does.
- **Changed function or block:** a comment right above it with `Author: Ravi Shanker Vidapalapati`, the date and tracker item, and the change of logic in plain words: what it did before, what it does now, and why (for example: "Before: a failed read was treated as none. Now: only a missing table counts as none; any other failure stops the run, because a skipped payment is silent").
- Keep the comments accurate: when the logic changes again, update the comment and add the new date rather than leaving the old description.
- Format (TypeScript / TSX / SQL use the same words):
  ```
  /**
   * Author: Ravi Shanker Vidapalapati
   * Change (14 Dec 2026, tracker 1.54): <what changed>.
   * Before: <old logic>. Now: <new logic>. Why: <reason>.
   */
  ```
  In SQL migrations use `--` lines with the same three parts.

## Master tracker (owner's instruction, 1 Nov 2026)

- The one list of everything pending, in priority order, is the Claude Docs document "Abhiram - Master Tracker (priority order)": https://claude.ai/artifact/UNZ3PjgrMKnoTE3NmXqpQ9 (doc id dda91bee-63df-4bf0-86bd-65105ba2befa).
- Keep it current after every delivery: change the status of the item, and when the owner adds or changes anything, place it in the right priority and add a line to its change log. Docs ROADMAP.md stays as the technical record.

## Design rules for everything built (owner's instructions, 23 Oct 2026)

1. **Clean look.** Plenty of white space, one calm colour scheme, no clutter, consistent headings and buttons, nothing decorative that does not help.
2. **Easy flow.** A person always knows where they are and what comes next: clear page titles, next-step links (sale saved -> view invoice -> take payment), plain names in the menu, no duplicate pages for one job.
3. **Easy for low-level employees.** Plain words (no accounting jargon on staff screens), big obvious buttons, few fields, sensible defaults, confirmation before anything that cannot be undone, helpful messages when something is wrong. Staff screens work on a phone.
4. **Codes are always automatic.** Never ask a person to type a code or number (division, branch, cash account, supplier, product, SKU, barcode, group, agreement, transaction, account number). Use `nextCode()` / `nextBarcode()` in `src/lib/codes.ts`. Only outside identifiers (supplier's own invoice number, bank account number, IFSC, GSTIN) are typed.
5. Staff only see what their role allows (see `src/lib/access.ts`); deny by default.

## Practical shop checks (owner's instruction, 4 Dec 2026)

Plan every feature for a real shop counter, not only the books. Before building, check: can staff read and say every code and number aloud (readable numbers and SKUs, see `src/lib/readable-codes.ts`); can every list be searched by column (ColumnFilters) and does it show the customer or supplier name; are prices round figures (company rounding step); can a shop start with stock and data it has no papers for; can staff do it from any place they work in (stock on hand, not only one screen); does the printed paper show only what the customer needs.

Edge cases (owner, 4 Dec 2026): for every feature also think through and handle, in code and tests, the awkward cases: a person who left or moved branch mid-period, zero or missing amounts (no cost, no salary, no target: show "—", never divide by zero), ties, records made before the feature existed (old bills, old SKUs, migration not yet run), double presses and two people at once, months already paid or closed, dates in the future, and an empty list. Say in the delivery which edge cases were decided and how.

## Product rules (owner's instruction, 17 Nov 2026)

The app will be sold to other companies, adapted to new kinds of business and turned into a mobile app. So:

1. **Nothing fixed in code.** No business id, division id, company name, phone, address, domain, logo path or account code in code. Company: `currentBusinessId()` / `user.legal_business_id`; division: `getActiveDivision(user)`; names, phones, logos: `getBrand()`; other choices: `businessSetting()`; ledger accounts: a role from `ACCOUNT`, mapped per company on Accounting > Account mapping; server settings: `src/lib/app-config.ts`.
2. **No copied code.** Shared styles `src/lib/ui/styles.ts`, formats `src/lib/format.ts`, screen kit `src/components/ui`, letterhead `src/components/Letterhead.tsx`. Move a repeated block to a shared module instead of pasting it.
3. **Every change follows `docs/templates/CHANGE_CHECKLIST.md`**; new screens start from `docs/templates/SCREEN_TEMPLATE.md`, new migrations from `docs/templates/MIGRATION_TEMPLATE.sql`.
4. **Menu:** every screen sits under one header in `src/lib/navigation.ts`, each header belongs to a module the company can switch off (Set-up > Brand and modules).
5. **Mobile-ready:** business rules live in `src/lib` (pure where possible), pages only show data; see `docs/MOBILE_APP.md`.

## Business rules already decided (do not re-ask)

- Money is exact (paise/bigint). Posted journals are immutable; fix by reversal.
- Profit levels: gross, operating, net, shown separately for branch, division and group. Set-up costs are an asset, not a loss.
- Investor shares: profit flows up (owner, 4 Dec 2026): branch investors are paid first, division investors share what is left of the division, group investors what is left of the group; 100% cap per place and profit basis (a branch investor may hold up to 100%); group-level investors at most 49% (owner keeps at least 51%, configurable); changes split the period at the effective date; each agreement calculated once.
- Customers buy both on credit and paid. Wholesale/GST is future: keep fields ready, do not switch it on yet.
- Reports to staff and investors go by WhatsApp tap-to-send (free). Automatic paid WhatsApp API is optional and not wanted for now.
- Future goals: ecommerce site, Instagram auto-posts with videos, one-click new-stock share to customers, employees updating stock through WhatsApp (as drafts to approve), many divisions and branches.

## Branches and going live (owner's instruction, 23 Oct 2026)

- All work is done on `feat/ledger-dry-run`. Hosting deploys from `main`, so merging to `main` is going live.
- Only go live when the owner says so. Before that, remind him to run every pending file in `migrations/` in phpMyAdmin (see ROADMAP section 7).
- When he asks to push to main, give him exactly this (PowerShell):
  1. `cd E:\Projects\abhiram-accounting`
  2. `git checkout feat/ledger-dry-run` then `git pull` (make sure nothing is left uncommitted)
  3. `git checkout main` then `git pull`
  4. `git merge --no-ff feat/ledger-dry-run -m "Release <date>"` (always one merge point, so one command undoes the whole release; changed 14 Dec 2026, review 3.3)
  5. `git push origin main` (the site rebuilds automatically)
  6. `git checkout feat/ledger-dry-run` (go back to the working branch)
  Then open the live site and check Dashboard, Reports and one invoice. To undo: follow `docs/GO_LIVE.md` "Undo" and the release record (data checks first; on main; check each merge has two parents; revert each merge of the release newest first with `git revert --no-commit -m 1 <merge>`; take `docs/releases`, `docs/LIVE_DATABASE.md` and `docs/live-checks` from the commit that was on top BEFORE the undo, not from the merge, so evidence written after it is kept (not `docs/MIGRATIONS.md`: it must match the restored code); nothing may be left in conflict; compare with the previous verified commit). (Updated 15 Dec 2026, tracker 1.60, review 09 D9-03.) A release merged by fast-forward is undone with `git revert --no-edit <previous verified>..<last release commit>`. (Updated 14 Dec 2026, tracker 1.59 part 4.)
- Database files: the app's list is `docs/MIGRATIONS.md` (exactly the files in the code; built by `node scripts/migration-register.mjs`, which needs the full Git history); what has been run on live is `docs/LIVE_DATABASE.md` (statuses and live columns, kept by hand, never shortened; the generator keeps notes and stops rather than lose a line); each live check's full results are saved as a dated file in `docs/live-checks/` without database or server names (15 Dec 2026, tracker 1.60); releases are archived in `docs/releases/`. Before going live run `scripts/verify-migrations.sql` on live; run only files confirmed Pending, never one just because its date is blank, and never mark 135 Verified unless the check says Present. (Split 14 Dec 2026, tracker 1.59 part 5.)
- Every release gets a record in `docs/releases/` (copy the latest): previous verified commit, release commit, final reviewed revision, database files, testing evidence, known limitations, rollback steps with a rehearsal, production check, owner approval.
- Always list the pending migrations at that moment together with these commands (from the register: files the release needs that are not Verified).
- One release record per merge to main, written for that merge (its merge commit, the previous verified commit).
