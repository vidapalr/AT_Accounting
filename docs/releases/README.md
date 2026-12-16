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

**Undo keeps the newest records** (15 Dec 2026, tracker 1.60, review 09 D9-03, Ravi Shanker Vidapalapati): records can
be added on main after a merge (for example live check results). The undo takes `docs/releases`, `docs/LIVE_DATABASE.md`
and `docs/live-checks` from the commit that was on top before the undo, not from the merge, and must end with nothing
in conflict. Rehearse it on the real merge after going live, and write the commits made after the merge in section 1.

**Held approvals before an undo** (15 Dec 2026, tracker 1.60, review D10-02, Ravi Shanker Vidapalapati): from release
2026-12-15 on, every record's rollback includes step 9 of `scripts/release-rollback-checks.sql` (before and after the
undo). Each request still "Needs checking" goes on the "Unresolved items" list in the master tracker, because versions
before 1.60 list such requests among finished ones without a status or reason. Undo releases newest first: undo
2026-12-15 (with step 9) before any older one.

**Several merges for one release** (15 Dec 2026, Ravi Shanker Vidapalapati): when a release is merged in parts (as
2026-12-15 was, six merges), list every merge with its parents in section 1 and revert all of them newest first,
each with `--no-commit`, before taking the records and committing once.
