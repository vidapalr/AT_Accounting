# Go-live checklist (branch feat/ledger-dry-run -> main)

Do the steps in this order. Hosting rebuilds automatically after `git push origin main`.

<!-- Author: Ravi Shanker Vidapalapati. Change (14 Dec 2026, tracker 1.59 part 3, review 3.1): the database list moved
to docs/MIGRATIONS.md. Before: this page carried its own list, last updated 18 Nov 2026 (up to 094) while the
repository had reached 135. Now: one register, kept with every new file (a test checks it). -->

## 1. Database (phpMyAdmin, on the LIVE database)

<!-- Author: Ravi Shanker Vidapalapati. Change (14 Dec 2026, tracker 1.59 part 4, review 3.2): before, this said to run
every file with a blank "date run". A blank date only means nobody wrote it down: several of 091 to 135 change
existing data (097, 105, 108, 120, 124 …), so running them again on live data is not the same as a test run. Now: check
first, then run only files confirmed missing. -->

The app's list of database files is **[docs/MIGRATIONS.md](MIGRATIONS.md)**; what has been run on live is
**[docs/LIVE_DATABASE.md](LIVE_DATABASE.md)** (kept separately since 14 Dec 2026, part 5). Each file has a live status:
Included in base, Verified, Pending, **Unknown**, Failed or Superseded. A blank date or "Unknown" is **not** a reason to
run a file.

1. Paste **scripts/verify-migrations.sql** in phpMyAdmin (SQL tab) on the LIVE database. It only reads. It lists each
   file from 041 as Present, Partly present, Missing, or Data only.
   Tick **Show all** above the results first (phpMyAdmin shows 25 rows at a time), then copy every row.
2. Save the whole result as a new dated file in `docs/live-checks/` (copy the latest one; leave out the database name,
   server and web addresses). In LIVE_DATABASE.md: Present (with no "check by hand") → **Verified** (result "Present
   (live check <date>)", check after = the link to that file).
   Missing → **Pending**. "Partly present or different" or "check by hand" → stop and read the file with the developer;
   do not run it until decided.
3. Run only **Pending** files, in number order. For a Pending file whose undo note says "Read the file" (it changes
   existing data or structure), take a database backup first. Fill the four live columns.
4. Run the check again: everything needed must be Present. For **135** the check must find both the table
   acct_operation_keys and a UNIQUE key on exactly (legal_business_id, op_key): it says Present only then. 136 must
   show post_attempt as INT UNSIGNED NOT NULL DEFAULT 0. Do not mark 135 Verified on anything less.
5. The release record (`docs/releases/`) names the files the release needs; they must be Verified before merging.

## 2. Server settings on Hostinger (Node.js app, environment variables)
Required:
- MEDIA_DIR = a folder OUTSIDE the app folder (photos and videos are saved here; the app folder is replaced on every deploy)
- PRIVATE_DIR = a folder OUTSIDE the app folder (agreements, bank evidence, vouchers and letters are saved here). Without it they sit inside the app folder and a redeploy can remove them. Before setting it, download the files backup (Backup page) and copy the old private_uploads folder contents into the new folder.
- SHOP_PUBLIC_URL = https://accounting.abhiraminc.com
Optional, add when ready:
- WHATSAPP_VERIFY_TOKEN, WHATSAPP_APP_SECRET (staff stock messages by WhatsApp)
- INSTAGRAM_USER_ID = 1429287470264568, INSTAGRAM_ACCESS_TOKEN (automatic Instagram posting)

## 3. Merge (PowerShell)
cd E:\Projects\abhiram-accounting
git checkout feat/ledger-dry-run
git pull
git checkout main
git pull
git merge --no-ff feat/ledger-dry-run -m "Release <date>"
git push origin main
git checkout feat/ledger-dry-run

## 4. Check on the live site
Dashboard, Reports, one invoice, /shop opens (even in a private window), a product's Post to Instagram page.

## Undo (only if the live site is wrong after the merge)
<!-- Author: Ravi Shanker Vidapalapati. Change (14 Dec 2026, tracker 1.59 part 4, review 3.3): the undo happens on
main (the steps above end on the working branch, so switch back first), checks the merge's parents, does the data
checks BEFORE the code, keeps the release records, and handles a release that came in more than one merge. Before:
"git revert -m 1 HEAD" from wherever you were, which undid only the last merge (14 Dec: part 3 only, not part 2). -->
1. Data first: section "Data checks for a rollback" in the release record (stop assistant work, finish half-posted
   approvals, run scripts/release-rollback-checks.sql, close the drafts it lists; step 9 lists approvals held as
   "Needs checking": export it and put each one on the tracker's "Unresolved items" list, because an older version does
   not show them clearly; run step 9 again after the undo).
2. PowerShell:
```
git checkout main
git pull
git log -3 --format="%h %p  %s"
```
   The release record names its merge commit(s) and the previous verified commit. Each merge to undo must show two
   parents. If what you see does not match the record, stop and ask.
3. Write down the commit at the top of `git log` now (call it BEFORE: it holds the newest records, including anything
   written after the merge). Undo each merge of the release, newest first, without committing, then take the records
   from BEFORE:
```
git revert --no-commit -m 1 <newest merge>
git revert --no-commit -m 1 <older merge, if the release had two>
git checkout BEFORE -- docs/releases docs/LIVE_DATABASE.md docs/live-checks
git diff --name-only --diff-filter=U
```
   The last command must print nothing. A clash in docs/LIVE_DATABASE.md is normal (records were added after the
   merge) and the checkout above settles it with the newest copy. Any other file listed: `git revert --abort` and stop.
```
git commit -m "Undo release <date>, keep the latest records"
git push origin main
git checkout feat/ledger-dry-run
```
<!-- Author: Ravi Shanker Vidapalapati. Change (15 Dec 2026, tracker 1.60, review 09 D9-03): records are taken from the
commit before the undo, not from the merge. Before: "git checkout <newest merge> -- ..." threw away evidence written
after the merge (2fae375's live results) and the revert stopped on the clash in LIVE_DATABASE.md. Not
docs/MIGRATIONS.md: it must match the restored code. -->
4. Check: `git diff --stat <previous verified commit> main -- . ":!docs"` shows nothing (the code is back exactly),
   and the restored version's own checks pass (the GitHub check runs them on the push to main; wait for it to be green).
   Then step 6 of the data checks (compare counts and totals).
(Database files stay: they only add tables and columns, which the older version ignores.)

## After go-live
- Add the shop WhatsApp number on the Catalogue page; switch products on for the shop.
- Meta Commerce Manager: add the feed https://accounting.abhiraminc.com/shop/feed.csv (steps on the Catalogue page).
- Meta webhook for staff messages: https://accounting.abhiraminc.com/api/whatsapp/webhook
