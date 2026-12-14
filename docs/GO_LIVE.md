# Go-live checklist (branch feat/ledger-dry-run -> main)

Do the steps in this order. Hosting rebuilds automatically after `git push origin main`.

<!-- Author: Ravi Shanker Vidapalapati. Change (14 Dec 2026, tracker 1.59 part 3, review 3.1): the database list moved
to docs/MIGRATIONS.md. Before: this page carried its own list, last updated 18 Nov 2026 (up to 094) while the
repository had reached 135. Now: one register, kept with every new file (a test checks it). -->

## 1. Database (phpMyAdmin, on the LIVE database)

The one list of database files, with what each is for and a column for when it was run on the live site, is
**[docs/MIGRATIONS.md](MIGRATIONS.md)**. Before merging:

1. Open the release record for this release in `docs/releases/`: its "Database prerequisite" names the files it needs.
2. In the register, find every file with no "Live: date run" yet, up to the newest number. Paste each in the SQL tab,
   in number order (all are safe to run twice).
3. Fill the four "Live" columns for each one you ran.
4. Accounting > Accounting health must show no database file as missing.

**Required now:** 135_operation_keys.sql (duplicate protection). Without it the app works, but a retry or a double
tap can save the same entry twice.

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

## Undo
<!-- Author: Ravi Shanker Vidapalapati. Change (14 Dec 2026, review 3.3): the merge always makes one "Release" merge
point (--no-ff), so this one revert undoes the whole release. Before: a plain merge could fast-forward, and then
"revert -m 1 HEAD" undid only the last commit (rehearsed: it left the 1.59 code in place). -->
git log --oneline -1          (must show "Release <date>"; if not, use the steps in that release's record in docs/releases/)
git revert -m 1 HEAD
git push origin main
(Database changes stay; they only add tables and columns and do not break the old version.)

## After go-live
- Add the shop WhatsApp number on the Catalogue page; switch products on for the shop.
- Meta Commerce Manager: add the feed https://accounting.abhiraminc.com/shop/feed.csv (steps on the Catalogue page).
- Meta webhook for staff messages: https://accounting.abhiraminc.com/api/whatsapp/webhook
