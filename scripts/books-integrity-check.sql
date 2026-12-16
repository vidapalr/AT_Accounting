-- Author: Ravi Shanker Vidapalapati
-- Created (16 Dec 2026, tracker 1.61, "Books integrity check"): READS ONLY, changes nothing. Paste the whole file in
-- phpMyAdmin (SQL tab) on the live database, tick "Show all", and save every row as a dated file in docs/live-checks/
-- (leave out the database name and server). It asks the same questions as Accounting > Health "Books integrity"
-- (src/lib/ledger/integrity-rules.ts), for every company, so the two can be compared:
--   balanced   every posted entry has 2+ lines and debits = credits, to the paisa
--   lines      no line is negative, on both sides, or zero
--   accounts   no live entry has a line on a heading account or an account that does not exist
--   dates      every entry is dated inside its financial year and its month
--   mirrors    every reversal is posted, on the same date, and per account / division / branch adds to zero with
--              its original
--   duplicates no record (sale, payment ...) has more than one live entry (posted and not reversed)
--   drafts     no draft entry is older than 24 hours
--   counter    each year's journal counter is not behind the highest number used
--   trial      all debits = all credits
--   sheet      assets = liabilities + capital + profit (account codes 1 = assets; 2, 3 and the rest = the other side)
-- "Waiting to be posted", "changed after posting" and "cancelled but still posted" compare each record with its
-- entry using the app's posting rules: see them on Accounting > Health (they cannot be written as one query).
-- Result columns: company, check_name, result (OK / PROBLEM), how_many, amount_rupees, detail (first examples).

SELECT b.id AS company, CONVERT('balanced' USING utf8mb4) COLLATE utf8mb4_unicode_ci AS check_name,
       CONVERT(IF(COUNT(x.id) = 0, 'OK', 'PROBLEM') USING utf8mb4) COLLATE utf8mb4_unicode_ci AS result, COUNT(x.id) AS how_many,
       COALESCE(SUM(x.d - x.c), 0) AS amount_rupees, CONVERT(LEFT(GROUP_CONCAT(x.journal_no ORDER BY x.id SEPARATOR ', '), 500) USING utf8mb4) COLLATE utf8mb4_unicode_ci AS detail
  FROM acct_legal_businesses b
  LEFT JOIN (SELECT j.id, j.legal_business_id, j.journal_no, COUNT(l.id) AS n, COALESCE(SUM(l.debit), 0) AS d, COALESCE(SUM(l.credit), 0) AS c
               FROM acct_journal_entries j
               LEFT JOIN acct_journal_lines l ON l.journal_entry_id = j.id AND l.legal_business_id = j.legal_business_id
              WHERE j.status = 'POSTED' GROUP BY j.id
             HAVING d <> c OR n < 2) x ON x.legal_business_id = b.id
 GROUP BY b.id
UNION ALL
SELECT b.id, 'lines', IF(COUNT(l.id) = 0, 'OK', 'PROBLEM'), COUNT(l.id), NULL, CONVERT(LEFT(GROUP_CONCAT(DISTINCT IF(l.id IS NULL, NULL, j.journal_no) SEPARATOR ', '), 500) USING utf8mb4) COLLATE utf8mb4_unicode_ci
  FROM acct_legal_businesses b
  LEFT JOIN acct_journal_entries j ON j.legal_business_id = b.id AND j.status = 'POSTED'
  LEFT JOIN acct_journal_lines l ON l.journal_entry_id = j.id AND l.legal_business_id = j.legal_business_id
   AND (l.debit < 0 OR l.credit < 0 OR (l.debit > 0 AND l.credit > 0) OR (l.debit = 0 AND l.credit = 0))
 GROUP BY b.id
UNION ALL
SELECT b.id, 'accounts', IF(COUNT(l.id) = 0, 'OK', 'PROBLEM'), COUNT(l.id), NULL, CONVERT(LEFT(GROUP_CONCAT(DISTINCT IF(l.id IS NULL, NULL, j.journal_no) SEPARATOR ', '), 500) USING utf8mb4) COLLATE utf8mb4_unicode_ci
  FROM acct_legal_businesses b
  LEFT JOIN acct_journal_entries j ON j.legal_business_id = b.id AND j.status = 'POSTED'
   AND NOT EXISTS (SELECT 1 FROM acct_journal_reversals r WHERE r.legal_business_id = j.legal_business_id AND r.original_journal_id = j.id)
   AND (j.source_type IS NULL OR j.source_type <> 'JOURNAL_REVERSAL')
  LEFT JOIN acct_journal_lines l ON l.journal_entry_id = j.id AND l.legal_business_id = j.legal_business_id
   AND NOT EXISTS (SELECT 1 FROM acct_chart_of_accounts a WHERE a.id = l.account_id AND a.legal_business_id = l.legal_business_id AND a.is_posting_account = 1)
 GROUP BY b.id
UNION ALL
SELECT b.id, 'dates', IF(COUNT(j.id) = 0, 'OK', 'PROBLEM'), COUNT(j.id), NULL, CONVERT(LEFT(GROUP_CONCAT(j.journal_no ORDER BY j.id SEPARATOR ', '), 500) USING utf8mb4) COLLATE utf8mb4_unicode_ci
  FROM acct_legal_businesses b
  LEFT JOIN (SELECT j.id, j.legal_business_id, j.journal_no
               FROM acct_journal_entries j
               LEFT JOIN acct_financial_years y ON y.id = j.financial_year_id AND y.legal_business_id = j.legal_business_id
               LEFT JOIN acct_accounting_periods p ON p.id = j.accounting_period_id AND p.legal_business_id = j.legal_business_id
              WHERE j.status = 'POSTED'
                AND (y.id IS NULL OR j.entry_date NOT BETWEEN y.starts_on AND y.ends_on
                     OR (p.id IS NOT NULL AND j.entry_date NOT BETWEEN p.start_date AND p.end_date))) j ON j.legal_business_id = b.id
 GROUP BY b.id
UNION ALL
SELECT b.id, 'mirrors', IF(COUNT(m.rid) = 0, 'OK', 'PROBLEM'), COUNT(m.rid), NULL, CONVERT(LEFT(GROUP_CONCAT(m.v_no SEPARATOR ', '), 500) USING utf8mb4) COLLATE utf8mb4_unicode_ci
  FROM acct_legal_businesses b
  LEFT JOIN (SELECT DISTINCT r.id AS rid, r.legal_business_id, v.journal_no AS v_no
               FROM acct_journal_reversals r
               JOIN acct_journal_entries o ON o.id = r.original_journal_id AND o.legal_business_id = r.legal_business_id
               JOIN acct_journal_entries v ON v.id = r.reversal_journal_id AND v.legal_business_id = r.legal_business_id
              WHERE o.entry_date <> v.entry_date OR v.status <> 'POSTED'
                 OR r.id IN (SELECT r2.id FROM acct_journal_reversals r2
                               JOIN acct_journal_lines l ON l.legal_business_id = r2.legal_business_id
                                AND l.journal_entry_id IN (r2.original_journal_id, r2.reversal_journal_id)
                              GROUP BY r2.id, l.account_id, l.division_id, l.branch_id
                             HAVING SUM(l.debit - l.credit) <> 0)) m ON m.legal_business_id = b.id
 GROUP BY b.id
UNION ALL
SELECT b.id, 'duplicates', IF(COUNT(d.k) = 0, 'OK', 'PROBLEM'), COUNT(d.k), NULL, CONVERT(LEFT(GROUP_CONCAT(d.k SEPARATOR ', '), 500) USING utf8mb4) COLLATE utf8mb4_unicode_ci
  FROM acct_legal_businesses b
  LEFT JOIN (SELECT j.legal_business_id, CONCAT(j.source_type, ' ', j.source_id, ' x', COUNT(*)) AS k
               FROM acct_journal_entries j
              WHERE j.status = 'POSTED' AND j.source_type IS NOT NULL AND j.source_type <> 'JOURNAL_REVERSAL' AND j.source_id IS NOT NULL
                AND NOT EXISTS (SELECT 1 FROM acct_journal_reversals r WHERE r.legal_business_id = j.legal_business_id AND r.original_journal_id = j.id)
              GROUP BY j.legal_business_id, j.source_type, j.source_id HAVING COUNT(*) > 1) d ON d.legal_business_id = b.id
 GROUP BY b.id
UNION ALL
SELECT b.id, 'drafts', IF(COUNT(j.id) = 0, 'OK', 'PROBLEM'), COUNT(j.id), NULL, CONVERT(LEFT(GROUP_CONCAT(j.journal_no SEPARATOR ', '), 500) USING utf8mb4) COLLATE utf8mb4_unicode_ci
  FROM acct_legal_businesses b
  LEFT JOIN acct_journal_entries j ON j.legal_business_id = b.id AND j.status = 'DRAFT' AND j.created_at < CURRENT_TIMESTAMP - INTERVAL 24 HOUR
 GROUP BY b.id
UNION ALL
SELECT b.id, 'counter', IF(COUNT(c.label) = 0, 'OK', 'PROBLEM'), COUNT(c.label), NULL, CONVERT(LEFT(GROUP_CONCAT(c.label SEPARATOR ', '), 500) USING utf8mb4) COLLATE utf8mb4_unicode_ci
  FROM acct_legal_businesses b
  LEFT JOIN (SELECT s.legal_business_id, CONCAT(y.label, ': counter ', s.last_number, ', highest ', MAX(CAST(SUBSTRING_INDEX(j.journal_no, '-', -1) AS UNSIGNED))) AS label
               FROM acct_journal_post_sequences s
               JOIN acct_financial_years y ON y.id = s.financial_year_id AND y.legal_business_id = s.legal_business_id
               JOIN acct_journal_entries j ON j.legal_business_id = s.legal_business_id AND j.financial_year_id = s.financial_year_id
                AND j.status = 'POSTED' AND j.journal_no REGEXP '-[0-9]{6}$'
              GROUP BY s.legal_business_id, s.financial_year_id, y.label, s.last_number
             HAVING s.last_number < MAX(CAST(SUBSTRING_INDEX(j.journal_no, '-', -1) AS UNSIGNED))) c ON c.legal_business_id = b.id
 GROUP BY b.id
UNION ALL
SELECT b.id, 'trial', IF(COALESCE(SUM(l.debit), 0) = COALESCE(SUM(l.credit), 0), 'OK', 'PROBLEM'), COUNT(l.id),
       COALESCE(SUM(l.debit), 0) - COALESCE(SUM(l.credit), 0), CONVERT(CONCAT('debits ', COALESCE(SUM(l.debit), 0), ', credits ', COALESCE(SUM(l.credit), 0)) USING utf8mb4) COLLATE utf8mb4_unicode_ci
  FROM acct_legal_businesses b
  LEFT JOIN acct_journal_entries j ON j.legal_business_id = b.id AND j.status = 'POSTED'
  LEFT JOIN acct_journal_lines l ON l.journal_entry_id = j.id AND l.legal_business_id = j.legal_business_id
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
ORDER BY company, FIELD(check_name, 'balanced', 'lines', 'accounts', 'dates', 'mirrors', 'duplicates', 'drafts', 'counter', 'trial', 'sheet');
