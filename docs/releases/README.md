# Release records

Author: Ravi Shanker Vidapalapati. Created 14 Dec 2026 (tracker 1.56, review D4).

One file per release to the live site (merge of `feat/ledger-dry-run` into `main`), named `YYYY-MM-DD.md`. Each
records: the commits, the database files that must be run first, the testing evidence, known limitations, how to
roll back, and the owner's release approval. Copy the latest file as the starting point for the next one.

Every record also has a **data checklist for a rollback** (see 2026-12-14-b.md section 5b and
`scripts/release-rollback-checks.sql`): stop new work that the release changed, finish half-done approvals, list
unfinished drafts and what they already made, close them, undo the code, then compare the counts. Undoing the code
does not undo saved data. (Added 14 Dec 2026, tracker 1.59 part 3, Ravi Shanker Vidapalapati.)

**One record per merge to main** (corrected 14 Dec 2026, tracker 1.59 part 4, review 3.3): name it after that merge,
fill "Previous verified application", "Release merge on main" with its two parents, "Application commit" and "Final
reviewed revision" from `git log -3 --format="%h %p  %s"` on main, and say how to undo that merge alone and together
with the merges before it. Keep the evidence (exports, screenshots) outside the code as well, because undoing a release
also takes its records out of the code until they are put back.
