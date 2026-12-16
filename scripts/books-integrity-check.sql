-- Author: Ravi Shanker Vidapalapati
-- Created (16 Dec 2026, tracker 1.61, "Books integrity check"): READS ONLY, changes nothing. Paste the whole file in
-- phpMyAdmin (SQL tab) on the live database, tick "Show all", and save every row as a dated file in docs/live-checks/
-- (leave out the database name and server). It asks the same questions as Accounting > Health "Books integrity"
-- (src/lib/ledger/integrity-rules.ts), for every company, so the two can be compared.
-- Change (16 Dec 2026, tracker 1.61 review D16-06): aligned with the screen, check by check.
-- Before: balanced / lines / dates judged every posted entry (the screen: live ones only); a missing month passed the
-- date check; drafts counted every draft over 24 hours (the screen: 25 whole hours, people's drafts included);
-- reversals had to be on the same date and were compared in total per account; journal-number gaps were not looked
-- for; "sheet" only repeated the trial balance. Now (screen and SQL the same):
--   live       = posted, not reversed, and not itself a reversal
--   balanced   every LIVE entry has 2+ lines and debits = credits, to the paisa
--   lines      no line of a LIVE entry is negative, on both sides, or zero
--   accounts   no LIVE entry has a line on a heading account or an account that does not exist
--   dates      every LIVE entry is inside its financial year and an accounting month that exists (named, or covering
--              its date when none is named)
--   mirrors    every reversal is posted, NOT dated before its entry (a later date is allowed, as the Reverse screen
--              allows), and line for line the entry's lines with debit and credit swapped (account, division, branch)
--   duplicates no record has more than one live entry (how_many = records, also for three or more copies; the
--              screen shows one line per record, says which copy matches the record and keeps that one)
--   drafts     no SYSTEM draft (one with a record type) is 1,440 minutes (24 hours) old or more; people's drafts are
--              never counted
--   counter    each year (starting from the years, so a missing counter row is found: 16 Dec 2026, review D16c):
--              counter present, neither behind nor ahead of the highest number used, and no number missing from
--              1 to the highest; only numbers carrying the year's own label count (one row per problem: "behind" or
--              "ahead", and "gaps", for the same year count as two, as on the screen). Updated 16 Dec 2026, review D16b.
--   numbers    every posted entry is numbered "<letters>-<letters>-<its year>-6 digits" (another year's label or
--              another form is listed). A number used twice is refused by the database (unique per company).
--   trial      all debits = all credits
--   types      every account with a balance has the type its code is reported under (1 assets, 2 liabilities,
--              3 capital, 4 income, 5 and up expenses)
--   sheet      assets = liabilities + capital + profit (follows from "trial"; kept so the two reports agree)
-- "Waiting", "reversed by hand", "changed after posting", "cancelled but still posted", "every record can be posted"
-- "tax" and the six stock checks (stock records against the Inventory account: not booked, books only, value,
-- cancelled, division, duplicates) use the app's rules: see them on Accounting > Health (they cannot be written as one query).
-- Result columns: company, check_name, result (OK / PROBLEM), how_many, amount_rupees, detail (first examples).

SELECT b.id AS company, CONVERT('balanced' USING utf8mb4) COLLATE utf8mb4_unicode_ci AS check_name,
       CONVERT(IF(COUNT(x.id) = 0, 'OK', 'PROBLEM') USING utf8mb4) COLLATE utf8mb4_unicode_ci AS result, COUNT(x.id) AS how_many,
       COALESCE(SUM(x.d - x.c), 0) AS amount_rupees, CONVERT(LEFT(GROUP_CONCAT(x.journal_no ORDER BY x.id SEPARATOR ', '), 500) USING utf8mb4) COLLATE utf8mb4_unicode_ci AS detail
  FROM acct_legal_businesses b
  LEFT JOIN (SELECT j.id, j.legal_business_id, j.journal_no, COUNT(l.id) AS n, COALESCE(SUM(l.debit), 0) AS d, COALESCE(SUM(l.credit), 0) AS c
               FROM acct_journal_entries j
               LEFT JOIN acct_journal_lines l ON l.journal_entry_id = j.id AND l.legal_business_id = j.legal_business_id
              WHERE j.status = 'POSTED' AND (j.source_type IS NULL OR j.source_type <> 'JOURNAL_REVERSAL')
                AND NOT EXISTS (SELECT 1 FROM acct_journal_reversals r WHERE r.legal_business_id = j.legal_business_id AND r.original_journal_id = j.id)
              GROUP BY j.id
             HAVING d <> c OR n < 2) x ON x.legal_business_id = b.id
 GROUP BY b.id
UNION ALL
SELECT b.id, 'lines', IF(COUNT(DISTINCT j.id) = 0, 'OK', 'PROBLEM'), COUNT(DISTINCT j.id), NULL, CONVERT(LEFT(GROUP_CONCAT(DISTINCT j.journal_no SEPARATOR ', '), 500) USING utf8mb4) COLLATE utf8mb4_unicode_ci
  FROM acct_legal_businesses b
  LEFT JOIN (acct_journal_entries j
             JOIN acct_journal_lines l ON l.journal_entry_id = j.id AND l.legal_business_id = j.legal_business_id
              AND (l.debit < 0 OR l.credit < 0 OR (l.debit > 0 AND l.credit > 0) OR (l.debit = 0 AND l.credit = 0)))
    ON j.legal_business_id = b.id AND j.status = 'POSTED' AND (j.source_type IS NULL OR j.source_type <> 'JOURNAL_REVERSAL')
   AND NOT EXISTS (SELECT 1 FROM acct_journal_reversals r WHERE r.legal_business_id = j.legal_business_id AND r.original_journal_id = j.id)
 GROUP BY b.id
UNION ALL
SELECT b.id, 'accounts', IF(COUNT(DISTINCT j.id) = 0, 'OK', 'PROBLEM'), COUNT(DISTINCT j.id), NULL, CONVERT(LEFT(GROUP_CONCAT(DISTINCT j.journal_no SEPARATOR ', '), 500) USING utf8mb4) COLLATE utf8mb4_unicode_ci
  FROM acct_legal_businesses b
  LEFT JOIN (acct_journal_entries j
             JOIN acct_journal_lines l ON l.journal_entry_id = j.id AND l.legal_business_id = j.legal_business_id
              AND NOT EXISTS (SELECT 1 FROM acct_chart_of_accounts a WHERE a.id = l.account_id AND a.legal_business_id = l.legal_business_id AND a.is_posting_account = 1))
    ON j.legal_business_id = b.id AND j.status = 'POSTED' AND (j.source_type IS NULL OR j.source_type <> 'JOURNAL_REVERSAL')
   AND NOT EXISTS (SELECT 1 FROM acct_journal_reversals r WHERE r.legal_business_id = j.legal_business_id AND r.original_journal_id = j.id)
 GROUP BY b.id
UNION ALL
SELECT b.id, 'dates', IF(COUNT(j.id) = 0, 'OK', 'PROBLEM'), COUNT(j.id), NULL, CONVERT(LEFT(GROUP_CONCAT(j.journal_no ORDER BY j.id SEPARATOR ', '), 500) USING utf8mb4) COLLATE utf8mb4_unicode_ci
  FROM acct_legal_businesses b
  LEFT JOIN (SELECT j.id, j.legal_business_id, j.journal_no
               FROM acct_journal_entries j
               LEFT JOIN acct_financial_years y ON y.id = j.financial_year_id AND y.legal_business_id = j.legal_business_id
               LEFT JOIN acct_accounting_periods p ON p.id = j.accounting_period_id AND p.legal_business_id = j.legal_business_id
              WHERE j.status = 'POSTED' AND (j.source_type IS NULL OR j.source_type <> 'JOURNAL_REVERSAL')
                AND NOT EXISTS (SELECT 1 FROM acct_journal_reversals r WHERE r.legal_business_id = j.legal_business_id AND r.original_journal_id = j.id)
                AND (y.id IS NULL OR j.entry_date NOT BETWEEN y.starts_on AND y.ends_on
                     OR (j.accounting_period_id IS NOT NULL AND p.id IS NULL)
                     OR (p.id IS NOT NULL AND j.entry_date NOT BETWEEN p.start_date AND p.end_date)
                     OR (j.accounting_period_id IS NULL AND NOT EXISTS (SELECT 1 FROM acct_accounting_periods pp
                          WHERE pp.legal_business_id = j.legal_business_id AND j.entry_date BETWEEN pp.start_date AND pp.end_date)))) j ON j.legal_business_id = b.id
 GROUP BY b.id
UNION ALL
SELECT b.id, 'mirrors', IF(COUNT(m.v_no) = 0, 'OK', 'PROBLEM'), COUNT(m.v_no), NULL, CONVERT(LEFT(GROUP_CONCAT(CONCAT(m.v_no, ' (', m.why, ')') SEPARATOR ', '), 500) USING utf8mb4) COLLATE utf8mb4_unicode_ci
  FROM acct_legal_businesses b
  LEFT JOIN (SELECT r.legal_business_id, v.journal_no AS v_no, 'earlier date' AS why
               FROM acct_journal_reversals r
               JOIN acct_journal_entries o ON o.id = r.original_journal_id AND o.legal_business_id = r.legal_business_id
               JOIN acct_journal_entries v ON v.id = r.reversal_journal_id AND v.legal_business_id = r.legal_business_id
              WHERE v.entry_date < o.entry_date
             UNION ALL
             SELECT r.legal_business_id, v.journal_no, 'not posted'
               FROM acct_journal_reversals r
               JOIN acct_journal_entries v ON v.id = r.reversal_journal_id AND v.legal_business_id = r.legal_business_id
              WHERE v.status <> 'POSTED'
             UNION ALL
             SELECT r.legal_business_id, v.journal_no, 'lines'
               FROM acct_journal_reversals r
               JOIN acct_journal_entries v ON v.id = r.reversal_journal_id AND v.legal_business_id = r.legal_business_id
              WHERE r.id IN (SELECT x.rid FROM (
                               SELECT r2.id AS rid, l.account_id, l.division_id, l.branch_id, l.debit AS d, l.credit AS c, 1 AS side
                                 FROM acct_journal_reversals r2 JOIN acct_journal_lines l ON l.legal_business_id = r2.legal_business_id AND l.journal_entry_id = r2.original_journal_id
                               UNION ALL
                               SELECT r2.id, l.account_id, l.division_id, l.branch_id, l.credit, l.debit, -1
                                 FROM acct_journal_reversals r2 JOIN acct_journal_lines l ON l.legal_business_id = r2.legal_business_id AND l.journal_entry_id = r2.reversal_journal_id) x
                             GROUP BY x.rid, x.account_id, x.division_id, x.branch_id, x.d, x.c HAVING SUM(x.side) <> 0)) m ON m.legal_business_id = b.id
 GROUP BY b.id
UNION ALL
SELECT b.id, 'duplicates', IF(COUNT(d.k) = 0, 'OK', 'PROBLEM'), COUNT(d.k), NULL, CONVERT(LEFT(GROUP_CONCAT(d.k SEPARATOR '; '), 500) USING utf8mb4) COLLATE utf8mb4_unicode_ci
  FROM acct_legal_businesses b
  LEFT JOIN (SELECT j.legal_business_id, CONCAT(j.source_type, ' ', j.source_id, ': ', GROUP_CONCAT(j.journal_no ORDER BY j.id SEPARATOR ', ')) AS k
               FROM acct_journal_entries j
              WHERE j.status = 'POSTED' AND j.source_type IS NOT NULL AND j.source_type <> 'JOURNAL_REVERSAL' AND j.source_id IS NOT NULL
                AND NOT EXISTS (SELECT 1 FROM acct_journal_reversals r WHERE r.legal_business_id = j.legal_business_id AND r.original_journal_id = j.id)
              GROUP BY j.legal_business_id, j.source_type, j.source_id HAVING COUNT(*) > 1) d ON d.legal_business_id = b.id
 GROUP BY b.id
UNION ALL
SELECT b.id, 'drafts', IF(COUNT(j.id) = 0, 'OK', 'PROBLEM'), COUNT(j.id), NULL, CONVERT(LEFT(GROUP_CONCAT(j.journal_no SEPARATOR ', '), 500) USING utf8mb4) COLLATE utf8mb4_unicode_ci
  FROM acct_legal_businesses b
  LEFT JOIN acct_journal_entries j ON j.legal_business_id = b.id AND j.status = 'DRAFT' AND j.source_type IS NOT NULL
   AND TIMESTAMPDIFF(MINUTE, j.created_at, CURRENT_TIMESTAMP) >= 1440
 GROUP BY b.id
UNION ALL
SELECT b.id, 'counter', IF(COUNT(c.label) = 0, 'OK', 'PROBLEM'), COUNT(c.label), NULL, CONVERT(LEFT(GROUP_CONCAT(c.label SEPARATOR '; '), 500) USING utf8mb4) COLLATE utf8mb4_unicode_ci
  FROM acct_legal_businesses b
  LEFT JOIN (SELECT n.legal_business_id, CONCAT(n.label, ': counter ', n.last_number, ', highest ', n.highest, IF(n.last_number < n.highest, ' (behind)', ' (ahead)')) AS label
               FROM (SELECT s.legal_business_id, y.label, s.last_number,
                            COALESCE(MAX(CAST(SUBSTRING_INDEX(j.journal_no, '-', -1) AS UNSIGNED)), 0) AS highest
                       FROM acct_journal_post_sequences s
                       JOIN acct_financial_years y ON y.id = s.financial_year_id AND y.legal_business_id = s.legal_business_id
                       LEFT JOIN acct_journal_entries j ON j.legal_business_id = s.legal_business_id AND j.financial_year_id = s.financial_year_id
                        AND j.status = 'POSTED' AND CONVERT(j.journal_no USING utf8mb4) COLLATE utf8mb4_unicode_ci REGEXP CONVERT(CONCAT('^[A-Z]+-[A-Z]+-', y.label, '-[0-9]{6}$') USING utf8mb4) COLLATE utf8mb4_unicode_ci
                      GROUP BY s.legal_business_id, s.financial_year_id, y.label, s.last_number) n
              WHERE n.last_number <> n.highest
             UNION ALL
             SELECT n.legal_business_id, CONCAT(n.label, ': ', n.highest - n.used, ' number(s) missing up to ', n.highest)
               FROM (SELECT s.legal_business_id, y.label, MAX(CAST(SUBSTRING_INDEX(j.journal_no, '-', -1) AS UNSIGNED)) AS highest,
                            COUNT(DISTINCT CAST(SUBSTRING_INDEX(j.journal_no, '-', -1) AS UNSIGNED)) AS used
                       FROM acct_journal_post_sequences s
                       JOIN acct_financial_years y ON y.id = s.financial_year_id AND y.legal_business_id = s.legal_business_id
                       JOIN acct_journal_entries j ON j.legal_business_id = s.legal_business_id AND j.financial_year_id = s.financial_year_id
                        AND j.status = 'POSTED' AND CONVERT(j.journal_no USING utf8mb4) COLLATE utf8mb4_unicode_ci REGEXP CONVERT(CONCAT('^[A-Z]+-[A-Z]+-', y.label, '-[0-9]{6}$') USING utf8mb4) COLLATE utf8mb4_unicode_ci
                      GROUP BY s.legal_business_id, s.financial_year_id, y.label) n
              WHERE n.used < n.highest
             UNION ALL
             -- Review D16c (16 Dec 2026): a year with posted entries but no counter row (started from the years).
             SELECT y.legal_business_id, CONCAT(y.label, ': posted entries but no number counter')
               FROM acct_financial_years y
              WHERE NOT EXISTS (SELECT 1 FROM acct_journal_post_sequences s WHERE s.legal_business_id = y.legal_business_id AND s.financial_year_id = y.id)
                AND EXISTS (SELECT 1 FROM acct_journal_entries j WHERE j.legal_business_id = y.legal_business_id AND j.financial_year_id = y.id AND j.status = 'POSTED')) c ON c.legal_business_id = b.id
 GROUP BY b.id
UNION ALL
SELECT b.id, 'numbers', IF(COUNT(j.id) = 0, 'OK', 'PROBLEM'), COUNT(j.id), NULL, CONVERT(LEFT(GROUP_CONCAT(j.journal_no ORDER BY j.id SEPARATOR ', '), 500) USING utf8mb4) COLLATE utf8mb4_unicode_ci
  FROM acct_legal_businesses b
  LEFT JOIN (acct_journal_entries j JOIN acct_financial_years y ON y.id = j.financial_year_id AND y.legal_business_id = j.legal_business_id)
    ON j.legal_business_id = b.id AND j.status = 'POSTED' AND NOT (CONVERT(j.journal_no USING utf8mb4) COLLATE utf8mb4_unicode_ci REGEXP CONVERT(CONCAT('^[A-Z]+-[A-Z]+-', y.label, '-[0-9]{6}$') USING utf8mb4) COLLATE utf8mb4_unicode_ci)
 GROUP BY b.id
UNION ALL
SELECT b.id, 'trial', IF(COALESCE(SUM(l.debit), 0) = COALESCE(SUM(l.credit), 0), 'OK', 'PROBLEM'), COUNT(l.id),
       COALESCE(SUM(l.debit), 0) - COALESCE(SUM(l.credit), 0), CONVERT(CONCAT('debits ', COALESCE(SUM(l.debit), 0), ', credits ', COALESCE(SUM(l.credit), 0)) USING utf8mb4) COLLATE utf8mb4_unicode_ci
  FROM acct_legal_businesses b
  LEFT JOIN acct_journal_entries j ON j.legal_business_id = b.id AND j.status = 'POSTED'
  LEFT JOIN acct_journal_lines l ON l.journal_entry_id = j.id AND l.legal_business_id = j.legal_business_id
 GROUP BY b.id
UNION ALL
SELECT b.id, 'types', IF(COUNT(t.code) = 0, 'OK', 'PROBLEM'), COUNT(t.code), NULL, CONVERT(LEFT(GROUP_CONCAT(CONCAT(t.code, ' is ', COALESCE(t.account_type, 'not in the chart')) SEPARATOR ', '), 500) USING utf8mb4) COLLATE utf8mb4_unicode_ci
  FROM acct_legal_businesses b
  LEFT JOIN (SELECT j.legal_business_id, a.account_code AS code, a.account_type
               FROM acct_journal_entries j
               JOIN acct_journal_lines l ON l.journal_entry_id = j.id AND l.legal_business_id = j.legal_business_id
               LEFT JOIN acct_chart_of_accounts a ON a.id = l.account_id AND a.legal_business_id = l.legal_business_id
              WHERE j.status = 'POSTED'
              GROUP BY j.legal_business_id, a.account_code, a.account_type
             HAVING SUM(l.debit) <> SUM(l.credit)
                AND (a.account_type IS NULL OR a.account_type <> CASE LEFT(a.account_code, 1) WHEN '1' THEN 'ASSET' WHEN '2' THEN 'LIABILITY'
                       WHEN '3' THEN 'EQUITY' WHEN '4' THEN 'REVENUE' ELSE 'EXPENSE' END)) t ON t.legal_business_id = b.id
 GROUP BY b.id
UNION ALL
SELECT b.id, 'sheet',
       IF(COALESCE(SUM(IF(a.account_code LIKE '1%', l.debit - l.credit, 0)), 0) = COALESCE(SUM(IF(a.account_code LIKE '1%' , 0, l.credit - l.debit)), 0), 'OK', 'PROBLEM'),
       NULL,
       COALESCE(SUM(IF(a.account_code LIKE '1%', l.debit - l.credit, 0)), 0) - COALESCE(SUM(IF(a.account_code LIKE '1%', 0, l.credit - l.debit)), 0),
       CONVERT(CONCAT('assets ', COALESCE(SUM(IF(a.account_code LIKE '1%', l.debit - l.credit, 0)), 0),
              '; liabilities, capital and profit ', COALESCE(SUM(IF(a.account_code LIKE '1%', 0, l.credit - l.debit)), 0)) USING utf8mb4) COLLATE utf8mb4_unicode_ci
  FROM acct_legal_businesses b
  LEFT JOIN acct_journal_entries j ON j.legal_business_id = b.id AND j.status = 'POSTED'
  LEFT JOIN acct_journal_lines l ON l.journal_entry_id = j.id AND l.legal_business_id = j.legal_business_id
  LEFT JOIN acct_chart_of_accounts a ON a.id = l.account_id AND a.legal_business_id = l.legal_business_id
 GROUP BY b.id
ORDER BY company, FIELD(check_name, 'balanced', 'lines', 'accounts', 'dates', 'mirrors', 'duplicates', 'drafts', 'counter', 'numbers', 'trial', 'types', 'sheet');
