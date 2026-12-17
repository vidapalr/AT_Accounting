# Engineering standards (owner's instruction, 16 Dec 2026)

Author: Ravi Shanker Vidapalapati. Saved 16 Dec 2026 exactly as the owner gave it. It applies to every piece of work
from that date: read it before starting, follow it while building, and answer its section 11 in every delivery.
CLAUDE.md carries the short form; docs/templates/CHANGE_CHECKLIST.md section 0 carries the checklist.

Spend more time thinking about what can go wrong before coding, and less time correcting it after deployment.

---

Before starting any development, understand the complete business requirement, existing implementation and impact on other modules. Do not restrict your analysis to the functionality I have requested.

I want to avoid repeated development and identifying related issues after every deployment.
1. Before writing code
- Understand the complete business flow from beginning to end.
- Review existing code and identify all related functionalities.
- Identify what could go wrong, including scenarios I have not mentioned.
- Check whether similar functionality already exists and reuse it wherever possible.
- Identify dependent modules, database tables, reports and background jobs.
- Identify positive, negative, boundary and failure scenarios.
- Consider existing production data and backward compatibility.
- Share any important missing requirements before implementation.
2. Data accuracy and integrity
- Never assume missing data means zero.
- Never ignore database errors or silently skip records.
- Validate relationships between records.
- Prevent duplicate transactions without blocking genuine identical transactions.
- Ensure partial transactions do not leave inconsistent data.
- Validate actual saved data against the original request.
- Ensure every transaction belongs to the correct company, branch, customer, supplier and employee.
- Never rely only on frontend validation.
3. Accounting and financial transactions
For every financial transaction, validate:
- Correct debit and credit accounts.
- Correct amount, date and payment method.
- Correct bank account, cash drawer and funding source.
- Partial payments, excess payments and outstanding balances.
- Cancellation, refund, reversal and adjustment scenarios.
- Impact on inventory, cash, bank and outstanding balances.
- Impact on Profit and Loss, Balance Sheet, Trial Balance and General Ledger.
- Financial year boundaries and closed accounting periods.
- Decimal precision, rounding and tax calculations.
- Independent reconciliation of financial results.
Always ensure that money is neither duplicated nor lost.
4. Failure and recovery scenarios
Always consider what happens when:
- A user clicks the same button multiple times.
- Two users perform the same operation simultaneously.
- The internet connection is lost.
- The database connection fails.
- A transaction fails halfway.
- Data is saved successfully but the screen fails to refresh.
- The application stops before completing an operation.
- A failed transaction is retried.
- A scheduled job runs multiple times.
- An older operation finishes after a newer operation.
The application must recover safely without creating duplicate or incorrect records.
5. Business rules and validation
- Validate all mandatory fields and business conditions.
- Check minimum, maximum, zero, negative and blank values.
- Consider expired, inactive, cancelled and deleted records.
- Validate dates, time zones, month-end and year-end scenarios.
- Check what happens if permissions, settings or approval limits change during processing.
- Ensure users cannot bypass business rules through another screen or process.
- Apply the same business rules consistently across all modules.
6. Security and access control
- Validate permissions at the backend.
- Maintain complete separation between companies and branches according to authorised access.
- Ensure approval workflows follow the defined authority matrix.
- Protect sensitive financial and employee information.
- Maintain a complete audit history of important changes.
- Record who performed an action, when it happened and what changed.
7. Reporting and reconciliation
- Ensure dashboards, reports, database records and Excel downloads show consistent figures.
- Never silently restrict records because of pagination or query limits.
- Validate calculations independently from the original processing logic.
- Check historical reports after new transactions, cancellations and corrections.
- Ensure reports handle large volumes of data.
- Verify opening balance, transactions and closing balance reconciliation.
8. Coding standards
- Avoid duplicate code and unnecessary complexity.
- Use reusable functions for common business rules.
- Avoid hardcoded business values wherever configuration is appropriate.
- Use meaningful variable and function names.
- Add clear comments explaining important business rules, decisions and failure handling.
- Ensure comments match actual code behaviour.
- Never hide errors simply to make the application continue.
- Follow existing architecture and coding standards.
- Consider performance, scalability and maintainability.
9. Testing requirements
Do not consider development complete until the applicable scenarios are tested.
- Positive testing.
- Negative testing.
- Boundary value testing.
- Database validation.
- Integration testing.
- End-to-end business flow testing.
- Concurrent user testing.
- Duplicate and retry testing.
- Failure and recovery testing.
- Regression testing.
- Role-based access testing.
- Financial reconciliation testing.
- Historical data compatibility testing.
- Migration and rollback testing.
Every defect fixed must have a permanent regression test wherever technically feasible.
10. Before deployment
- Review all changed code line by line.
- Review related existing code, even if it was not modified.
- Check whether the same issue exists elsewhere in the application.
- Verify database migration requirements.
- Verify rollback procedures.
- Update relevant documentation and release records.
- Confirm that existing functionality is unaffected.
- Clearly mention anything that could not be tested.
- Never claim something is fully fixed without sufficient evidence.
11. Mandatory development completion report
After every enhancement, provide the following.
1. What was requested.
2. What was implemented.
3. What additional issues were identified.
4. What related modules were reviewed.
5. What business rules were validated.
6. What edge cases were considered.
7. What testing was completed.
8. What regression testing was completed.
9. What database changes are required.
10. What risks or limitations remain.
11. What needs to be verified after deployment.
13. Complete transaction lifecycle (owner's instruction, 16 Dec 2026, 17:34)
For every financial operation, validate the complete transaction lifecycle. A one-time reference must establish whether the transaction was initiated, partially completed, successfully completed or failed. Never treat the existence of a reference alone as proof of success. Before retrying, cancelling, reversing or deleting anything, read the latest saved financial records and verify their identity, amounts, relationships and current status. Apply these rules consistently across direct submissions, approvals, assistant drafts, scheduled jobs and recovery actions. Test interruptions immediately before and after every database commit, including loss of commit confirmation.

How this is applied in the code (Author: Ravi Shanker Vidapalapati, 16 Dec 2026):
- A reference is claimed in the SAME transaction as the record it makes, or it points to a permanent record that
  carries its own status (for example a Pay a person transfer and its parts); a reference with no record behind it
  is "started", never "done".
- A retry, a "Put right", a cancellation or a file deletion first re-reads the saved records under the company lock
  (or through a fresh connection when a commit's result is unknown) and compares identity, amounts and status with
  what was seen before; if anything differs it stops and says so.
- Tests cover a stop just before the commit, just after it, and a lost commit confirmation.

14. Every way a financial transaction can go (owner's instruction, 16 Dec 2026, 19:03)
Before implementing any financial feature, identify every way the transaction can be created, approved, interrupted, retried, cancelled, reversed, replaced or closed. Verify the actual saved transaction before reporting success. A reference number alone is insufficient. Test conflicting actions happening simultaneously, including Save versus Cancel, Finish versus Close, and an older attempt versus a newer successful attempt. Verify that transaction records, accounting entries, supporting documents, history and screen messages always agree. Test through the actual application actions and real database routines. Every defect fixed must have a permanent regression test covering the original failure.

How this is applied (Author: Ravi Shanker Vidapalapati, 16 Dec 2026): a saved payment is read back and compared
(company, type, party, amount, from and to accounts, transfer number, not cancelled) by one shared routine
(src/lib/payment-verify.ts) before any screen says "saved"; a difference puts it under "Needs checking" and it is
never made again automatically. Conflicting actions take the same lock and re-read the state they act on.

15. Recovery and balance rules (owner's instruction, 16 Dec 2026, 20:13, review D16e)
Before declaring any transaction or recovery feature complete, verify the following rules across every related module.

* A timeout does not prove that the earlier process has stopped.
* An earlier attempt must never complete after a newer attempt has taken ownership or the transaction has been closed.
* Never modify an existing payment before verifying whether it matches the original instruction.
* Missing mandatory financial details must be treated as mismatches.
* An unknown database or storage result must remain pending until its actual outcome is established.
* Every financial status change and its audit history must be saved together.
* Closing a transaction must never hide an unresolved financial exception.
* Test conflicting actions before, during and after the timeout period.
* Test through the actual application actions, including the original form, retry form, recovery process and cancellation process.
* Every previously reported defect must have a permanent regression test reproducing the exact failure.

16. Balances, missing data and test evidence (owner's instruction, 16 Dec 2026, 20:13, review D16e)
Whenever implementing a financial transaction, validate the balance before and after the transaction, including the impact on subsequent dated transactions.
Never assume that a missing transaction direction, missing account, unreadable balance or failed database query represents a valid financial instruction.
Verify every financial field that determines who paid, who received, how much, when, from which account, for which company, division and branch.
Test a database commit that succeeds but loses its confirmation. The application must never tell the user that nothing was saved unless it has established that outcome.
Test simultaneous operations across related screens, including deposit versus closing, withdrawal versus deposit, payment versus cancellation and backdated transactions versus existing transactions.
Verify that every new automated test actually executes in GitHub. A green build with skipped mandatory tests is insufficient evidence of completion.
Before implementing a tracker item, inspect the existing application and previous review history to identify functionality already completed.

How 15 and 16 are applied (Author: Ravi Shanker Vidapalapati, 16 Dec 2026): money saves end through one recovery
routine (a lost commit reply is checked on a fresh connection: saved / not saved / waiting to be confirmed); a repeat
compares every field with typed rules (amount, id, reference, date, text; required and optional); every database test
file runs in GitHub and the check fails when a required suite is missing or skipped as a whole.

17. Complete impact, physical cash, dates and investigations (owner's instruction, 17 Dec 2026, 18:36, review D17)
Before validating a financial transaction, calculate its complete financial impact across cash, bank, inventory, customer, supplier, investor and accounting records.
Validate the actual cash physically leaving or entering a drawer, including change returned through another payment method.
Distinguish transaction dates, payment execution dates, scheduled dates, creation timestamps and closing timestamps.
Before marking any operation failed, cancelled, closed or completed, verify the actual underlying financial transaction again.
An investigation being completed does not automatically mean that a payment was made.
For concurrent operations, test interruption before the transaction, during the transaction, immediately after committing the money, before updating the status, before writing history and before returning the screen response.
When an intermittent test fails, capture the attempt ID, transaction reference, timestamps, database error, affected rows and status transitions. Repeated successful executions alone are insufficient to close the original failure.

How 17 is applied (Author: Ravi Shanker Vidapalapati, 17 Dec 2026): cash leaving a drawer is the notes handed over
minus the notes given back (cash-handover.ts cashLeavingDrawerPaise), checked by drawerCashOutProblem on every screen
that pays from a drawer with counted notes; money dated after today is refused everywhere (money-date.ts); a closing's
time is fixed before it reads (cash-closing-save.ts); Pay a person reads the part's payment by its reference before
calling it failed; "checked" records what was found (paid / no money went out) after comparing it with the books;
transfer tests print each part's attempt id, reference, status and history so an intermittent failure can be read.

18. Verification at every stage (owner's instruction, 17 Dec 2026, 20:10, review D18)
1. Marking a payment as checked must repeat the complete payment validation, including partial cancellations, original amount, actual active amount, supplier, beneficiary and accounts.
2. Editing a refund must also correct its cash notes, UPI change, drawer movements, bank movements and accounting entries together.
3. A refund moved across cash closing dates must calculate the actual corrected drawer balance. Checking only the additional amount is insufficient.
4. Prevent verification of existing future-dated supplier payment drafts. Apply date validation at every stage of the transaction.
5. Keep older CHECKED records separate from confirmed paid and confirmed unpaid records in every screen, message and report.
6. Remove automatic Cash selection from both new-refund forms.
7. Add permanent database tests for each defect using the real application routines. Demonstrate that each test fails on the previous version and passes after correction.
8. Test records created before the migration, partial cancellations, account changes, date changes across closing, simultaneous actions and interrupted transactions.
9. Compare the saved transaction, ledger, cash balance, bank balance, audit history and screen message after every test.
10. Complete the release identity and live database evidence. Confirm the eight GitHub security alerts separately.

Also (same review): never tell a person to enter a financial transaction again because it is missing from a limited list; a source-code search is not test evidence that every operation in a file is covered; comments avoid absolute claims ("every", "always", "never lost") unless the whole lifecycle was tested.

12. Most important instruction
Think like a business owner, accountant, developer, database administrator, QA lead, auditor and end user before completing any functionality.

Do not wait for the reviewer to identify predictable scenarios.

Whenever an issue is identified, investigate the root cause and check whether the same issue exists in other modules. Address the complete problem wherever it is within the agreed scope.

Do not introduce unrelated changes without discussing them.

The objective is to deliver a reliable, scalable, maintainable, audit-ready and commercially usable enterprise application.
