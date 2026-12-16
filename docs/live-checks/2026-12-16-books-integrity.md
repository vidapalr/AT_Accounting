# Live check, 16 Dec 2026: books integrity (first baseline)

Author: Ravi Shanker Vidapalapati. Created 16 Dec 2026 (tracker 1.61, review D16-07) from the results the owner ran
on live after release 2026-12-16 and sent on 16 Dec 2026 (screenshots). The database name, server and web addresses
were left out on purpose.

| Item | Value |
|---|---|
| Date run | 16 Dec 2026 |
| Run by | Owner, phpMyAdmin SQL tab |
| Script | `scripts/books-integrity-check.sql` as released in 2026-12-16 (10 checks per company) |
| Database | Live (production) |
| Changes made | None (the script only reads). No "Put right" button was pressed. |

| Check | Result | Detail |
|---|---|---|
| balanced, lines, accounts, dates, duplicates, drafts, counter | OK | — |
| mirrors | PROBLEM, 2 | AG-JV-2026-27-000172, AG-JV-2026-27-000068 |
| trial | OK | debits = credits = 7,209,729.21 |
| sheet | OK | assets = liabilities, capital and profit = 1,981,228.59 |

**Reading of the two mirror findings.** The 2026-12-16 script asked for a reversal to be on the SAME date as its
entry. The Reverse screen allows a later date, so a correct reversal made on a later day was reported. Review D16-06
agreed: from release 2026-12-16-b the check reports only a reversal dated EARLIER than its entry, one not posted,
or one whose lines are not the entry's lines turned round, and the detail column says which. To confirm: run the
2026-12-16-b script; if the two still show, the detail says why and they are looked at with the accountant (no
automatic fix for mirrors).
