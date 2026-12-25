# Screen catalogue

Every page.tsx in the checkout is listed below. Extracted from source, not browser screenshots. Dynamic headings, conditional fields and imported forms require runtime verification. Role columns describe navigation policy; server guards and row scope must be verified separately. Table references include local transitive imports and can therefore be broader than a screen’s direct query.

## /account/password

- Route: `/account/password`
- Source: [src/app/(workspace)/account/password/page.tsx](../../src/app/(workspace)/account/password/page.tsx)
- Access: GROUP_OWNER (navigation default)
- Purpose: See page source and linked modules for redirect or dynamic content.
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): `again`, `current`, `next`
- Direct guard calls: requireUser()
- Direct action imports: `@/lib/password-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Money in bank and cash

- Route: `/accounting/account-balances`
- Source: [src/app/(workspace)/accounting/account-balances/page.tsx](../../src/app/(workspace)/accounting/account-balances/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT, AUDITOR
- Purpose: Where the money is and how it moved
- Static headings: Account Balances & Money Flow; Account Summary
- Named form controls (including imported UI): None detected statically
- Direct guard calls: requireAccess("reports")
- Direct action imports: None
- Referenced tables (dependency closure): `acct_account_map`, `acct_advance_transactions`, `acct_advances`, `acct_app_users`, `acct_asset_dep_runs`, `acct_asset_depreciation`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_cash_closings`, `acct_cash_deposits`, `acct_change_settlements`, `acct_chart_of_accounts`, `acct_customer_credits`, `acct_customers`, `acct_employees`, `acct_expense_payments`, `acct_expense_shares`, `acct_expenses`, `acct_fixed_assets`, `acct_free_stock`, `acct_funding_agreements`, `acct_funding_transactions`, `acct_gst_payments`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_opening_balance_batches`, `acct_opening_balance_lines`, `acct_opening_stock`, `acct_owner_money`, `acct_party_setoff_lines`, `acct_party_setoffs`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_lines`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_return_lines`, `acct_sales_returns`, `acct_sessions`, `acct_staff_advances`, `acct_stock_damages`, `acct_stock_finds`, `acct_stock_movements`, `acct_supplier_refunds`, `acct_supplier_returns`, `acct_suppliers`, `acct_tax_challans`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Account mapping

- Route: `/accounting/account-mapping`
- Source: [src/app/(workspace)/accounting/account-mapping/page.tsx](../../src/app/(workspace)/accounting/account-mapping/page.tsx)
- Access: GROUP_OWNER (navigation default)
- Purpose: Which account each kind of entry is posted to
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): None detected statically
- Direct guard calls: requireGroupOwner()
- Direct action imports: `@/lib/account-map-actions`
- Referenced tables (dependency closure): `acct_account_map`, `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_chart_of_accounts`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Advances and deposits

- Route: `/accounting/advances-deposits`
- Source: [src/app/(workspace)/accounting/advances-deposits/page.tsx](../../src/app/(workspace)/accounting/advances-deposits/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: Money paid in advance or as deposit
- Static headings: Advance & Deposit Register; Advances & Refundable Deposits
- Named form controls (including imported UI): `advance_date`, `advance_id`, `advance_type`, `allocation_level`, `amount`, `branch_id`, `description`, `division_id`, `funding_party_id`, `payment_account`, `payment_method`, `payment_reference`, `payment_source`, `reason`, `recipient_name`, `remarks`
- Direct guard calls: requireAccess("expenses")
- Direct action imports: `@/lib/advance-actions`
- Referenced tables (dependency closure): `acct_accounting_periods`, `acct_advance_transactions`, `acct_advances`, `acct_app_users`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_cash_closings`, `acct_cash_deposits`, `acct_change_settlements`, `acct_customer_credits`, `acct_divisions`, `acct_document_sequences`, `acct_employees`, `acct_expense_payments`, `acct_expenses`, `acct_financial_years`, `acct_fixed_assets`, `acct_funding_parties`, `acct_funding_transactions`, `acct_gst_payments`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_post_sequences`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_owner_money`, `acct_purchase_headers`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_returns`, `acct_sessions`, `acct_staff_advances`, `acct_stock_movements`, `acct_supplier_refunds`, `acct_tax_challans`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Assistant drafts to approve

- Route: `/accounting/ai-drafts`
- Source: [src/app/(workspace)/accounting/ai-drafts/page.tsx](../../src/app/(workspace)/accounting/ai-drafts/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: Work the assistant prepared from a chat, a photo or a staff WhatsApp message, waiting for your approval
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): `id`
- Direct guard calls: requireAccess("ai_work")
- Direct action imports: `@/lib/ai/draft-actions`
- Referenced tables (dependency closure): `acct_accounting_periods`, `acct_advance_transactions`, `acct_ai_drafts`, `acct_app_users`, `acct_approval_handouts`, `acct_approval_items`, `acct_approval_requests`, `acct_attendance`, `acct_audit_events`, `acct_bank_accounts`, `acct_bill_terms`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_cash_closings`, `acct_cash_deposits`, `acct_cash_note_log`, `acct_change_settlements`, `acct_chart_of_accounts`, `acct_coupons`, `acct_customer_credits`, `acct_customers`, `acct_divisions`, `acct_document_sequences`, `acct_employee_pay_history`, `acct_employees`, `acct_expense_payments`, `acct_expense_shares`, `acct_expenses`, `acct_financial_years`, `acct_fixed_assets`, `acct_funding_agreements`, `acct_funding_parties`, `acct_funding_transactions`, `acct_gst_payments`, `acct_inventory_locations`, `acct_invoice_shares`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_post_sequences`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_online_orders`, `acct_operation_keys`, `acct_owner_accounts`, `acct_owner_money`, `acct_party_setoff_lines`, `acct_party_setoffs`, `acct_pay_components`, `acct_payslips`, `acct_product_variants`, `acct_products`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_order_lines`, `acct_purchase_orders`, `acct_purchase_payments`, `acct_salary_payments`, `acct_sale_rewards`, `acct_sales_headers`, `acct_sales_lines`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_return_lines`, `acct_sales_returns`, `acct_scheduled_payments`, `acct_selling_prices`, `acct_serials`, `acct_sessions`, `acct_staff_advance_recoveries`, `acct_staff_advances`, `acct_staff_postings`, `acct_staff_requests`, `acct_staff_shift_moves`, `acct_statutory_remittances`, `acct_stock_batches`, `acct_stock_drafts`, `acct_stock_movements`, `acct_stock_transfer_lines`, `acct_stock_transfers`, `acct_supplier_refunds`, `acct_supplier_returns`, `acct_suppliers`, `acct_tax_challans`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Items on approval

- Route: `/accounting/approval-items`
- Source: [src/app/(workspace)/accounting/approval-items/page.tsx](../../src/app/(workspace)/accounting/approval-items/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT, CASHIER, DIVISION_MANAGER
- Purpose: Customer takes items home to try, pays only for what they keep
- Static headings: Earlier results; Hand out items; Items on approval
- Named form controls (including imported UI): `customer_name`, `customer_phone`, `expected_back`, `handed_date`, `item_id`, `location`, `location_id`, `outcome`, `q`, `quantity`, `remarks`
- Direct guard calls: requireAccess("approval_items")
- Direct action imports: `@/lib/approval-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_approval_handouts`, `acct_approval_items`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_customers`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_product_variants`, `acct_products`, `acct_sales_headers`, `acct_sales_payments`, `acct_sessions`, `acct_stock_batches`, `acct_stock_damages`, `acct_stock_movements`, `acct_suppliers`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Approvals

- Route: `/accounting/approvals`
- Source: [src/app/(workspace)/accounting/approvals/page.tsx](../../src/app/(workspace)/accounting/approvals/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT, CASHIER, DIVISION_MANAGER
- Purpose: Entries above a limit waiting for a check or a final approval
- Static headings: Approvals; Everything else (open ones on this page, then the latest 100 finished)
- Named form controls (including imported UI): `id`, `note`, `reason`
- Direct guard calls: requireAccess("approval_requests")
- Direct action imports: `@/lib/approval-request-actions`
- Referenced tables (dependency closure): `acct_advance_transactions`, `acct_app_users`, `acct_approval_requests`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_cash_closings`, `acct_cash_deposits`, `acct_cash_note_log`, `acct_change_settlements`, `acct_chart_of_accounts`, `acct_customer_credits`, `acct_customers`, `acct_divisions`, `acct_document_sequences`, `acct_employees`, `acct_expense_payments`, `acct_expenses`, `acct_fixed_assets`, `acct_funding_agreements`, `acct_funding_parties`, `acct_funding_transactions`, `acct_gst_payments`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_operation_keys`, `acct_owner_accounts`, `acct_owner_money`, `acct_product_variants`, `acct_products`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_lines`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_return_lines`, `acct_sales_returns`, `acct_scheduled_payments`, `acct_sessions`, `acct_staff_advances`, `acct_stock_movements`, `acct_stock_transfers`, `acct_supplier_refunds`, `acct_supplier_returns`, `acct_suppliers`, `acct_tax_challans`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Assistant

- Route: `/accounting/assistant`
- Source: [src/app/(workspace)/accounting/assistant/page.tsx](../../src/app/(workspace)/accounting/assistant/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT, AUDITOR
- Purpose: Ask about sales, stock, profit and dues, or have it prepare a bill, a purchase from a photo, a reorder, an advance or pay slips
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): `question`
- Direct guard calls: requireAccess("reports")
- Direct action imports: None
- Referenced tables (dependency closure): `acct_account_map`, `acct_advance_transactions`, `acct_ai_drafts`, `acct_ai_request_actions`, `acct_ai_requests`, `acct_app_users`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_chart_of_accounts`, `acct_customer_credits`, `acct_customers`, `acct_divisions`, `acct_employees`, `acct_expense_payments`, `acct_funding_parties`, `acct_funding_transactions`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_letter_templates`, `acct_opening_balance_batches`, `acct_opening_balance_lines`, `acct_opening_investor_bank_balances`, `acct_product_categories`, `acct_product_variants`, `acct_products`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_lines`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_returns`, `acct_selling_prices`, `acct_sessions`, `acct_stock_movements`, `acct_stock_transfers`, `acct_supplier_refunds`, `acct_supplier_returns`, `acct_suppliers`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Attendance register

- Route: `/accounting/attendance`
- Source: [src/app/(workspace)/accounting/attendance/page.tsx](../../src/app/(workspace)/accounting/attendance/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: IN and OUT from WhatsApp, days present, leave and weekly off
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): `employee_id`, `in_time`, `month`, `note`, `out_time`, `status`, `weekday`, `work_date`
- Direct guard calls: requireAccess("salary")
- Direct action imports: `@/lib/attendance-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_attendance`, `acct_attendance_unmatched`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_employees`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Change history

- Route: `/accounting/audit/changes`
- Source: [src/app/(workspace)/accounting/audit/changes/page.tsx](../../src/app/(workspace)/accounting/audit/changes/page.tsx)
- Access: GROUP_OWNER, AUDITOR
- Purpose: Who did what, and when
- Static headings: Change history
- Named form controls (including imported UI): `from`, `to`, `what`, `who`
- Direct guard calls: requireAccess("audit_view")
- Direct action imports: None
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Download for the auditor

- Route: `/accounting/audit/export`
- Source: [src/app/(workspace)/accounting/audit/export/page.tsx](../../src/app/(workspace)/accounting/audit/export/page.tsx)
- Access: GROUP_OWNER, AUDITOR
- Purpose: Excel and Tally files of the books
- Static headings: Download for the auditor; Excel; Tally
- Named form controls (including imported UI): `format`, `from`, `to`
- Direct guard calls: requireAccess("audit_view")
- Direct action imports: None
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_financial_years`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Every ledger line

- Route: `/accounting/audit/ledger`
- Source: [src/app/(workspace)/accounting/audit/ledger/page.tsx](../../src/app/(workspace)/accounting/audit/ledger/page.tsx)
- Access: GROUP_OWNER, AUDITOR
- Purpose: Search every posted entry by date, account or words (view only)
- Static headings: Every ledger line
- Named form controls (including imported UI): `account`, `from`, `q`, `source`, `to`
- Direct guard calls: requireAccess("audit_view")
- Direct action imports: None
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_chart_of_accounts`, `acct_financial_years`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_legal_businesses`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Auditor adjustments

- Route: `/accounting/auditor-adjustments`
- Source: [src/app/(workspace)/accounting/auditor-adjustments/page.tsx](../../src/app/(workspace)/accounting/auditor-adjustments/page.tsx)
- Access: GROUP_OWNER (navigation default)
- Purpose: Record a change your auditor asked for, as its own dated entry
- Static headings: Auditor adjustments; Earlier adjustments; Lines
- Named form controls (including imported UI): `adj_branch`, `adj_division`, `entry_date`, `reason`
- Direct guard calls: requireGroupOwner()
- Direct action imports: `@/lib/auditor-adjustment-actions`
- Referenced tables (dependency closure): `acct_account_map`, `acct_accounting_periods`, `acct_advance_transactions`, `acct_advances`, `acct_app_users`, `acct_asset_dep_runs`, `acct_asset_depreciation`, `acct_audit_events`, `acct_auditor_adjustments`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_cash_closings`, `acct_cash_deposits`, `acct_change_settlements`, `acct_chart_of_accounts`, `acct_customer_credits`, `acct_customers`, `acct_divisions`, `acct_employees`, `acct_expense_payments`, `acct_expense_shares`, `acct_expenses`, `acct_financial_years`, `acct_fixed_assets`, `acct_free_stock`, `acct_funding_agreements`, `acct_funding_transactions`, `acct_gst_payments`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_post_sequences`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_opening_balance_batches`, `acct_opening_balance_lines`, `acct_opening_stock`, `acct_owner_money`, `acct_party_setoff_lines`, `acct_party_setoffs`, `acct_product_variants`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_lines`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_return_lines`, `acct_sales_returns`, `acct_sessions`, `acct_staff_advances`, `acct_stock_damages`, `acct_stock_finds`, `acct_stock_movements`, `acct_supplier_refunds`, `acct_supplier_returns`, `acct_suppliers`, `acct_tax_challans`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Backup

- Route: `/accounting/backup`
- Source: [src/app/(workspace)/accounting/backup/page.tsx](../../src/app/(workspace)/accounting/backup/page.tsx)
- Access: GROUP_OWNER (navigation default)
- Purpose: Download a full copy of your accounting data
- Static headings: Backup; Documents and photos; If you ever need to restore
- Named form controls (including imported UI): None detected statically
- Direct guard calls: requireGroupOwner()
- Direct action imports: None
- Referenced tables (dependency closure): `acct_app_users`, `acct_asset_depreciation`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_financial_scenarios`, `acct_fixed_assets`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_login_attempts`, `acct_login_challenges`, `acct_offer_products`, `acct_offers`, `acct_online_order_lines`, `acct_online_orders`, `acct_party_setoff_lines`, `acct_party_setoffs`, `acct_purchase_order_lines`, `acct_purchase_orders`, `acct_sales_headers`, `acct_scenario_assumptions`, `acct_sessions`, `acct_shop_customers`, `acct_shop_email_verifications`, `acct_shop_password_resets`, `acct_shop_sessions`, `acct_staff_advance_recoveries`, `acct_staff_advances`, `acct_statutory_logins`, `acct_stock_movements`, `acct_user_access`, `acct_user_backup_codes`, `acct_user_permissions`, `acct_user_scopes`, `acct_user_totp`, `acct_wa_delivery`, `acct_wa_status_log`, `acct_whatsapp_inbox`, `acct_whatsapp_inbox_history`

## Bank accounts

- Route: `/accounting/bank-accounts`
- Source: [src/app/(workspace)/accounting/bank-accounts/page.tsx](../../src/app/(workspace)/accounting/bank-accounts/page.tsx)
- Access: GROUP_OWNER (navigation default)
- Purpose: Add Bank Account; Bank Account Management; Registered Accounts
- Static headings: Add Bank Account; Bank Account Management; Registered Accounts
- Named form controls (including imported UI): `account_holder_name`, `account_label`, `account_number`, `account_type`, `bank_account_id`, `bank_name`, `branch_name`, `can_receive`, `can_send`, `decision`, `evidence_id`, `file`, `funding_party_id`, `gl_account_id`, `ifsc_code`, `notes`, `ownership_type`, `return_to`, `verification_notes`
- Direct guard calls: requireGroupOwner()
- Direct action imports: `@/lib/bank-account-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_bank_accounts`, `acct_bank_evidence`, `acct_bank_verifications`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_chart_of_accounts`, `acct_funding_parties`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Monthly bank pack

- Route: `/accounting/bank-pack`
- Source: [src/app/(workspace)/accounting/bank-pack/page.tsx](../../src/app/(workspace)/accounting/bank-pack/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT, AUDITOR
- Purpose: Each month for the overdraft: sales, purchases, stock at cost, profit, balance sheet, drawing power; saved versions to print, email or WhatsApp
- Static headings: What the business has; What the business owes, and capital
- Named form controls (including imported UI): `bank_debtor_days`, `bank_debtor_margin_pct`, `bank_od_limit`, `bank_stock_margin_pct`, `month`, `note`, `od_used`, `pack`, `to`
- Direct guard calls: requireAccess("reports")
- Direct action imports: `@/lib/bank-pack-actions`
- Referenced tables (dependency closure): `acct_account_map`, `acct_advance_transactions`, `acct_app_users`, `acct_audit_events`, `acct_bank_accounts`, `acct_bank_packs`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_chart_of_accounts`, `acct_divisions`, `acct_expense_payments`, `acct_funding_transactions`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_legal_businesses`, `acct_opening_balance_batches`, `acct_opening_balance_lines`, `acct_opening_investor_bank_balances`, `acct_purchase_headers`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Match with bank statement

- Route: `/accounting/bank-reconcile`
- Source: [src/app/(workspace)/accounting/bank-reconcile/page.tsx](../../src/app/(workspace)/accounting/bank-reconcile/page.tsx)
- Access: GROUP_OWNER (navigation default)
- Purpose: Opening balance, then tick each entry seen on the bank statement
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): `bank`, `bank_balance`, `finish`, `from`, `none_seen`, `shown_json`, `ticked_json`, `to`
- Direct guard calls: requireGroupOwner()
- Direct action imports: None
- Referenced tables (dependency closure): `acct_accounting_periods`, `acct_app_users`, `acct_audit_events`, `acct_bank_accounts`, `acct_bank_reconcile_checks`, `acct_bank_reconcile_ticks`, `acct_bank_statement_lines`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_customer_credits`, `acct_customers`, `acct_financial_years`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_post_sequences`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_sales_headers`, `acct_sales_payments`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Bank project report

- Route: `/accounting/bank-report`
- Source: [src/app/(workspace)/accounting/bank-report/page.tsx](../../src/app/(workspace)/accounting/bank-report/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT, AUDITOR
- Purpose: Project report (DPR) and CMA for a bank loan: past from the books, future as projections
- Static headings: Balance sheet (CMA Form III); Cash flow (CMA Form VI, funds flow); Cost of the project and how it is paid for; Expansion plan in figures; Loan repayment; Part A: The project; Part B: Figures; Profit statement (CMA Form II, operating statement); Project at a glance; Ratios the bank checks; Working capital assessment (CMA Forms IV and V)
- Named form controls (including imported UI): `creditor_days`, `debtor_days`, `depreciation`, `exp_costs`, `exp_partner`, `exp_sales`, `exp_setup`, `exp_stock`, `expense_growth`, `fac_capex`, `fac_costs`, `fac_margin`, `fac_sales`, `fac_start`, `first_year_sales`, `gross_margin`, `id`, `loan_amount`, `loan_kind`, `monthly_running_costs`, `moratorium_months`, `od_use`, `own_money`, `project_sales`, `purpose`, `rate`, `reset`, `sales_growth`, `starts_on`, `stock_days`, `tax`, `tenure_months`, `title`, `undo`, `years`
- Direct guard calls: requireAccess("reports")
- Direct action imports: `@/lib/bank-report-actions`
- Referenced tables (dependency closure): `acct_account_map`, `acct_app_users`, `acct_audit_events`, `acct_bank_reports`, `acct_branches`, `acct_business_documents`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_chart_of_accounts`, `acct_customers`, `acct_divisions`, `acct_employees`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_legal_businesses`, `acct_positions`, `acct_products`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Bank statement check

- Route: `/accounting/bank-statement`
- Source: [src/app/(workspace)/accounting/bank-statement/page.tsx](../../src/app/(workspace)/accounting/bank-statement/page.tsx)
- Access: GROUP_OWNER (navigation default)
- Purpose: Upload your bank file and match it with the books
- Static headings: 1. Choose the bank account; 2. Upload the statement; 3. Result; Bank statement check; Ignored lines; In the bank, not in your books; In your books, not in the bank
- Named form controls (including imported UI): `bank_account_id`, `file`, `line_id`, `note`, `pasted`, `undo`
- Direct guard calls: requireGroupOwner()
- Direct action imports: `@/lib/bank-statement-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_bank_accounts`, `acct_bank_statement_lines`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Bill terms

- Route: `/accounting/bill-terms`
- Source: [src/app/(workspace)/accounting/bill-terms/page.tsx](../../src/app/(workspace)/accounting/bill-terms/page.tsx)
- Access: GROUP_OWNER (navigation default)
- Purpose: Terms and conditions printed on every bill
- Static headings: Bill terms and conditions; How it prints; On estimates
- Named form controls (including imported UI): `body`, `estimate_body`, `reset`
- Direct guard calls: requireGroupOwner()
- Direct action imports: `@/lib/bill-terms-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_bill_terms`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Cancel one against the other

- Route: `/accounting/both-sides/[supplierId]`
- Source: [src/app/(workspace)/accounting/both-sides/[supplierId]/page.tsx](../../src/app/(workspace)/accounting/both-sides/[supplierId]/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: Cancel one against the other; Set-offs
- Static headings: Cancel one against the other; Set-offs
- Named form controls (including imported UI): `amount`, `note`, `reason`, `setoff_date`, `setoff_id`, `supplier_id`
- Direct guard calls: requireAccess("both_sides")
- Direct action imports: `@/lib/party-actions`
- Referenced tables (dependency closure): `acct_accounting_periods`, `acct_app_users`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_customer_credits`, `acct_customers`, `acct_financial_years`, `acct_funding_parties`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_post_sequences`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_party_setoff_lines`, `acct_party_setoffs`, `acct_product_variants`, `acct_products`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_returns`, `acct_sessions`, `acct_stock_movements`, `acct_stock_transfers`, `acct_supplier_refunds`, `acct_supplier_returns`, `acct_suppliers`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Both sides (customer and supplier)

- Route: `/accounting/both-sides`
- Source: [src/app/(workspace)/accounting/both-sides/page.tsx](../../src/app/(workspace)/accounting/both-sides/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: People who buy from us and sell to us: link them and set off
- Static headings: Automatic set-off; Both sides; Link a supplier and a customer; Looks like the same person; Not in the other list yet?; People who are both
- Named form controls (including imported UI): `auto`, `customer_id`, `supplier_id`
- Direct guard calls: requireAccess("both_sides")
- Direct action imports: `@/lib/party-actions`
- Referenced tables (dependency closure): `acct_accounting_periods`, `acct_app_users`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_customer_credits`, `acct_customers`, `acct_financial_years`, `acct_funding_parties`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_post_sequences`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_party_setoff_lines`, `acct_party_setoffs`, `acct_product_variants`, `acct_products`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_returns`, `acct_sessions`, `acct_stock_movements`, `acct_stock_transfers`, `acct_supplier_refunds`, `acct_supplier_returns`, `acct_suppliers`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## /accounting/branch-inventory

- Route: `/accounting/branch-inventory`
- Source: [src/app/(workspace)/accounting/branch-inventory/page.tsx](../../src/app/(workspace)/accounting/branch-inventory/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT, DIVISION_MANAGER
- Purpose: See page source and linked modules for redirect or dynamic content.
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): None detected statically
- Direct guard calls: Inspect page dependencies / layout
- Direct action imports: None
- Referenced tables (dependency closure): None detected

## Brand and modules

- Route: `/accounting/brand`
- Source: [src/app/(workspace)/accounting/brand/page.tsx](../../src/app/(workspace)/accounting/brand/page.tsx)
- Access: GROUP_OWNER (navigation default)
- Purpose: Name, logo, phone and words printed on bills and the website; parts of the app in use
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): `doc_business_code`, `shop_nav_links`
- Direct guard calls: requireGroupOwner()
- Direct action imports: `@/lib/brand-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## /accounting/budgets/entries

- Route: `/accounting/budgets/entries`
- Source: [src/app/(workspace)/accounting/budgets/entries/page.tsx](../../src/app/(workspace)/accounting/budgets/entries/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT, AUDITOR
- Purpose: See page source and linked modules for redirect or dynamic content.
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): None detected statically
- Direct guard calls: requireAccess("reports")
- Direct action imports: None
- Referenced tables (dependency closure): `acct_account_map`, `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_chart_of_accounts`, `acct_divisions`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_legal_businesses`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Budget against actual

- Route: `/accounting/budgets`
- Source: [src/app/(workspace)/accounting/budgets/page.tsx](../../src/app/(workspace)/accounting/budgets/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT, AUDITOR
- Purpose: Monthly targets and spending limits per branch
- Static headings: Budget against actual
- Named form controls (including imported UI): `exp_group`, `month`, `own_budgets`, `sales_group`
- Direct guard calls: requireAccess("reports")
- Direct action imports: `@/lib/budget-actions`
- Referenced tables (dependency closure): `acct_account_map`, `acct_advance_transactions`, `acct_app_users`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_budgets`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_chart_of_accounts`, `acct_divisions`, `acct_expense_payments`, `acct_funding_transactions`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_legal_businesses`, `acct_opening_balance_batches`, `acct_opening_balance_lines`, `acct_opening_investor_bank_balances`, `acct_place_budgets`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Cash accounts

- Route: `/accounting/cash-accounts`
- Source: [src/app/(workspace)/accounting/cash-accounts/page.tsx](../../src/app/(workspace)/accounting/cash-accounts/page.tsx)
- Access: GROUP_OWNER (navigation default)
- Purpose: Add a cash drawer; Cash Account Register; Cash drawers
- Static headings: Add a cash drawer; Cash Account Register; Cash drawers
- Named form controls (including imported UI): `cash_name`, `cash_type`, `custodian_name`, `ledger`, `notes`, `where`
- Direct guard calls: requireGroupOwner()
- Direct action imports: `@/lib/cash-account-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_chart_of_accounts`, `acct_divisions`, `acct_document_sequences`, `acct_inventory_locations`, `acct_journal_lines`, `acct_legal_businesses`, `acct_purchase_headers`, `acct_sales_headers`, `acct_sales_returns`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Close the day (cash count)

- Route: `/accounting/cash-closing`
- Source: [src/app/(workspace)/accounting/cash-closing/page.tsx](../../src/app/(workspace)/accounting/cash-closing/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT, CASHIER, DIVISION_MANAGER
- Purpose: Count the cash drawer and compare with what the system expects
- Static headings: Close the day (cash count); Does the drawer match the books?; Earlier closings; Notes that should be in the drawer (amounts in ₹)
- Named form controls (including imported UI): `account`, `cash_account_id`, `closing_date`, `counted`, `date`, `denominations`, `note`, `opening`, `taken_out`, `taken_to`, `undo_books`
- Direct guard calls: requireAccess("cash_closing")
- Direct action imports: `@/lib/cash-closing-actions`
- Referenced tables (dependency closure): `acct_account_map`, `acct_accounting_periods`, `acct_advance_transactions`, `acct_app_users`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_cash_closings`, `acct_cash_deposits`, `acct_cash_note_log`, `acct_change_settlements`, `acct_chart_of_accounts`, `acct_customer_credits`, `acct_divisions`, `acct_employees`, `acct_expense_payments`, `acct_expenses`, `acct_financial_years`, `acct_fixed_assets`, `acct_funding_transactions`, `acct_gst_payments`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_post_sequences`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_opening_balance_batches`, `acct_opening_balance_lines`, `acct_opening_investor_bank_balances`, `acct_owner_accounts`, `acct_owner_money`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sessions`, `acct_staff_advances`, `acct_stock_movements`, `acct_supplier_refunds`, `acct_tax_challans`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Deposit cash to bank

- Route: `/accounting/cash-deposit`
- Source: [src/app/(workspace)/accounting/cash-deposit/page.tsx](../../src/app/(workspace)/accounting/cash-deposit/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT, CASHIER, DIVISION_MANAGER
- Purpose: Cash from a drawer to the bank, any time of the day; the drawer expects that much less
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): `amount`, `bank_account_id`, `cash_account_id`, `deposit_date`, `deposit_id`, `note`, `reason`, `reference`, `submit_token`
- Direct guard calls: requireAccess("cash_closing")
- Direct action imports: `@/lib/cash-deposit-actions`
- Referenced tables (dependency closure): `acct_accounting_periods`, `acct_advance_transactions`, `acct_app_users`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_cash_closings`, `acct_cash_deposits`, `acct_change_settlements`, `acct_customer_credits`, `acct_employees`, `acct_expense_payments`, `acct_expenses`, `acct_financial_years`, `acct_fixed_assets`, `acct_funding_transactions`, `acct_gst_payments`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_post_sequences`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_operation_keys`, `acct_owner_money`, `acct_product_variants`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sessions`, `acct_staff_advances`, `acct_stock_movements`, `acct_supplier_refunds`, `acct_suppliers`, `acct_tax_challans`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Where the money went

- Route: `/accounting/cash-flow`
- Source: [src/app/(workspace)/accounting/cash-flow/page.tsx](../../src/app/(workspace)/accounting/cash-flow/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT, AUDITOR
- Purpose: Money in and out of cash and bank, and what is left
- Static headings: Where it is now; Where the money went
- Named form controls (including imported UI): `from`, `to`
- Direct guard calls: requireAccess("reports")
- Direct action imports: None
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_chart_of_accounts`, `acct_financial_years`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_legal_businesses`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Add photos and videos

- Route: `/accounting/catalogue/[id]`
- Source: [src/app/(workspace)/accounting/catalogue/[id]/page.tsx](../../src/app/(workspace)/accounting/catalogue/[id]/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: Add photos and videos; Message for WhatsApp or Instagram; Online details; Sizes, colours and stock
- Static headings: Add photos and videos; Message for WhatsApp or Instagram; Online details; Sizes, colours and stock
- Named form controls (including imported UI): `care_text`, `description`, `highlights`, `media_id`, `product_id`, `size_guide`
- Direct guard calls: requireAccess("products")
- Direct action imports: `@/lib/shop-actions`, `@/lib/catalogue-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_product_media`, `acct_product_variants`, `acct_products`, `acct_sales_headers`, `acct_sessions`, `acct_stock_events`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## /accounting/catalogue/broadcast/[id]

- Route: `/accounting/catalogue/broadcast/[id]`
- Source: [src/app/(workspace)/accounting/catalogue/broadcast/[id]/page.tsx](../../src/app/(workspace)/accounting/catalogue/broadcast/[id]/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: See page source and linked modules for redirect or dynamic content.
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): None detected statically
- Direct guard calls: requireGroupOwner()
- Direct action imports: None
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_customers`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_product_media`, `acct_products`, `acct_sales_headers`, `acct_sessions`, `acct_stock_events`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`, `acct_wa_broadcast_recipients`, `acct_wa_broadcasts`, `acct_wa_delivery`, `acct_whatsapp_inbox`

## Send new stock on WhatsApp

- Route: `/accounting/catalogue/broadcast`
- Source: [src/app/(workspace)/accounting/catalogue/broadcast/page.tsx](../../src/app/(workspace)/accounting/catalogue/broadcast/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: Automatic messages to customers who agreed
- Static headings: 1. Send a test to your own number; 2. Send to everyone on the list; Earlier sends; Send new stock on WhatsApp (automatic)
- Named form controls (including imported UI): `confirm`, `count`, `events`, `mode`, `phone`
- Direct guard calls: requireGroupOwner()
- Direct action imports: `@/lib/broadcast-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_customers`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_product_media`, `acct_products`, `acct_sales_headers`, `acct_sessions`, `acct_stock_events`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`, `acct_wa_broadcast_recipients`, `acct_wa_broadcasts`, `acct_wa_delivery`, `acct_whatsapp_inbox`

## /accounting/catalogue/instagram

- Route: `/accounting/catalogue/instagram`
- Source: [src/app/(workspace)/accounting/catalogue/instagram/page.tsx](../../src/app/(workspace)/accounting/catalogue/instagram/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: See page source and linked modules for redirect or dynamic content.
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): None detected statically
- Direct guard calls: requireAccess("products")
- Direct action imports: None
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_instagram_posts`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_product_media`, `acct_product_variants`, `acct_products`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## New stock arrivals

- Route: `/accounting/catalogue/new-stock`
- Source: [src/app/(workspace)/accounting/catalogue/new-stock/page.tsx](../../src/app/(workspace)/accounting/catalogue/new-stock/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: Newly received stock, ready to announce
- Static headings: New stock arrivals
- Named form controls (including imported UI): `event_ids`, `status`
- Direct guard calls: requireAccess("products")
- Direct action imports: `@/lib/catalogue-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_divisions`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_product_media`, `acct_product_variants`, `acct_products`, `acct_sales_headers`, `acct_sessions`, `acct_stock_events`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Photos and videos

- Route: `/accounting/catalogue`
- Source: [src/app/(workspace)/accounting/catalogue/page.tsx](../../src/app/(workspace)/accounting/catalogue/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: Photos and videos of every product; switch products on for the shop
- Static headings: Catalogue
- Named form controls (including imported UI): `mode`, `q`, `view`, `whatsapp`
- Direct guard calls: requireAccess("products")
- Direct action imports: `@/lib/shop-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_divisions`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_offer_products`, `acct_offers`, `acct_online_order_lines`, `acct_online_orders`, `acct_product_media`, `acct_product_variants`, `acct_products`, `acct_sales_headers`, `acct_selling_prices`, `acct_sessions`, `acct_stock_movements`, `acct_stock_transfer_lines`, `acct_stock_transfers`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Add photos

- Route: `/accounting/catalogue/photos`
- Source: [src/app/(workspace)/accounting/catalogue/photos/page.tsx](../../src/app/(workspace)/accounting/catalogue/photos/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: Add photos
- Static headings: Add photos
- Named form controls (including imported UI): None detected statically
- Direct guard calls: requireAccess("products")
- Direct action imports: None
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_product_media`, `acct_products`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Website prices

- Route: `/accounting/catalogue/prices`
- Source: [src/app/(workspace)/accounting/catalogue/prices/page.tsx](../../src/app/(workspace)/accounting/catalogue/prices/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: Price shown on the online shop, per size and colour
- Static headings: Shop prices
- Named form controls (including imported UI): None detected statically
- Direct guard calls: requireAccess("products")
- Direct action imports: `@/lib/shop-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_offer_products`, `acct_offers`, `acct_online_order_lines`, `acct_online_orders`, `acct_product_media`, `acct_product_variants`, `acct_products`, `acct_sales_headers`, `acct_selling_prices`, `acct_sessions`, `acct_stock_movements`, `acct_stock_transfer_lines`, `acct_stock_transfers`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Music for reels

- Route: `/accounting/catalogue/reels/music`
- Source: [src/app/(workspace)/accounting/catalogue/reels/music/page.tsx](../../src/app/(workspace)/accounting/catalogue/reels/music/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: Songs to use in product reels
- Static headings: Add a song; Music for reels
- Named form controls (including imported UI): `file`, `id`, `licence`, `name`
- Direct guard calls: requireAccess("products")
- Direct action imports: `@/lib/reel-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_reel_tracks`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## /accounting/catalogue/reels

- Route: `/accounting/catalogue/reels`
- Source: [src/app/(workspace)/accounting/catalogue/reels/page.tsx](../../src/app/(workspace)/accounting/catalogue/reels/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: See page source and linked modules for redirect or dynamic content.
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): `fit`
- Direct guard calls: requireAccess("products")
- Direct action imports: None
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_offer_products`, `acct_offers`, `acct_online_order_lines`, `acct_online_orders`, `acct_product_media`, `acct_product_variants`, `acct_products`, `acct_reel_tracks`, `acct_sales_headers`, `acct_selling_prices`, `acct_sessions`, `acct_stock_movements`, `acct_stock_transfer_lines`, `acct_stock_transfers`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Tell customers about new stock

- Route: `/accounting/catalogue/share`
- Source: [src/app/(workspace)/accounting/catalogue/share/page.tsx](../../src/app/(workspace)/accounting/catalogue/share/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: Ready messages and photos to share
- Static headings: Tell customers about new stock
- Named form controls (including imported UI): None detected statically
- Direct guard calls: requireAccess("customers")
- Direct action imports: None
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_customer_messages`, `acct_customers`, `acct_divisions`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_product_variants`, `acct_products`, `acct_sales_headers`, `acct_sessions`, `acct_stock_events`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Chart of accounts

- Route: `/accounting/chart-of-accounts`
- Source: [src/app/(workspace)/accounting/chart-of-accounts/page.tsx](../../src/app/(workspace)/accounting/chart-of-accounts/page.tsx)
- Access: GROUP_OWNER (navigation default)
- Purpose: The list of accounts
- Static headings: Chart of Accounts; Create Ledger Account; Ledger Accounts
- Named form controls (including imported UI): `account_id`, `account_name`, `account_subtype`, `account_type`, `description`, `q`, `requires_branch`, `requires_division`, `status`, `target_status`, `type`
- Direct guard calls: requireGroupOwner()
- Direct action imports: `@/lib/chart-of-accounts-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_chart_of_accounts`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## WhatsApp message log

- Route: `/accounting/chatbot/log`
- Source: [src/app/(workspace)/accounting/chatbot/log/page.tsx](../../src/app/(workspace)/accounting/chatbot/log/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT, CASHIER
- Purpose: Where each bill or photo message stopped
- Static headings: WhatsApp connection; WhatsApp message log
- Named form controls (including imported UI): `waba_id`
- Direct guard calls: requireAccess("online_orders")
- Direct action imports: `@/lib/bot/wa-connection-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`, `acct_wa_broadcast_recipients`, `acct_wa_broadcasts`, `acct_wa_delivery`, `acct_wa_status_log`

## WhatsApp chatbot

- Route: `/accounting/chatbot`
- Source: [src/app/(workspace)/accounting/chatbot/page.tsx](../../src/app/(workspace)/accounting/chatbot/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT, CASHIER
- Purpose: Quick answers, chats that need a person
- Static headings: New-stock messages to customers (automatic); Questions the bot could not answer; Send bills automatically; Smarter answers (AI); Status; Welcome message with shop details and photos; WhatsApp chatbot
- Named form controls (including imported UI): `ai_answers`, `auto`, `cards_template`, `daily_max`, `details`, `enabled`, `id`, `keywords`, `language`, `owner_numbers`, `photos`, `rate`, `reply`, `template`, `title`, `welcome`
- Direct guard calls: requireAccess("online_orders")
- Direct action imports: `@/lib/broadcast-actions`, `@/lib/bot-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_bot_answers`, `acct_bot_conversations`, `acct_bot_messages`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_customers`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_product_media`, `acct_products`, `acct_sales_headers`, `acct_sessions`, `acct_stock_events`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`, `acct_wa_broadcast_recipients`, `acct_wa_broadcasts`, `acct_wa_delivery`, `acct_whatsapp_inbox`

## Collect dues

- Route: `/accounting/collect-dues`
- Source: [src/app/(workspace)/accounting/collect-dues/page.tsx](../../src/app/(workspace)/accounting/collect-dues/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: Who owes you, with a WhatsApp reminder ready to send with one tap
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): None detected statically
- Direct guard calls: requireAccess("ai_work")
- Direct action imports: None
- Referenced tables (dependency closure): `acct_ai_drafts`, `acct_ai_request_actions`, `acct_app_users`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_customer_credits`, `acct_customers`, `acct_employees`, `acct_funding_parties`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_letter_templates`, `acct_product_variants`, `acct_products`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_returns`, `acct_selling_prices`, `acct_sessions`, `acct_stock_movements`, `acct_stock_transfers`, `acct_supplier_refunds`, `acct_supplier_returns`, `acct_suppliers`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Who owes, and how long

- Route: `/accounting/customer-ageing`
- Source: [src/app/(workspace)/accounting/customer-ageing/page.tsx](../../src/app/(workspace)/accounting/customer-ageing/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT, CASHIER, DIVISION_MANAGER
- Purpose: Unpaid bills by age, with a WhatsApp reminder
- Static headings: Who owes us, and for how long
- Named form controls (including imported UI): None detected statically
- Direct guard calls: requireAccess("customers")
- Direct action imports: None
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_customers`, `acct_funding_parties`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_product_variants`, `acct_products`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_payments`, `acct_sales_returns`, `acct_sessions`, `acct_stock_movements`, `acct_stock_transfers`, `acct_supplier_refunds`, `acct_supplier_returns`, `acct_suppliers`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Bills and payments

- Route: `/accounting/customers/[id]`
- Source: [src/app/(workspace)/accounting/customers/[id]/page.tsx](../../src/app/(workspace)/accounting/customers/[id]/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT, CASHIER, DIVISION_MANAGER
- Purpose: Bills and payments; Customer details; History
- Static headings: Bills and payments; Customer details; History
- Named form controls (including imported UI): `account`, `address`, `amount`, `city`, `credit_limit`, `customer_id`, `customer_type`, `entry_date`, `follow_up_on`, `full_name`, `gstin`, `kind`, `method`, `note`, `notes`, `phone`, `reference`, `source_id`, `target_id`, `whatsapp_opt_in`
- Direct guard calls: requireAccess("customers")
- Direct action imports: `@/lib/customer-actions`, `@/lib/customer-merge-actions`, `@/lib/customer-note-actions`, `@/lib/customer-credit-actions`
- Referenced tables (dependency closure): `acct_advance_transactions`, `acct_app_users`, `acct_approval_handouts`, `acct_approval_items`, `acct_audit_events`, `acct_bank_accounts`, `acct_bot_conversations`, `acct_bot_messages`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_cash_closings`, `acct_cash_deposits`, `acct_change_settlements`, `acct_coupons`, `acct_customer_credits`, `acct_customer_messages`, `acct_customer_notes`, `acct_customers`, `acct_divisions`, `acct_employees`, `acct_expense_payments`, `acct_expenses`, `acct_fixed_assets`, `acct_free_stock`, `acct_funding_parties`, `acct_funding_transactions`, `acct_gst_payments`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_online_orders`, `acct_owner_money`, `acct_product_variants`, `acct_products`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_payments`, `acct_sale_rewards`, `acct_sales_headers`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_returns`, `acct_sessions`, `acct_staff_advances`, `acct_stock_movements`, `acct_stock_transfers`, `acct_supplier_refunds`, `acct_supplier_returns`, `acct_suppliers`, `acct_tax_challans`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## /accounting/customers/import

- Route: `/accounting/customers/import`
- Source: [src/app/(workspace)/accounting/customers/import/page.tsx](../../src/app/(workspace)/accounting/customers/import/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT, CASHIER, DIVISION_MANAGER
- Purpose: See page source and linked modules for redirect or dynamic content.
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): None detected statically
- Direct guard calls: requireGroupOwner()
- Direct action imports: None
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_customers`, `acct_employees`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_product_variants`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_suppliers`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## All customers

- Route: `/accounting/customers`
- Source: [src/app/(workspace)/accounting/customers/page.tsx](../../src/app/(workspace)/accounting/customers/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT, CASHIER, DIVISION_MANAGER
- Purpose: Customer list, history and credit limits
- Static headings: Add a customer; Customers
- Named form controls (including imported UI): `city`, `customer_type`, `full_name`, `phone`, `q`, `view`, `whatsapp_opt_in`
- Direct guard calls: requireAccess("customers")
- Direct action imports: `@/lib/customer-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_customer_credits`, `acct_customers`, `acct_funding_parties`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_product_variants`, `acct_products`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_returns`, `acct_sessions`, `acct_stock_movements`, `acct_stock_transfers`, `acct_supplier_refunds`, `acct_supplier_returns`, `acct_suppliers`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Cut-over check by agreement

- Route: `/accounting/cutover-reconciliation/agreements`
- Source: [src/app/(workspace)/accounting/cutover-reconciliation/agreements/page.tsx](../../src/app/(workspace)/accounting/cutover-reconciliation/agreements/page.tsx)
- Access: GROUP_OWNER (navigation default)
- Purpose: One-time set-up
- Static headings: Agreement Cutover Reconciliation; Agreement Reconciliation; Agreement-Level Cutover Reconciliation; Investor Funding Reconciliation; Reconciliation Interpretation; Unlinked Opening Funding
- Named form controls (including imported UI): None detected statically
- Direct guard calls: requireGroupOwner()
- Direct action imports: None
- Referenced tables (dependency closure): `acct_agreement_funding_policies`, `acct_agreement_versions`, `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_funding_agreements`, `acct_funding_parties`, `acct_funding_transactions`, `acct_inventory_locations`, `acct_journal_entries`, `acct_legal_businesses`, `acct_opening_balance_batches`, `acct_opening_balance_lines`, `acct_opening_funding_details`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Cut-over check

- Route: `/accounting/cutover-reconciliation`
- Source: [src/app/(workspace)/accounting/cutover-reconciliation/page.tsx](../../src/app/(workspace)/accounting/cutover-reconciliation/page.tsx)
- Access: GROUP_OWNER (navigation default)
- Purpose: One-time set-up
- Static headings: Agreement-wise Reconciliation; Consolidated Funding Summary; Historical Cutover Reconciliation; Reconciliation Status
- Named form controls (including imported UI): `cutover`
- Direct guard calls: requireGroupOwner()
- Direct action imports: None
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_funding_agreements`, `acct_funding_parties`, `acct_funding_transactions`, `acct_inventory_locations`, `acct_journal_entries`, `acct_legal_businesses`, `acct_opening_balance_batches`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Sales pipeline

- Route: `/accounting/deals`
- Source: [src/app/(workspace)/accounting/deals/page.tsx](../../src/app/(workspace)/accounting/deals/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT, CASHIER, DIVISION_MANAGER
- Purpose: Bigger or wholesale deals, from enquiry to won
- Static headings: Closed in the last 90 days; Sales pipeline
- Named form controls (including imported UI): `deal_id`, `expected_close`, `expected_value`, `lost_reason`, `note`, `party_name`, `phone`, `title`, `to`
- Direct guard calls: requireAccess("customers")
- Direct action imports: `@/lib/deal-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_customers`, `acct_deals`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## /accounting/documents/[id]

- Route: `/accounting/documents/[id]`
- Source: [src/app/(workspace)/accounting/documents/[id]/page.tsx](../../src/app/(workspace)/accounting/documents/[id]/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT, AUDITOR
- Purpose: See page source and linked modules for redirect or dynamic content.
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): None detected statically
- Direct guard calls: requireAccess("reports")
- Direct action imports: None
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_document_copies`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Printed papers

- Route: `/accounting/documents`
- Source: [src/app/(workspace)/accounting/documents/page.tsx](../../src/app/(workspace)/accounting/documents/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT, AUDITOR
- Purpose: Who printed which bill or voucher, reprints with reasons
- Static headings: Printed papers
- Named form controls (including imported UI): None detected statically
- Direct guard calls: requireAccess("reports")
- Direct action imports: None
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_document_log`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Due to pay

- Route: `/accounting/due-to-pay`
- Source: [src/app/(workspace)/accounting/due-to-pay/page.tsx](../../src/app/(workspace)/accounting/due-to-pay/page.tsx)
- Access: GROUP_OWNER (navigation default)
- Purpose: Payments planned for a later day; pay each on the day
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): `account`, `amount`, `due_date`, `id`, `kind`, `note`, `payment_method`, `payment_source`, `reason`, `submit_token`, `target_id`, `version`
- Direct guard calls: requireUser()
- Direct action imports: `@/lib/scheduled-payment-actions`
- Referenced tables (dependency closure): `acct_advance_transactions`, `acct_app_users`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_cash_closings`, `acct_cash_deposits`, `acct_cash_note_log`, `acct_change_settlements`, `acct_customer_credits`, `acct_divisions`, `acct_employees`, `acct_expense_payments`, `acct_expenses`, `acct_fixed_assets`, `acct_funding_agreements`, `acct_funding_parties`, `acct_funding_transactions`, `acct_gst_payments`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_operation_keys`, `acct_owner_accounts`, `acct_owner_money`, `acct_product_variants`, `acct_products`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_returns`, `acct_scheduled_payments`, `acct_sessions`, `acct_staff_advances`, `acct_stock_movements`, `acct_stock_transfers`, `acct_supplier_refunds`, `acct_supplier_returns`, `acct_suppliers`, `acct_tax_challans`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Add Payment

- Route: `/accounting/expenses/[id]`
- Source: [src/app/(workspace)/accounting/expenses/[id]/page.tsx](../../src/app/(workspace)/accounting/expenses/[id]/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: Add Payment; Payment History
- Static headings: Add Payment; Payment History
- Named form controls (including imported UI): `account_id`, `amount`, `branch_id`, `cash_notes`, `expense_id`, `funding_party_id`, `owner_account_id`, `payment_date`, `payment_id`, `payment_method`, `payment_reference`, `payment_source`, `scheduled_id`, `scheduled_version`, `submit_token`
- Direct guard calls: requireAccess("expenses")
- Direct action imports: `@/lib/expense-payment-actions`, `@/lib/voucher-actions`, `@/lib/expense-branch-actions`
- Referenced tables (dependency closure): `acct_advance_transactions`, `acct_app_users`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_cash_closings`, `acct_cash_deposits`, `acct_cash_note_log`, `acct_change_settlements`, `acct_customer_credits`, `acct_divisions`, `acct_employees`, `acct_expense_payments`, `acct_expenses`, `acct_fixed_assets`, `acct_funding_agreements`, `acct_funding_parties`, `acct_funding_transactions`, `acct_gst_payments`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_operation_keys`, `acct_owner_accounts`, `acct_owner_money`, `acct_product_variants`, `acct_products`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_returns`, `acct_scheduled_payments`, `acct_sessions`, `acct_staff_advances`, `acct_stock_movements`, `acct_stock_transfers`, `acct_supplier_refunds`, `acct_supplier_returns`, `acct_suppliers`, `acct_tax_challans`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`, `acct_vouchers`

## /accounting/expenses/[id]/print

- Route: `/accounting/expenses/[id]/print`
- Source: [src/app/(workspace)/accounting/expenses/[id]/print/page.tsx](../../src/app/(workspace)/accounting/expenses/[id]/print/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: See page source and linked modules for redirect or dynamic content.
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): None detected statically
- Direct guard calls: requireAccess("expenses")
- Direct action imports: None
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_document_copies`, `acct_document_log`, `acct_document_signatures`, `acct_expense_payments`, `acct_expenses`, `acct_funding_parties`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`, `acct_vouchers`

## Expenses

- Route: `/accounting/expenses`
- Source: [src/app/(workspace)/accounting/expenses/page.tsx](../../src/app/(workspace)/accounting/expenses/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: Rent, electricity, transport and other costs
- Static headings: Expense Register; Expenses; New Expense
- Named form controls (including imported UI): `allocation_level`, `amount`, `branch_id`, `cash_notes`, `category`, `description`, `division_id`, `expense_date`, `gst_amount`, `gst_mode`, `gst_rate`, `initial_funding_party_id`, `initial_paid_amount`, `initial_payment_account`, `initial_payment_date`, `initial_payment_method`, `initial_payment_reference`, `initial_payment_source`, `is_setup_cost`, `mode`, `payee_name`, `ref`, `remarks`, `submit_token`, `vendor_gstin`
- Direct guard calls: requireAccess("expenses")
- Direct action imports: `@/lib/expense-actions`
- Referenced tables (dependency closure): `acct_advance_transactions`, `acct_app_users`, `acct_approval_requests`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_cash_closings`, `acct_cash_deposits`, `acct_cash_note_log`, `acct_change_settlements`, `acct_chart_of_accounts`, `acct_customer_credits`, `acct_customers`, `acct_divisions`, `acct_document_sequences`, `acct_employees`, `acct_expense_payments`, `acct_expenses`, `acct_fixed_assets`, `acct_funding_agreements`, `acct_funding_parties`, `acct_funding_transactions`, `acct_gst_payments`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_operation_keys`, `acct_owner_accounts`, `acct_owner_money`, `acct_product_variants`, `acct_products`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_lines`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_return_lines`, `acct_sales_returns`, `acct_scheduled_payments`, `acct_sessions`, `acct_staff_advances`, `acct_stock_movements`, `acct_stock_transfers`, `acct_supplier_refunds`, `acct_supplier_returns`, `acct_suppliers`, `acct_tax_challans`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Expiring soon

- Route: `/accounting/expiry`
- Source: [src/app/(workspace)/accounting/expiry/page.tsx](../../src/app/(workspace)/accounting/expiry/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT, DIVISION_MANAGER
- Purpose: Medicines and other packs that expire soon or have expired; which items have batches
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): `batch_id`, `location_id`, `on`, `quantity`, `variant_id`, `within`
- Direct guard calls: requireAccess("stock")
- Direct action imports: `@/lib/batch-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_divisions`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_product_variants`, `acct_products`, `acct_sales_headers`, `acct_sessions`, `acct_stock_batches`, `acct_stock_damages`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Fixed assets

- Route: `/accounting/fixed-assets`
- Source: [src/app/(workspace)/accounting/fixed-assets/page.tsx](../../src/app/(workspace)/accounting/fixed-assets/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: Shop fittings, machines, computers: cost, yearly wear and value now
- Static headings: Add an asset; Fixed assets; Monthly depreciation
- Named form controls (including imported UI): `asset_id`, `asset_name`, `category`, `cost`, `disposed_on`, `into`, `kind`, `life_years`, `note`, `paid_from`, `proceeds`, `purchase_date`, `remarks`, `salvage_value`, `up_to`
- Direct guard calls: requireAccess("expenses")
- Direct action imports: `@/lib/asset-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_asset_dep_runs`, `acct_asset_depreciation`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_divisions`, `acct_fixed_assets`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_product_variants`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_suppliers`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Follow-ups

- Route: `/accounting/follow-ups`
- Source: [src/app/(workspace)/accounting/follow-ups/page.tsx](../../src/app/(workspace)/accounting/follow-ups/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT, CASHIER, DIVISION_MANAGER
- Purpose: Who to call or message today
- Static headings: Follow-ups
- Named form controls (including imported UI): `id`, `mode`, `next_day`, `result`, `type`
- Direct guard calls: requireAccess("customers")
- Direct action imports: `@/lib/follow-up-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_customer_notes`, `acct_customers`, `acct_inventory_locations`, `acct_leads`, `acct_legal_businesses`, `acct_sales_headers`, `acct_service_ticket_log`, `acct_service_tickets`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Forecasts

- Route: `/accounting/forecasts`
- Source: [src/app/(workspace)/accounting/forecasts/page.tsx](../../src/app/(workspace)/accounting/forecasts/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT, AUDITOR
- Purpose: Sales next 30 days, how long the money lasts, items running out
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): None detected statically
- Direct guard calls: requireAccess("reports")
- Direct action imports: None
- Referenced tables (dependency closure): `acct_account_map`, `acct_advance_transactions`, `acct_app_users`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_chart_of_accounts`, `acct_divisions`, `acct_expense_payments`, `acct_funding_transactions`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_legal_businesses`, `acct_opening_balance_batches`, `acct_opening_balance_lines`, `acct_opening_investor_bank_balances`, `acct_product_variants`, `acct_products`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Give stock free

- Route: `/accounting/free-stock`
- Source: [src/app/(workspace)/accounting/free-stock/page.tsx](../../src/app/(workspace)/accounting/free-stock/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT, CASHIER, DIVISION_MANAGER
- Purpose: Gifts, samples and promotions (a business expense)
- Static headings: 1. Where is the stock?; Earlier entries; Give stock free
- Named form controls (including imported UI): `customer_id`, `entry_id`, `given_date`, `given_to`, `location`, `location_id`, `q`, `reason`, `reject_reason`
- Direct guard calls: requireAccess("free_stock")
- Direct action imports: `@/lib/free-stock-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_customers`, `acct_free_stock`, `acct_free_stock_lines`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_product_variants`, `acct_products`, `acct_sales_headers`, `acct_sessions`, `acct_stock_batches`, `acct_stock_damages`, `acct_stock_movements`, `acct_suppliers`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Group rules

- Route: `/accounting/group-rules`
- Source: [src/app/(workspace)/accounting/group-rules/page.tsx](../../src/app/(workspace)/accounting/group-rules/page.tsx)
- Access: GROUP_OWNER (navigation default)
- Purpose: Least share you keep; funding limits
- Static headings: Approval limits; Funding limits; Group rules; Who approves; Your share of the group
- Named form controls (including imported UI): `owner_min`
- Direct guard calls: requireGroupOwner()
- Direct action imports: `@/lib/group-rules-actions`, `@/lib/approval-request-actions`
- Referenced tables (dependency closure): `acct_advance_transactions`, `acct_app_users`, `acct_approval_requests`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_cash_closings`, `acct_cash_deposits`, `acct_cash_note_log`, `acct_change_settlements`, `acct_chart_of_accounts`, `acct_customer_credits`, `acct_customers`, `acct_divisions`, `acct_document_sequences`, `acct_employees`, `acct_expense_payments`, `acct_expenses`, `acct_fixed_assets`, `acct_funding_agreements`, `acct_funding_parties`, `acct_funding_transactions`, `acct_gst_payments`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_operation_keys`, `acct_owner_accounts`, `acct_owner_money`, `acct_product_variants`, `acct_products`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_lines`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_return_lines`, `acct_sales_returns`, `acct_scheduled_payments`, `acct_sessions`, `acct_staff_advances`, `acct_stock_movements`, `acct_stock_transfers`, `acct_supplier_refunds`, `acct_supplier_returns`, `acct_suppliers`, `acct_tax_challans`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## GST settings

- Route: `/accounting/gst-settings`
- Source: [src/app/(workspace)/accounting/gst-settings/page.tsx](../../src/app/(workspace)/accounting/gst-settings/page.tsx)
- Access: GROUP_OWNER (navigation default)
- Purpose: GST registration: not registered, regular or composition
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): `composition_rate`, `effective_date`, `gstin`, `state_code`, `status`
- Direct guard calls: requireGroupOwner()
- Direct action imports: `@/lib/gst-actions`
- Referenced tables (dependency closure): `acct_account_map`, `acct_advance_transactions`, `acct_app_users`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_cash_closings`, `acct_cash_deposits`, `acct_change_settlements`, `acct_chart_of_accounts`, `acct_customer_credits`, `acct_customers`, `acct_divisions`, `acct_employees`, `acct_expense_payments`, `acct_expenses`, `acct_fixed_assets`, `acct_funding_transactions`, `acct_gst_payments`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_legal_businesses`, `acct_opening_balance_batches`, `acct_opening_balance_lines`, `acct_opening_investor_bank_balances`, `acct_owner_money`, `acct_product_variants`, `acct_products`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_lines`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_return_lines`, `acct_sales_returns`, `acct_sessions`, `acct_staff_advances`, `acct_stock_movements`, `acct_supplier_refunds`, `acct_supplier_returns`, `acct_suppliers`, `acct_tax_challans`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## GST returns and payments

- Route: `/accounting/gst`
- Source: [src/app/(workspace)/accounting/gst/page.tsx](../../src/app/(workspace)/accounting/gst/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: Monthly GST figures (GSTR-1, GSTR-3B or composition), input credit and the GST paid
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): `account`, `challan_ref`, `id`, `interest_fee`, `note`, `paid_on`, `ym`
- Direct guard calls: requireAccess("tax")
- Direct action imports: `@/lib/gst-actions`
- Referenced tables (dependency closure): `acct_account_map`, `acct_advance_transactions`, `acct_app_users`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_cash_closings`, `acct_cash_deposits`, `acct_change_settlements`, `acct_chart_of_accounts`, `acct_customer_credits`, `acct_customers`, `acct_divisions`, `acct_employees`, `acct_expense_payments`, `acct_expenses`, `acct_fixed_assets`, `acct_funding_parties`, `acct_funding_transactions`, `acct_gst_payments`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_legal_businesses`, `acct_opening_balance_batches`, `acct_opening_balance_lines`, `acct_opening_investor_bank_balances`, `acct_owner_money`, `acct_product_variants`, `acct_products`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_lines`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_return_lines`, `acct_sales_returns`, `acct_sessions`, `acct_staff_advances`, `acct_stock_movements`, `acct_supplier_refunds`, `acct_supplier_returns`, `acct_suppliers`, `acct_tax_challans`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Accounting health

- Route: `/accounting/health`
- Source: [src/app/(workspace)/accounting/health/page.tsx](../../src/app/(workspace)/accounting/health/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT, AUDITOR
- Purpose: Is everything in the books? What is waiting and why
- Static headings: Accounting health; Books integrity; Cash and bank: records against the books; Could not be posted; Database files; Opening balances; Read the older way; Safety checks; Skipped or needing review, and why; Stock against the books; The books could not be checked just now; Waiting to be posted
- Named form controls (including imported UI): `check`, `stamp`
- Direct guard calls: requireAccess("reports")
- Direct action imports: `@/lib/posting-retry-actions`, `@/lib/integrity-fix-actions`
- Referenced tables (dependency closure): `acct_account_map`, `acct_accounting_periods`, `acct_advance_transactions`, `acct_advances`, `acct_ai_drafts`, `acct_app_users`, `acct_approval_items`, `acct_approval_requests`, `acct_asset_dep_runs`, `acct_asset_depreciation`, `acct_attendance`, `acct_attendance_unmatched`, `acct_audit_events`, `acct_auditor_adjustments`, `acct_bank_accounts`, `acct_bank_packs`, `acct_bank_reconcile_checks`, `acct_bank_reports`, `acct_bank_statement_lines`, `acct_bot_answers`, `acct_branches`, `acct_budgets`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_cash_closings`, `acct_cash_deposits`, `acct_cash_note_log`, `acct_change_settlements`, `acct_chart_of_accounts`, `acct_customer_credits`, `acct_customer_messages`, `acct_customer_notes`, `acct_customers`, `acct_deals`, `acct_divisions`, `acct_document_log`, `acct_document_signatures`, `acct_employee_documents`, `acct_employee_pay_history`, `acct_employees`, `acct_expense_payments`, `acct_expense_shares`, `acct_expenses`, `acct_financial_years`, `acct_fixed_assets`, `acct_free_stock`, `acct_funding_agreements`, `acct_funding_transactions`, `acct_gst_payments`, `acct_instagram_posts`, `acct_inventory_locations`, `acct_invoice_shares`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_post_sequences`, `acct_journal_reversals`, `acct_leads`, `acct_legal_businesses`, `acct_letter_sends`, `acct_letter_templates`, `acct_loan_paper_items`, `acct_login_attempts`, `acct_offers`, `acct_online_orders`, `acct_opening_balance_batches`, `acct_opening_balance_lines`, `acct_opening_investor_bank_balances`, `acct_opening_stock`, `acct_operation_keys`, `acct_owner_accounts`, `acct_owner_money`, `acct_party_setoff_lines`, `acct_party_setoffs`, `acct_payment_transfer_parts`, `acct_payment_transfers`, `acct_payslips`, `acct_personal_entries`, `acct_posting_failures`, `acct_product_media`, `acct_product_variants`, `acct_products`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_orders`, `acct_purchase_payments`, `acct_quality_doc_versions`, `acct_quality_issues`, `acct_reel_tracks`, `acct_sale_rewards`, `acct_sales_headers`, `acct_sales_lines`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_return_lines`, `acct_sales_returns`, `acct_selling_prices`, `acct_serials`, `acct_service_tickets`, `acct_sessions`, `acct_shop_customers`, `acct_shop_email_verifications`, `acct_shop_password_resets`, `acct_staff_advances`, `acct_staff_postings`, `acct_staff_requests`, `acct_staff_targets`, `acct_statutory_logins`, `acct_stock_batches`, `acct_stock_damages`, `acct_stock_finds`, `acct_stock_movements`, `acct_stock_reporters`, `acct_stock_transfer_shortages`, `acct_supplier_refunds`, `acct_supplier_returns`, `acct_suppliers`, `acct_tax_challans`, `acct_tax_documents`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`, `acct_user_totp`, `acct_vouchers`, `acct_wa_broadcasts`, `acct_wa_status_log`, `acct_whatsapp_recipients`

## Earlier funding entries

- Route: `/accounting/historical-funding`
- Source: [src/app/(workspace)/accounting/historical-funding/page.tsx](../../src/app/(workspace)/accounting/historical-funding/page.tsx)
- Access: GROUP_OWNER (navigation default)
- Purpose: One-time set-up
- Static headings: Create Historical Funding Batch; Draft Funding Summary; Funding Batches; Historical Funding Entry; Saved Historical Transactions
- Named form controls (including imported UI): `agreement_id`, `agreement_version_id`, `amount`, `batch_id`, `description`, `evidence_reference`, `payment_method`, `payment_reference`, `remarks`, `transaction_date`, `transaction_type`
- Direct guard calls: requireGroupOwner()
- Direct action imports: `@/lib/historical-funding-actions`
- Referenced tables (dependency closure): `acct_agreement_versions`, `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_funding_agreements`, `acct_funding_parties`, `acct_funding_transactions`, `acct_historical_funding_batches`, `acct_historical_funding_items`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_opening_balance_batches`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Insights

- Route: `/accounting/insights`
- Source: [src/app/(workspace)/accounting/insights/page.tsx](../../src/app/(workspace)/accounting/insights/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT, AUDITOR
- Purpose: Best sellers, who owes, slow stock, what is about to run out
- Static headings: Best sellers; Cash coming and going; Customers; Each branch; Good customers who have gone quiet (no bill for 60 days); In stock but not sold in this period; Insights; Lowest margin; Slow movers (in stock across all places, not sold for 60 days); Sold out, low or about to run out, at each place; Stock; Top 10 products; Who owes you money
- Named form controls (including imported UI): None detected statically
- Direct guard calls: requireAccess("reports")
- Direct action imports: None
- Referenced tables (dependency closure): `acct_account_map`, `acct_advance_transactions`, `acct_app_users`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_chart_of_accounts`, `acct_customers`, `acct_divisions`, `acct_expense_payments`, `acct_funding_transactions`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_legal_businesses`, `acct_opening_balance_batches`, `acct_opening_balance_lines`, `acct_opening_investor_bank_balances`, `acct_product_categories`, `acct_product_variants`, `acct_products`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_lines`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_returns`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Investor money by account

- Route: `/accounting/investment-accounts`
- Source: [src/app/(workspace)/accounting/investment-accounts/page.tsx](../../src/app/(workspace)/accounting/investment-accounts/page.tsx)
- Access: GROUP_OWNER (navigation default)
- Purpose: Investor funds and what was spent from them
- Static headings: Agreement-wise Investment Balances; Investment Account Balances; Stock brought in by investors (no bill); Supplier bills paid from an investor&rsquo;s money
- Named form controls (including imported UI): `agreement_id`, `all`, `party_id`, `payment_id`
- Direct guard calls: requireGroupOwner()
- Direct action imports: `@/lib/investor-bill-link-actions`
- Referenced tables (dependency closure): `acct_account_map`, `acct_advance_transactions`, `acct_advances`, `acct_app_users`, `acct_asset_dep_runs`, `acct_asset_depreciation`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_cash_closings`, `acct_cash_deposits`, `acct_change_settlements`, `acct_chart_of_accounts`, `acct_customer_credits`, `acct_customers`, `acct_divisions`, `acct_employees`, `acct_expense_payments`, `acct_expense_shares`, `acct_expenses`, `acct_fixed_assets`, `acct_free_stock`, `acct_funding_agreements`, `acct_funding_parties`, `acct_funding_transactions`, `acct_gst_payments`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_opening_balance_batches`, `acct_opening_balance_lines`, `acct_opening_stock`, `acct_owner_money`, `acct_party_setoff_lines`, `acct_party_setoffs`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_lines`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_return_lines`, `acct_sales_returns`, `acct_sessions`, `acct_staff_advances`, `acct_stock_damages`, `acct_stock_finds`, `acct_stock_movements`, `acct_supplier_refunds`, `acct_supplier_returns`, `acct_suppliers`, `acct_tax_challans`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Investor bank links

- Route: `/accounting/investor-bank-scopes`
- Source: [src/app/(workspace)/accounting/investor-bank-scopes/page.tsx](../../src/app/(workspace)/accounting/investor-bank-scopes/page.tsx)
- Access: GROUP_OWNER (navigation default)
- Purpose: One-time set-up
- Static headings: Create Investor Bank Mapping; Investor Bank Mappings; Investor Bank Scope Mapping
- Named form controls (including imported UI): `bank_account_id`, `branch_id`, `division_id`, `funding_party_id`, `purpose`
- Direct guard calls: requireGroupOwner()
- Direct action imports: `@/lib/investor-bank-scope-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_divisions`, `acct_funding_parties`, `acct_inventory_locations`, `acct_investor_bank_scopes`, `acct_legal_businesses`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Change investor scope

- Route: `/accounting/investor-scope-amendment`
- Source: [src/app/(workspace)/accounting/investor-scope-amendment/page.tsx](../../src/app/(workspace)/accounting/investor-scope-amendment/page.tsx)
- Access: GROUP_OWNER (navigation default)
- Purpose: One-time set-up
- Static headings: Approve Pending Amendment; Investor Agreement Scope Amendment
- Named form controls (including imported UI): `confirm`, `effective_from`
- Direct guard calls: requireGroupOwner()
- Direct action imports: `@/lib/investor-scope-amendment-actions`, `@/lib/investor-scope-approval-actions`
- Referenced tables (dependency closure): `acct_agreement_amendments`, `acct_agreement_funding_policies`, `acct_agreement_versions`, `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_divisions`, `acct_funding_agreements`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Profit shares

- Route: `/accounting/investor-shares`
- Source: [src/app/(workspace)/accounting/investor-shares/page.tsx](../../src/app/(workspace)/accounting/investor-shares/page.tsx)
- Access: GROUP_OWNER (navigation default)
- Purpose: What each investor has earned
- Static headings: By agreement; Group charges on partner branches; Investor Profit Shares
- Named form controls (including imported UI): `from`, `to`
- Direct guard calls: requireGroupOwner()
- Direct action imports: None
- Referenced tables (dependency closure): `acct_account_map`, `acct_advance_transactions`, `acct_agreement_versions`, `acct_app_users`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_chart_of_accounts`, `acct_divisions`, `acct_expense_payments`, `acct_financial_years`, `acct_funding_agreements`, `acct_funding_parties`, `acct_funding_transactions`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_legal_businesses`, `acct_opening_balance_batches`, `acct_opening_balance_lines`, `acct_opening_investor_bank_balances`, `acct_profit_waterfall_policies`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Invoices

- Route: `/accounting/invoices`
- Source: [src/app/(workspace)/accounting/invoices/page.tsx](../../src/app/(workspace)/accounting/invoices/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT, CASHIER, DIVISION_MANAGER
- Purpose: Find, view and print past bills
- Static headings: Invoices & Payments
- Named form controls (including imported UI): `q`, `tab`
- Direct guard calls: requireAccess("sales")
- Direct action imports: None
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_customers`, `acct_funding_parties`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_product_variants`, `acct_products`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_lines`, `acct_sales_payments`, `acct_sales_returns`, `acct_sessions`, `acct_stock_movements`, `acct_stock_transfers`, `acct_supplier_refunds`, `acct_supplier_returns`, `acct_suppliers`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Debit and Credit Lines

- Route: `/accounting/journals/[id]`
- Source: [src/app/(workspace)/accounting/journals/[id]/page.tsx](../../src/app/(workspace)/accounting/journals/[id]/page.tsx)
- Access: GROUP_OWNER (navigation default)
- Purpose: Debit and Credit Lines; Journal Details; Journal Information; Journal Reversal
- Static headings: Debit and Credit Lines; Journal Details; Journal Information; Journal Reversal
- Named form controls (including imported UI): `accounting_period_id`, `confirm`, `original_journal_id`, `reversal_date`, `reversal_reason`
- Direct guard calls: requireGroupOwner()
- Direct action imports: `@/lib/journal-reversal-actions`
- Referenced tables (dependency closure): `acct_accounting_periods`, `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_chart_of_accounts`, `acct_divisions`, `acct_financial_years`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_post_sequences`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Journals

- Route: `/accounting/journals`
- Source: [src/app/(workspace)/accounting/journals/page.tsx](../../src/app/(workspace)/accounting/journals/page.tsx)
- Access: GROUP_OWNER (navigation default)
- Purpose: Every accounting entry
- Static headings: Create Draft Journal; Debit / Credit Lines; Journal Entries; Recent Journal Register
- Named form controls (including imported UI): `accounting_period_id`, `confirm`, `description`, `entry_date`, `financial_year_id`, `journal_id`
- Direct guard calls: requireGroupOwner()
- Direct action imports: `@/lib/draft-journal-actions`, `@/lib/journal-posting-actions`, `@/lib/journal-reversal-actions`
- Referenced tables (dependency closure): `acct_accounting_periods`, `acct_app_users`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_chart_of_accounts`, `acct_divisions`, `acct_financial_years`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_post_sequences`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Leads

- Route: `/accounting/leads`
- Source: [src/app/(workspace)/accounting/leads/page.tsx](../../src/app/(workspace)/accounting/leads/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT, CASHIER, DIVISION_MANAGER
- Purpose: People who asked but have not bought yet
- Static headings: Leads
- Named form controls (including imported UI): `action`, `follow_up_on`, `full_name`, `interest`, `lead_id`, `note`, `phone`, `source`
- Direct guard calls: requireAccess("customers")
- Direct action imports: `@/lib/lead-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_bot_conversations`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_customers`, `acct_inventory_locations`, `acct_leads`, `acct_legal_businesses`, `acct_product_variants`, `acct_sales_headers`, `acct_sales_payments`, `acct_sessions`, `acct_stock_movements`, `acct_suppliers`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Letter templates

- Route: `/accounting/letter-templates`
- Source: [src/app/(workspace)/accounting/letter-templates/page.tsx](../../src/app/(workspace)/accounting/letter-templates/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: Wording of offer, joining, salary and leaving letters
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): `body`, `heading`, `kind`, `letter_type`, `needs_acceptance`, `template_language`, `template_name`
- Direct guard calls: requireAccess("salary")
- Direct action imports: `@/lib/letter-template-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_letter_templates`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Find by lot

- Route: `/accounting/lots`
- Source: [src/app/(workspace)/accounting/lots/page.tsx](../../src/app/(workspace)/accounting/lots/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT, DIVISION_MANAGER
- Purpose: Trace a batch to its supplier and customers
- Static headings: Find by lot; Sold from this lot
- Named form controls (including imported UI): `q`
- Direct guard calls: requireAccess("stock")
- Direct action imports: None
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_product_variants`, `acct_products`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_sales_headers`, `acct_sales_lines`, `acct_sessions`, `acct_stock_movements`, `acct_suppliers`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Running low

- Route: `/accounting/low-stock`
- Source: [src/app/(workspace)/accounting/low-stock/page.tsx](../../src/app/(workspace)/accounting/low-stock/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT, DIVISION_MANAGER
- Purpose: Items below the minimum you set, ready to reorder
- Static headings: Festival and season dates; Festivals coming up; Running low; Set the minimum for an item
- Named form controls (including imported UI): `back`, `ends_on`, `id`, `level`, `name`, `q`, `starts_on`, `variant_id`
- Direct guard calls: requireAccess("stock")
- Direct action imports: `@/lib/stock-count-actions`, `@/lib/festival-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_festivals`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_product_variants`, `acct_products`, `acct_sales_headers`, `acct_sessions`, `acct_stock_batches`, `acct_stock_count_lines`, `acct_stock_counts`, `acct_stock_damages`, `acct_stock_finds`, `acct_stock_movements`, `acct_suppliers`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Money in each place

- Route: `/accounting/money-by-place`
- Source: [src/app/(workspace)/accounting/money-by-place/page.tsx](../../src/app/(workspace)/accounting/money-by-place/page.tsx)
- Access: GROUP_OWNER (navigation default)
- Purpose: What you and each investor put into each division and branch, took back, and still have in
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): `from`, `party_id`, `person`, `place`, `supplier_id`, `tab`, `to`, `unlink`
- Direct guard calls: requireGroupOwner()
- Direct action imports: None
- Referenced tables (dependency closure): `acct_account_map`, `acct_advance_transactions`, `acct_advances`, `acct_app_users`, `acct_asset_dep_runs`, `acct_asset_depreciation`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_cash_closings`, `acct_cash_deposits`, `acct_change_settlements`, `acct_chart_of_accounts`, `acct_customer_credits`, `acct_customers`, `acct_divisions`, `acct_employees`, `acct_expense_payments`, `acct_expense_shares`, `acct_expenses`, `acct_fixed_assets`, `acct_free_stock`, `acct_funding_agreements`, `acct_funding_parties`, `acct_funding_transactions`, `acct_gst_payments`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_opening_balance_batches`, `acct_opening_balance_lines`, `acct_opening_investor_bank_balances`, `acct_opening_stock`, `acct_owner_money`, `acct_party_setoff_lines`, `acct_party_setoffs`, `acct_product_variants`, `acct_products`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_lines`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_return_lines`, `acct_sales_returns`, `acct_sessions`, `acct_staff_advances`, `acct_stock_damages`, `acct_stock_finds`, `acct_stock_movements`, `acct_stock_transfers`, `acct_supplier_refunds`, `acct_supplier_returns`, `acct_suppliers`, `acct_tax_challans`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Month close

- Route: `/accounting/month-close`
- Source: [src/app/(workspace)/accounting/month-close/page.tsx](../../src/app/(workspace)/accounting/month-close/page.tsx)
- Access: GROUP_OWNER (navigation default)
- Purpose: Checklist before closing a month
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): None detected statically
- Direct guard calls: requireGroupOwner()
- Direct action imports: None
- Referenced tables (dependency closure): `acct_account_map`, `acct_accounting_periods`, `acct_advance_transactions`, `acct_advances`, `acct_app_users`, `acct_asset_dep_runs`, `acct_asset_depreciation`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_cash_closings`, `acct_cash_deposits`, `acct_change_settlements`, `acct_chart_of_accounts`, `acct_customer_credits`, `acct_customers`, `acct_divisions`, `acct_employees`, `acct_expense_payments`, `acct_expense_shares`, `acct_expenses`, `acct_fixed_assets`, `acct_free_stock`, `acct_funding_agreements`, `acct_funding_transactions`, `acct_gst_payments`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_opening_balance_batches`, `acct_opening_balance_lines`, `acct_opening_investor_bank_balances`, `acct_opening_stock`, `acct_owner_money`, `acct_party_setoff_lines`, `acct_party_setoffs`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_payments`, `acct_salary_payments`, `acct_sales_headers`, `acct_sales_lines`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_return_lines`, `acct_sales_returns`, `acct_sessions`, `acct_staff_advances`, `acct_stock_counts`, `acct_stock_damages`, `acct_stock_finds`, `acct_stock_movements`, `acct_supplier_refunds`, `acct_supplier_returns`, `acct_suppliers`, `acct_tax_challans`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## My investment

- Route: `/accounting/my-investment`
- Source: [src/app/(workspace)/accounting/my-investment/page.tsx](../../src/app/(workspace)/accounting/my-investment/page.tsx)
- Access: INVESTOR
- Purpose: Your money in, paid back, and your profit share
- Static headings: Money in and out; My investment; Payments and receipts; Your agreements; Your profit share
- Named form controls (including imported UI): `from`, `to`
- Direct guard calls: requireAccess("investor_view")
- Direct action imports: None
- Referenced tables (dependency closure): `acct_account_map`, `acct_advance_transactions`, `acct_advances`, `acct_agreement_versions`, `acct_app_users`, `acct_asset_dep_runs`, `acct_asset_depreciation`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_cash_closings`, `acct_cash_deposits`, `acct_change_settlements`, `acct_chart_of_accounts`, `acct_customer_credits`, `acct_customers`, `acct_divisions`, `acct_employees`, `acct_expense_payments`, `acct_expense_shares`, `acct_expenses`, `acct_financial_years`, `acct_fixed_assets`, `acct_free_stock`, `acct_funding_agreements`, `acct_funding_parties`, `acct_funding_transactions`, `acct_gst_payments`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_opening_balance_batches`, `acct_opening_balance_lines`, `acct_opening_investor_bank_balances`, `acct_opening_stock`, `acct_owner_money`, `acct_party_setoff_lines`, `acct_party_setoffs`, `acct_profit_waterfall_policies`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_lines`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_return_lines`, `acct_sales_returns`, `acct_sessions`, `acct_staff_advances`, `acct_stock_damages`, `acct_stock_finds`, `acct_stock_movements`, `acct_supplier_refunds`, `acct_supplier_returns`, `acct_suppliers`, `acct_tax_challans`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## My money

- Route: `/accounting/my-money`
- Source: [src/app/(workspace)/accounting/my-money/page.tsx](../../src/app/(workspace)/accounting/my-money/page.tsx)
- Access: GROUP_OWNER (navigation default)
- Purpose: Your own bank accounts, cards, spending, loans and investments (only you see this)
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): `account`, `account_holder`, `account_name`, `account_no`, `amount`, `balances_for`, `bank_name`, `bill_day`, `body`, `category`, `credit_limit`, `current_value`, `direction`, `due_day`, `emi_amount`, `emi_day`, `employer_name`, `employer_tan`, `end_date`, `exemptions`, `file`, `gross_salary`, `id`, `ifsc`, `interest_amount`, `interest_rate`, `investment_id`, `kind`, `last4`, `loan_id`, `maturity_date`, `name`, `note`, `noted_on`, `opening_balance`, `opening_date`, `other_deductions`, `owed_today`, `party_name`, `period_from`, `period_to`, `q`, `read_by_assistant`, `stage`, `standard_deduction`, `start_date`, `status`, `tab`, `target_date`, `tax_year`, `taxable_salary`, `tds`, `title`, `to_account_id`, `words`
- Direct guard calls: requireGroupOwner()
- Direct action imports: `@/lib/personal-money-actions`
- Referenced tables (dependency closure): `acct_account_map`, `acct_accounting_periods`, `acct_advance_transactions`, `acct_agreement_versions`, `acct_app_users`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_cash_closings`, `acct_chart_of_accounts`, `acct_customer_credits`, `acct_customers`, `acct_divisions`, `acct_expense_payments`, `acct_expenses`, `acct_financial_years`, `acct_fixed_assets`, `acct_funding_agreements`, `acct_funding_parties`, `acct_funding_transactions`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_post_sequences`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_loan_year_figures`, `acct_loans`, `acct_opening_balance_batches`, `acct_opening_balance_lines`, `acct_opening_investor_bank_balances`, `acct_owner_accounts`, `acct_owner_money`, `acct_personal_entries`, `acct_personal_form16`, `acct_personal_history`, `acct_personal_investments`, `acct_personal_loans`, `acct_personal_note_updates`, `acct_personal_notes`, `acct_personal_settings`, `acct_personal_start_balances`, `acct_product_variants`, `acct_products`, `acct_profit_waterfall_policies`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_returns`, `acct_sessions`, `acct_statutory_login_views`, `acct_statutory_logins`, `acct_stock_movements`, `acct_stock_transfers`, `acct_supplier_refunds`, `acct_supplier_returns`, `acct_suppliers`, `acct_tax_challans`, `acct_tax_documents`, `acct_tax_statement_lines`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Coupons

- Route: `/accounting/offers/coupons`
- Source: [src/app/(workspace)/accounting/offers/coupons/page.tsx](../../src/app/(workspace)/accounting/offers/coupons/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: Codes that take rupees or a percentage off a whole bill
- Static headings: Coupons; New coupon; Your coupons
- Named form controls (including imported UI): `code`, `coupon_id`, `ends_on`, `kind`, `max_discount`, `min_bill`, `once`, `starts_on`, `status`, `value`, `works_at`
- Direct guard calls: requireAccess("products")
- Direct action imports: `@/lib/rewards-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_coupons`, `acct_customers`, `acct_divisions`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_sale_rewards`, `acct_sales_headers`, `acct_sales_returns`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Offers

- Route: `/accounting/offers`
- Source: [src/app/(workspace)/accounting/offers/page.tsx](../../src/app/(workspace)/accounting/offers/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: Discounts for the store, the website, or both
- Static headings: New offer; Offers; Your offers
- Named form controls (including imported UI): `channel`, `ends_on`, `fabric`, `kind`, `name`, `offer_id`, `op`, `product_ids`, `scope`, `starts_on`, `value`, `works_at`
- Direct guard calls: requireAccess("products")
- Direct action imports: `@/lib/offer-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_divisions`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_offer_products`, `acct_offers`, `acct_products`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Online orders

- Route: `/accounting/online-orders`
- Source: [src/app/(workspace)/accounting/online-orders/page.tsx](../../src/app/(workspace)/accounting/online-orders/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT, CASHIER
- Purpose: Orders customers placed on the website
- Static headings: Online orders
- Named form controls (including imported UI): `op`, `order_id`, `shipping`, `staff_note`
- Direct guard calls: requireAccess("online_orders")
- Direct action imports: `@/lib/online-order-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_online_order_lines`, `acct_online_orders`, `acct_sales_headers`, `acct_sessions`, `acct_shop_customers`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Opening balances

- Route: `/accounting/opening-balances`
- Source: [src/app/(workspace)/accounting/opening-balances/page.tsx](../../src/app/(workspace)/accounting/opening-balances/page.tsx)
- Access: GROUP_OWNER (navigation default)
- Purpose: What the business started with
- Static headings: A. Registered Business Bank Accounts; B. Physical Cash Accounts; D. Investor Funding and Other Opening Balances; Investor Bank Activity Opening Positions; Opening Balances; Opening Position
- Named form controls (including imported UI): `description`, `opening_date`
- Direct guard calls: requireGroupOwner()
- Direct action imports: `@/lib/opening-balance-actions`
- Referenced tables (dependency closure): `acct_accounting_periods`, `acct_app_users`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_chart_of_accounts`, `acct_divisions`, `acct_financial_years`, `acct_funding_agreements`, `acct_funding_parties`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_opening_balance_batches`, `acct_opening_balance_lines`, `acct_opening_funding_details`, `acct_opening_investor_bank_balances`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Account-wise Review

- Route: `/accounting/opening-balances/review`
- Source: [src/app/(workspace)/accounting/opening-balances/review/page.tsx](../../src/app/(workspace)/accounting/opening-balances/review/page.tsx)
- Access: GROUP_OWNER (navigation default)
- Purpose: Account-wise Review; Investor Bank Activity Opening Positions; Items requiring reconciliation; Opening Balance Authorization; Opening Balance Review; Opening Balances: Check, Authorise and Post; Opening Position Summary; Step 3: Post Opening Balances; Validation Results
- Static headings: Account-wise Review; Investor Bank Activity Opening Positions; Items requiring reconciliation; Opening Balance Authorization; Opening Balance Review; Opening Balances: Check, Authorise and Post; Opening Position Summary; Step 3: Post Opening Balances; Validation Results
- Named form controls (including imported UI): `confirm`, `reconciliation_notes`
- Direct guard calls: requireGroupOwner()
- Direct action imports: `@/lib/opening-balance-posting-actions`, `@/lib/opening-balance-authorization-actions`
- Referenced tables (dependency closure): `acct_accounting_periods`, `acct_agreement_funding_policies`, `acct_agreement_versions`, `acct_app_users`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_chart_of_accounts`, `acct_divisions`, `acct_financial_years`, `acct_funding_agreements`, `acct_funding_parties`, `acct_funding_transactions`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_post_sequences`, `acct_legal_businesses`, `acct_opening_balance_authorizations`, `acct_opening_balance_batches`, `acct_opening_balance_lines`, `acct_opening_funding_details`, `acct_opening_investor_bank_balances`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Opening stock

- Route: `/accounting/opening-stock`
- Source: [src/app/(workspace)/accounting/opening-stock/page.tsx](../../src/app/(workspace)/accounting/opening-stock/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: Stock already on the shelf with no supplier bill: add it to a shop's stock
- Static headings: Add stock on the shelf
- Named form controls (including imported UI): `bill_tax_total`, `brought_by`, `invoice_date`, `location_id`, `purchase_id`, `remarks`, `report_ids`, `submit_token`, `supplier_id`, `supplier_invoice_no`
- Direct guard calls: requireAccess("purchases")
- Direct action imports: None
- Referenced tables (dependency closure): `acct_accounting_periods`, `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_customers`, `acct_divisions`, `acct_document_sequences`, `acct_expenses`, `acct_financial_years`, `acct_funding_agreements`, `acct_funding_parties`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_post_sequences`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_opening_stock`, `acct_operation_keys`, `acct_product_categories`, `acct_product_variants`, `acct_products`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_order_lines`, `acct_purchase_orders`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_lines`, `acct_sales_return_lines`, `acct_sales_returns`, `acct_selling_prices`, `acct_sessions`, `acct_stock_batches`, `acct_stock_drafts`, `acct_stock_movements`, `acct_supplier_returns`, `acct_suppliers`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## /accounting/owner-accounts

- Route: `/accounting/owner-accounts`
- Source: [src/app/(workspace)/accounting/owner-accounts/page.tsx](../../src/app/(workspace)/accounting/owner-accounts/page.tsx)
- Access: GROUP_OWNER (navigation default)
- Purpose: See page source and linked modules for redirect or dynamic content.
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): None detected statically
- Direct guard calls: Inspect page dependencies / layout
- Direct action imports: None
- Referenced tables (dependency closure): None detected

## Owner money in and out

- Route: `/accounting/owner-money`
- Source: [src/app/(workspace)/accounting/owner-money/page.tsx](../../src/app/(workspace)/accounting/owner-money/page.tsx)
- Access: GROUP_OWNER (navigation default)
- Purpose: Your own money put into, or taken from, the business
- Static headings: History; Owner money in and out; Record money
- Named form controls (including imported UI): `account`, `amount`, `direction`, `entry_date`, `entry_id`, `how`, `note`, `owner_account`, `place`, `reference`, `separate_payment`, `submit_token`
- Direct guard calls: requireGroupOwner()
- Direct action imports: `@/lib/owner-money-actions`
- Referenced tables (dependency closure): `acct_account_map`, `acct_accounting_periods`, `acct_advance_transactions`, `acct_advances`, `acct_app_users`, `acct_asset_dep_runs`, `acct_asset_depreciation`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_cash_closings`, `acct_cash_deposits`, `acct_change_settlements`, `acct_chart_of_accounts`, `acct_customer_credits`, `acct_customers`, `acct_divisions`, `acct_employees`, `acct_expense_payments`, `acct_expense_shares`, `acct_expenses`, `acct_financial_years`, `acct_fixed_assets`, `acct_free_stock`, `acct_funding_agreements`, `acct_funding_parties`, `acct_funding_transactions`, `acct_gst_payments`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_post_sequences`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_opening_balance_batches`, `acct_opening_balance_lines`, `acct_opening_investor_bank_balances`, `acct_opening_stock`, `acct_operation_keys`, `acct_owner_accounts`, `acct_owner_money`, `acct_party_setoff_lines`, `acct_party_setoffs`, `acct_product_variants`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_lines`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_return_lines`, `acct_sales_returns`, `acct_sessions`, `acct_staff_advances`, `acct_stock_damages`, `acct_stock_finds`, `acct_stock_movements`, `acct_supplier_refunds`, `acct_supplier_returns`, `acct_suppliers`, `acct_tax_challans`, `acct_tax_documents`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Pay a person

- Route: `/accounting/pay-person`
- Source: [src/app/(workspace)/accounting/pay-person/page.tsx](../../src/app/(workspace)/accounting/pay-person/page.tsx)
- Access: GROUP_OWNER (navigation default)
- Purpose: One bank transfer to someone who is a supplier and an investor: split into supplier bills, capital back and profit
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): `bank_id`, `found`, `note`, `paid_to`, `part_no`, `party_id`, `payment_date`, `payment_method`, `payment_reference`, `remarks`, `submit_token`, `transfer_id`
- Direct guard calls: requireGroupOwner()
- Direct action imports: `@/lib/pay-person-actions`
- Referenced tables (dependency closure): `acct_advance_transactions`, `acct_app_users`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_cash_closings`, `acct_cash_deposits`, `acct_cash_note_log`, `acct_change_settlements`, `acct_customer_credits`, `acct_customers`, `acct_divisions`, `acct_employees`, `acct_expense_payments`, `acct_expenses`, `acct_fixed_assets`, `acct_funding_agreements`, `acct_funding_parties`, `acct_funding_transactions`, `acct_gst_payments`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_operation_keys`, `acct_owner_accounts`, `acct_owner_money`, `acct_payment_transfer_parts`, `acct_payment_transfers`, `acct_product_variants`, `acct_products`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_returns`, `acct_scheduled_payments`, `acct_sessions`, `acct_staff_advances`, `acct_stock_movements`, `acct_stock_transfers`, `acct_supplier_refunds`, `acct_supplier_returns`, `acct_suppliers`, `acct_tax_challans`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## /accounting/pay-supplier/[batch]

- Route: `/accounting/pay-supplier/[batch]`
- Source: [src/app/(workspace)/accounting/pay-supplier/[batch]/page.tsx](../../src/app/(workspace)/accounting/pay-supplier/[batch]/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: See page source and linked modules for redirect or dynamic content.
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): `batch_no`, `confirm`
- Direct guard calls: requireAccess("purchases")
- Direct action imports: `@/lib/supplier-pay-actions`
- Referenced tables (dependency closure): `acct_advance_transactions`, `acct_app_users`, `acct_approval_requests`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_cash_closings`, `acct_cash_deposits`, `acct_cash_note_log`, `acct_change_settlements`, `acct_chart_of_accounts`, `acct_customer_credits`, `acct_customers`, `acct_divisions`, `acct_document_sequences`, `acct_employees`, `acct_expense_payments`, `acct_expenses`, `acct_fixed_assets`, `acct_funding_agreements`, `acct_funding_parties`, `acct_funding_transactions`, `acct_gst_payments`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_opening_balance_batches`, `acct_operation_keys`, `acct_owner_accounts`, `acct_owner_money`, `acct_product_variants`, `acct_products`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_lines`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_return_lines`, `acct_sales_returns`, `acct_scheduled_payments`, `acct_sessions`, `acct_staff_advances`, `acct_stock_movements`, `acct_stock_transfers`, `acct_supplier_refunds`, `acct_supplier_returns`, `acct_suppliers`, `acct_tax_challans`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Pay a supplier

- Route: `/accounting/pay-supplier`
- Source: [src/app/(workspace)/accounting/pay-supplier/page.tsx](../../src/app/(workspace)/accounting/pay-supplier/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: One payment, spread over their oldest bills
- Static headings: Pay a supplier; Which bills it goes to
- Named form controls (including imported UI): `amount`, `cash_notes`, `evidence_reference`, `funding_agreement_id`, `funding_party_id`, `owner_account_id`, `payer_name`, `payment_date`, `payment_method`, `payment_reference`, `payment_source`, `remarks`, `scheduled_id`, `scheduled_version`, `source_bank_account_id`, `source_cash_account_id`, `submit_token`, `supplier_id`
- Direct guard calls: requireAccess("purchases")
- Direct action imports: `@/lib/supplier-pay-actions`
- Referenced tables (dependency closure): `acct_advance_transactions`, `acct_app_users`, `acct_approval_requests`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_cash_closings`, `acct_cash_deposits`, `acct_cash_note_log`, `acct_change_settlements`, `acct_chart_of_accounts`, `acct_customer_credits`, `acct_customers`, `acct_divisions`, `acct_document_sequences`, `acct_employees`, `acct_expense_payments`, `acct_expenses`, `acct_fixed_assets`, `acct_funding_agreements`, `acct_funding_parties`, `acct_funding_transactions`, `acct_gst_payments`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_opening_balance_batches`, `acct_operation_keys`, `acct_owner_accounts`, `acct_owner_money`, `acct_product_variants`, `acct_products`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_lines`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_return_lines`, `acct_sales_returns`, `acct_scheduled_payments`, `acct_sessions`, `acct_staff_advances`, `acct_stock_movements`, `acct_stock_transfers`, `acct_supplier_refunds`, `acct_supplier_returns`, `acct_suppliers`, `acct_tax_challans`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Statutory dues and returns

- Route: `/accounting/payroll/dues`
- Source: [src/app/(workspace)/accounting/payroll/dues/page.tsx](../../src/app/(workspace)/accounting/payroll/dues/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: PF, ESI, professional tax and TDS owed to the government; files to upload; tax certificates
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): `account`, `challan_no`, `how`, `month`, `paid_on`, `statute`
- Direct guard calls: requireAccess("salary")
- Direct action imports: `@/lib/payroll-actions`
- Referenced tables (dependency closure): `acct_accounting_periods`, `acct_advance_transactions`, `acct_app_users`, `acct_attendance`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_cash_closings`, `acct_cash_deposits`, `acct_change_settlements`, `acct_customer_credits`, `acct_divisions`, `acct_document_sequences`, `acct_employee_pay_history`, `acct_employees`, `acct_expense_payments`, `acct_expense_shares`, `acct_expenses`, `acct_fixed_assets`, `acct_funding_parties`, `acct_funding_transactions`, `acct_gst_payments`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_owner_money`, `acct_pay_components`, `acct_payslips`, `acct_purchase_headers`, `acct_purchase_payments`, `acct_salary_payments`, `acct_sales_headers`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_returns`, `acct_sessions`, `acct_staff_advance_recoveries`, `acct_staff_advances`, `acct_staff_postings`, `acct_staff_shift_moves`, `acct_statutory_remittances`, `acct_stock_movements`, `acct_supplier_refunds`, `acct_tax_challans`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Tax deducted each quarter

- Route: `/accounting/payroll/form130`
- Source: [src/app/(workspace)/accounting/payroll/form130/page.tsx](../../src/app/(workspace)/accounting/payroll/form130/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: Tax deducted each quarter
- Static headings: Tax deducted each quarter
- Named form controls (including imported UI): None detected statically
- Direct guard calls: requireAccess("salary")
- Direct action imports: None
- Referenced tables (dependency closure): `acct_advance_transactions`, `acct_app_users`, `acct_attendance`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_cash_closings`, `acct_cash_deposits`, `acct_change_settlements`, `acct_customer_credits`, `acct_divisions`, `acct_document_sequences`, `acct_employee_pay_history`, `acct_employees`, `acct_expense_payments`, `acct_expenses`, `acct_fixed_assets`, `acct_funding_parties`, `acct_funding_transactions`, `acct_gst_payments`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_owner_money`, `acct_pay_components`, `acct_payslips`, `acct_purchase_headers`, `acct_purchase_payments`, `acct_salary_payments`, `acct_sales_headers`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_returns`, `acct_sessions`, `acct_staff_advance_recoveries`, `acct_staff_advances`, `acct_statutory_remittances`, `acct_stock_movements`, `acct_supplier_refunds`, `acct_tax_challans`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Payroll (pay the month)

- Route: `/accounting/payroll`
- Source: [src/app/(workspace)/accounting/payroll/page.tsx](../../src/app/(workspace)/accounting/payroll/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: Work out pay with PF, ESI, professional tax and income tax, then pay
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): `account`, `advance`, `back`, `how`, `month`, `paid_days`, `payslip_id`
- Direct guard calls: requireAccess("salary")
- Direct action imports: `@/lib/staff-paper-actions`, `@/lib/payroll-actions`
- Referenced tables (dependency closure): `acct_accounting_periods`, `acct_advance_transactions`, `acct_app_users`, `acct_attendance`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_cash_closings`, `acct_cash_deposits`, `acct_change_settlements`, `acct_customer_credits`, `acct_divisions`, `acct_document_sequences`, `acct_document_signatures`, `acct_employee_documents`, `acct_employee_pay_history`, `acct_employees`, `acct_expense_payments`, `acct_expense_shares`, `acct_expenses`, `acct_fixed_assets`, `acct_funding_parties`, `acct_funding_transactions`, `acct_gst_payments`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_letter_sends`, `acct_letter_templates`, `acct_owner_money`, `acct_pay_components`, `acct_payslips`, `acct_product_variants`, `acct_purchase_headers`, `acct_purchase_payments`, `acct_salary_payments`, `acct_sales_headers`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_returns`, `acct_sessions`, `acct_staff_advance_recoveries`, `acct_staff_advances`, `acct_staff_postings`, `acct_staff_shift_moves`, `acct_statutory_remittances`, `acct_stock_movements`, `acct_supplier_refunds`, `acct_suppliers`, `acct_tax_challans`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## /accounting/payroll/payslip/[id]

- Route: `/accounting/payroll/payslip/[id]`
- Source: [src/app/(workspace)/accounting/payroll/payslip/[id]/page.tsx](../../src/app/(workspace)/accounting/payroll/payslip/[id]/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: See page source and linked modules for redirect or dynamic content.
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): `back`, `payslip_id`
- Direct guard calls: requireAccess("salary")
- Direct action imports: `@/lib/staff-paper-actions`
- Referenced tables (dependency closure): `acct_advance_transactions`, `acct_app_users`, `acct_attendance`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_cash_closings`, `acct_cash_deposits`, `acct_change_settlements`, `acct_customer_credits`, `acct_divisions`, `acct_document_sequences`, `acct_document_signatures`, `acct_employee_documents`, `acct_employee_pay_history`, `acct_employees`, `acct_expense_payments`, `acct_expenses`, `acct_fixed_assets`, `acct_funding_parties`, `acct_funding_transactions`, `acct_gst_payments`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_letter_sends`, `acct_letter_templates`, `acct_owner_money`, `acct_pay_components`, `acct_payslips`, `acct_product_variants`, `acct_purchase_headers`, `acct_purchase_payments`, `acct_salary_payments`, `acct_sales_headers`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_returns`, `acct_sessions`, `acct_staff_advance_recoveries`, `acct_staff_advances`, `acct_stock_movements`, `acct_supplier_refunds`, `acct_suppliers`, `acct_tax_challans`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Payroll settings

- Route: `/accounting/payroll/settings`
- Source: [src/app/(workspace)/accounting/payroll/settings/page.tsx](../../src/app/(workspace)/accounting/payroll/settings/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: Switch PF, ESI, professional tax and TDS on; how a salary is split
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): `active`, `code`, `esi_wage`, `name`, `payroll_bonus_wage_cap`, `payroll_ctc_days`, `payroll_ctc_hours`, `payroll_pt_slabs`, `payroll_pt_state`, `payroll_tan`, `percent`, `pf_wage`
- Direct guard calls: requireAccess("salary")
- Direct action imports: `@/lib/payroll-actions`
- Referenced tables (dependency closure): `acct_accounting_periods`, `acct_advance_transactions`, `acct_app_users`, `acct_attendance`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_cash_closings`, `acct_cash_deposits`, `acct_change_settlements`, `acct_customer_credits`, `acct_divisions`, `acct_document_sequences`, `acct_employee_pay_history`, `acct_employees`, `acct_expense_payments`, `acct_expense_shares`, `acct_expenses`, `acct_fixed_assets`, `acct_funding_parties`, `acct_funding_transactions`, `acct_gst_payments`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_owner_money`, `acct_pay_components`, `acct_payslips`, `acct_purchase_headers`, `acct_purchase_payments`, `acct_salary_payments`, `acct_sales_headers`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_returns`, `acct_sessions`, `acct_staff_advance_recoveries`, `acct_staff_advances`, `acct_staff_postings`, `acct_staff_shift_moves`, `acct_statutory_remittances`, `acct_stock_movements`, `acct_supplier_refunds`, `acct_tax_challans`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Months and years

- Route: `/accounting/periods`
- Source: [src/app/(workspace)/accounting/periods/page.tsx](../../src/app/(workspace)/accounting/periods/page.tsx)
- Access: GROUP_OWNER (navigation default)
- Purpose: Open and close accounting months
- Static headings: Accounting Periods; Create Financial Year Periods; Financial Period Register
- Named form controls (including imported UI): `operation`, `period_id`, `reason`, `start_year`, `year`
- Direct guard calls: requireGroupOwner()
- Direct action imports: `@/lib/accounting-period-actions`, `@/lib/accounting-period-status-actions`
- Referenced tables (dependency closure): `acct_accounting_periods`, `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_financial_years`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Product groups

- Route: `/accounting/product-categories`
- Source: [src/app/(workspace)/accounting/product-categories/page.tsx](../../src/app/(workspace)/accounting/product-categories/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: Categories for products
- Static headings: Add Product Category; All Product Categories; Category Hierarchy; Product Groups; Starter product groups
- Named form controls (including imported UI): `branch`, `category_name`, `display_order`, `parent_category_id`
- Direct guard calls: requireAccess("products")
- Direct action imports: `@/lib/product-category-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_divisions`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_product_categories`, `acct_product_variants`, `acct_products`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_suppliers`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Product profit

- Route: `/accounting/product-profitability`
- Source: [src/app/(workspace)/accounting/product-profitability/page.tsx](../../src/app/(workspace)/accounting/product-profitability/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT, AUDITOR
- Purpose: Which products earn the most
- Static headings: Product Profitability & Stock Report
- Named form controls (including imported UI): None detected statically
- Direct guard calls: requireAccess("reports")
- Direct action imports: None
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_product_variants`, `acct_products`, `acct_sales_headers`, `acct_sales_lines`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## HSN codes and GST rates

- Route: `/accounting/products/gst`
- Source: [src/app/(workspace)/accounting/products/gst/page.tsx](../../src/app/(workspace)/accounting/products/gst/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: Tax details for each product (ready for GST)
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): `branch`
- Direct guard calls: requireAccess("products")
- Direct action imports: `@/lib/gst-actions`
- Referenced tables (dependency closure): `acct_account_map`, `acct_advance_transactions`, `acct_app_users`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_cash_closings`, `acct_cash_deposits`, `acct_change_settlements`, `acct_chart_of_accounts`, `acct_customer_credits`, `acct_customers`, `acct_divisions`, `acct_employees`, `acct_expense_payments`, `acct_expenses`, `acct_fixed_assets`, `acct_funding_transactions`, `acct_gst_payments`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_legal_businesses`, `acct_opening_balance_batches`, `acct_opening_balance_lines`, `acct_opening_investor_bank_balances`, `acct_owner_money`, `acct_product_variants`, `acct_products`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_lines`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_return_lines`, `acct_sales_returns`, `acct_sessions`, `acct_staff_advances`, `acct_stock_movements`, `acct_supplier_refunds`, `acct_supplier_returns`, `acct_suppliers`, `acct_tax_challans`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Products

- Route: `/accounting/products`
- Source: [src/app/(workspace)/accounting/products/page.tsx](../../src/app/(workspace)/accounting/products/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: Product list, sizes and colours
- Static headings: 1. Add Product; 2. Add Product Variant / SKU; Products
- Named form controls (including imported UI): `branch`, `brand_name`, `category_id`, `color_name`, `description`, `design_code`, `design_name`, `fabric`, `product_id`, `product_name`, `size_label`, `status`, `unit_of_measure`, `variant_id`
- Direct guard calls: requireAccess("products")
- Direct action imports: `@/lib/product-master-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_divisions`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_product_categories`, `acct_product_variants`, `acct_products`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_suppliers`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Quantity prices

- Route: `/accounting/products/quantity-prices`
- Source: [src/app/(workspace)/accounting/products/quantity-prices/page.tsx](../../src/app/(workspace)/accounting/products/quantity-prices/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: Lower price per piece when a customer buys more
- Static headings: One rule for every product; Own price for a product (optional); Quantity prices
- Named form controls (including imported UI): `branch`, `off10`, `off4`
- Direct guard calls: requireAccess("products")
- Direct action imports: `@/lib/qty-price-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_offer_products`, `acct_offers`, `acct_online_order_lines`, `acct_online_orders`, `acct_product_media`, `acct_product_variants`, `acct_products`, `acct_sales_headers`, `acct_selling_prices`, `acct_sessions`, `acct_stock_movements`, `acct_stock_transfer_lines`, `acct_stock_transfers`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Selling prices

- Route: `/accounting/products/selling-prices`
- Source: [src/app/(workspace)/accounting/products/selling-prices/page.tsx](../../src/app/(workspace)/accounting/products/selling-prices/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: Change the minimum, maximum and usual price of a product
- Static headings: Selling prices
- Named form controls (including imported UI): `apply_all`, `branch`, `max_pct`, `min_pct`, `round_step`
- Direct guard calls: requireAccess("products")
- Direct action imports: `@/lib/selling-price-actions`, `@/lib/price-settings-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_product_variants`, `acct_products`, `acct_sales_headers`, `acct_selling_prices`, `acct_sessions`, `acct_stock_movements`, `acct_stock_transfer_lines`, `acct_stock_transfers`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Print price stickers

- Route: `/accounting/products/stickers`
- Source: [src/app/(workspace)/accounting/products/stickers/page.tsx](../../src/app/(workspace)/accounting/products/stickers/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: Barcode stickers with price or secret code for items in stock
- Static headings: Choose from stock on hand; How one sticker looks
- Named form controls (including imported UI): `back`, `code_word`, `location`, `pick`, `shows`
- Direct guard calls: requireAccess("products")
- Direct action imports: `@/lib/price-settings-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_divisions`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_offer_products`, `acct_offers`, `acct_online_order_lines`, `acct_online_orders`, `acct_product_media`, `acct_product_variants`, `acct_products`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_sales_headers`, `acct_selling_prices`, `acct_sessions`, `acct_stock_movements`, `acct_stock_transfer_lines`, `acct_stock_transfers`, `acct_suppliers`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## All purchases

- Route: `/accounting/purchase-bills`
- Source: [src/app/(workspace)/accounting/purchase-bills/page.tsx](../../src/app/(workspace)/accounting/purchase-bills/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: Every supplier bill like the invoices list, and every item bought; search by supplier, bill or item
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): `from`, `q`, `status`, `tab`, `to`
- Direct guard calls: Inspect page dependencies / layout
- Direct action imports: None
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_divisions`, `acct_funding_parties`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_product_variants`, `acct_products`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_returns`, `acct_sessions`, `acct_stock_movements`, `acct_stock_transfers`, `acct_supplier_refunds`, `acct_supplier_returns`, `acct_suppliers`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Pay supplier bills

- Route: `/accounting/purchase-management`
- Source: [src/app/(workspace)/accounting/purchase-management/page.tsx](../../src/app/(workspace)/accounting/purchase-management/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: What you owe on each supplier bill, and paying it
- Static headings: Purchase Register; Record Payment; Supplier Bills and Payments
- Named form controls (including imported UI): `amount`, `confirm`, `evidence_reference`, `funding_agreement_id`, `funding_party_id`, `payer_name`, `payment_date`, `payment_id`, `payment_method`, `payment_reference`, `payment_source`, `purchase_id`, `remarks`, `return_to`, `source_bank_account_id`, `source_cash_account_id`
- Direct guard calls: requireAccess("purchases")
- Direct action imports: `@/lib/purchase-payment-actions`, `@/lib/purchase-payment-verification-actions`
- Referenced tables (dependency closure): `acct_advance_transactions`, `acct_app_users`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_cash_closings`, `acct_cash_deposits`, `acct_change_settlements`, `acct_customer_credits`, `acct_divisions`, `acct_employees`, `acct_expense_payments`, `acct_expenses`, `acct_fixed_assets`, `acct_funding_agreements`, `acct_funding_parties`, `acct_funding_transactions`, `acct_gst_payments`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_opening_balance_batches`, `acct_owner_money`, `acct_product_variants`, `acct_products`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_returns`, `acct_sessions`, `acct_staff_advances`, `acct_stock_movements`, `acct_stock_transfers`, `acct_supplier_refunds`, `acct_supplier_returns`, `acct_suppliers`, `acct_tax_challans`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Next step

- Route: `/accounting/purchase-orders/[id]`
- Source: [src/app/(workspace)/accounting/purchase-orders/[id]/page.tsx](../../src/app/(workspace)/accounting/purchase-orders/[id]/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: Next step; Purchases from this order
- Static headings: Next step; Purchases from this order
- Named form controls (including imported UI): `expected_date`, `location_id`, `order_date`, `order_id`, `remarks`, `supplier_id`
- Direct guard calls: requireAccess("purchases")
- Direct action imports: `@/lib/purchase-order-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_divisions`, `acct_document_sequences`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_operation_keys`, `acct_product_variants`, `acct_products`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_order_lines`, `acct_purchase_orders`, `acct_sales_headers`, `acct_sales_returns`, `acct_sessions`, `acct_stock_movements`, `acct_suppliers`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## New purchase order

- Route: `/accounting/purchase-orders/new`
- Source: [src/app/(workspace)/accounting/purchase-orders/new/page.tsx](../../src/app/(workspace)/accounting/purchase-orders/new/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: New purchase order
- Static headings: New purchase order
- Named form controls (including imported UI): `expected_date`, `location_id`, `order_date`, `order_id`, `remarks`, `supplier_id`
- Direct guard calls: requireAccess("purchases")
- Direct action imports: None
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_divisions`, `acct_document_sequences`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_operation_keys`, `acct_product_variants`, `acct_products`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_order_lines`, `acct_purchase_orders`, `acct_sales_headers`, `acct_sales_returns`, `acct_sessions`, `acct_stock_movements`, `acct_suppliers`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Purchase orders

- Route: `/accounting/purchase-orders`
- Source: [src/app/(workspace)/accounting/purchase-orders/page.tsx](../../src/app/(workspace)/accounting/purchase-orders/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: Order from a supplier, then turn it into a purchase when goods arrive
- Static headings: Purchase orders
- Named form controls (including imported UI): None detected statically
- Direct guard calls: requireAccess("purchases")
- Direct action imports: None
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_divisions`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_purchase_order_lines`, `acct_purchase_orders`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_suppliers`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Pay the supplier

- Route: `/accounting/purchases/[id]`
- Source: [src/app/(workspace)/accounting/purchases/[id]/page.tsx](../../src/app/(workspace)/accounting/purchases/[id]/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: Pay the supplier; Purchase Details; Purchase Items; Receive goods; Supplier Payments
- Static headings: Pay the supplier; Purchase Details; Purchase Items; Receive goods; Supplier Payments
- Named form controls (including imported UI): `amount`, `confirm`, `paid_from`, `payment_date`, `payment_method`, `payment_reference`, `purchase_id`, `received_date`, `return_to`
- Direct guard calls: Inspect page dependencies / layout
- Direct action imports: `@/lib/purchase-payment-actions`, `@/lib/goods-receipt-actions`
- Referenced tables (dependency closure): `acct_accounting_periods`, `acct_advance_transactions`, `acct_agreement_versions`, `acct_app_users`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_cash_closings`, `acct_cash_deposits`, `acct_change_settlements`, `acct_customer_credits`, `acct_customers`, `acct_divisions`, `acct_employees`, `acct_expense_payments`, `acct_expenses`, `acct_financial_years`, `acct_fixed_assets`, `acct_funding_agreements`, `acct_funding_parties`, `acct_funding_transactions`, `acct_gst_payments`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_post_sequences`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_owner_money`, `acct_party_setoff_lines`, `acct_party_setoffs`, `acct_product_variants`, `acct_products`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_order_lines`, `acct_purchase_orders`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_lines`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_return_lines`, `acct_sales_returns`, `acct_sessions`, `acct_staff_advances`, `acct_stock_batches`, `acct_stock_events`, `acct_stock_movements`, `acct_stock_transfers`, `acct_supplier_refunds`, `acct_supplier_returns`, `acct_suppliers`, `acct_tax_challans`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Payment History &amp; Verification

- Route: `/accounting/purchases/[id]/payments`
- Source: [src/app/(workspace)/accounting/purchases/[id]/payments/page.tsx](../../src/app/(workspace)/accounting/purchases/[id]/payments/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: Payment History &amp; Verification; Payment Summary; Purchase Payments; Record Purchase Payment
- Static headings: Payment History &amp; Verification; Payment Summary; Purchase Payments; Record Purchase Payment
- Named form controls (including imported UI): `amount`, `confirm`, `evidence_reference`, `funding_agreement_id`, `funding_party_id`, `investor_bank_id`, `payer_name`, `payment_date`, `payment_id`, `payment_method`, `payment_reference`, `payment_source`, `purchase_id`, `reason`, `remarks`, `source_bank_account_id`, `source_cash_account_id`
- Direct guard calls: requireAccess("purchases")
- Direct action imports: `@/lib/purchase-payment-split-actions`, `@/lib/purchase-payment-actions`, `@/lib/purchase-payment-verification-actions`
- Referenced tables (dependency closure): `acct_advance_transactions`, `acct_app_users`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_cash_closings`, `acct_cash_deposits`, `acct_change_settlements`, `acct_customer_credits`, `acct_divisions`, `acct_employees`, `acct_expense_payments`, `acct_expenses`, `acct_fixed_assets`, `acct_funding_agreements`, `acct_funding_parties`, `acct_funding_transactions`, `acct_gst_payments`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_opening_balance_batches`, `acct_owner_money`, `acct_product_variants`, `acct_products`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_returns`, `acct_sessions`, `acct_staff_advances`, `acct_stock_movements`, `acct_stock_transfers`, `acct_supplier_refunds`, `acct_supplier_returns`, `acct_suppliers`, `acct_tax_challans`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Buy stock (purchases)

- Route: `/accounting/purchases`
- Source: [src/app/(workspace)/accounting/purchases/page.tsx](../../src/app/(workspace)/accounting/purchases/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: Type a supplier's bill, add new items and selling prices; receive the goods when they arrive
- Static headings: Buy Stock (Purchases); Recent Purchases; Setup Required
- Named form controls (including imported UI): `bill_tax_total`, `brought_by`, `invoice_date`, `location_id`, `purchase_id`, `remarks`, `report_ids`, `submit_token`, `supplier_id`, `supplier_invoice_no`
- Direct guard calls: Inspect page dependencies / layout
- Direct action imports: None
- Referenced tables (dependency closure): `acct_accounting_periods`, `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_customers`, `acct_divisions`, `acct_document_sequences`, `acct_expenses`, `acct_financial_years`, `acct_funding_agreements`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_post_sequences`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_opening_stock`, `acct_operation_keys`, `acct_product_categories`, `acct_product_variants`, `acct_products`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_order_lines`, `acct_purchase_orders`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_lines`, `acct_sales_return_lines`, `acct_sales_returns`, `acct_selling_prices`, `acct_sessions`, `acct_stock_batches`, `acct_stock_drafts`, `acct_stock_movements`, `acct_supplier_returns`, `acct_suppliers`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Books check

- Route: `/accounting/reconciliation`
- Source: [src/app/(workspace)/accounting/reconciliation/page.tsx](../../src/app/(workspace)/accounting/reconciliation/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT, AUDITOR
- Purpose: Do the books agree with the records, account by account
- Static headings: Books check
- Named form controls (including imported UI): None detected statically
- Direct guard calls: requireAccess("reports")
- Direct action imports: None
- Referenced tables (dependency closure): `acct_account_map`, `acct_advance_transactions`, `acct_advances`, `acct_app_users`, `acct_asset_dep_runs`, `acct_asset_depreciation`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_cash_closings`, `acct_cash_deposits`, `acct_change_settlements`, `acct_chart_of_accounts`, `acct_customer_credits`, `acct_customers`, `acct_employees`, `acct_expense_payments`, `acct_expense_shares`, `acct_expenses`, `acct_fixed_assets`, `acct_free_stock`, `acct_funding_agreements`, `acct_funding_transactions`, `acct_gst_payments`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_opening_balance_batches`, `acct_opening_balance_lines`, `acct_opening_stock`, `acct_owner_money`, `acct_party_setoff_lines`, `acct_party_setoffs`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_lines`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_return_lines`, `acct_sales_returns`, `acct_sessions`, `acct_staff_advances`, `acct_stock_damages`, `acct_stock_finds`, `acct_stock_movements`, `acct_supplier_refunds`, `acct_supplier_returns`, `acct_suppliers`, `acct_tax_challans`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Registrations and portal logins

- Route: `/accounting/registrations`
- Source: [src/app/(workspace)/accounting/registrations/page.tsx](../../src/app/(workspace)/accounting/registrations/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: PF, ESI, GST, income tax numbers, logins and passwords (encrypted)
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): `id`, `kind`, `label`, `login_id`, `note`, `password`, `portal_url`, `registered_on`, `registration_no`, `renewal_due`
- Direct guard calls: requireAccess("tax")
- Direct action imports: `@/lib/registration-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_sales_headers`, `acct_sessions`, `acct_statutory_login_views`, `acct_statutory_logins`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Reporting structure

- Route: `/accounting/reporting`
- Source: [src/app/(workspace)/accounting/reporting/page.tsx](../../src/app/(workspace)/accounting/reporting/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: Who reports to whom, each seat's responsibilities, approved revisions (ISO 9001)
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): `acting`, `acting_approved_by`, `acting_approved_on`, `approved_by`, `approved_on`, `effective_from`, `file`, `functional_note`, `functional_to`, `holder`, `id`, `reports_to`, `responsibility`, `staffing`, `summary`, `title`, `unit`, `unit_other`
- Direct guard calls: requireAccess("salary")
- Direct action imports: `@/lib/reporting-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_divisions`, `acct_employees`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_position_changes`, `acct_position_revisions`, `acct_positions`, `acct_product_variants`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_suppliers`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Profit and balance sheet

- Route: `/accounting/reports`
- Source: [src/app/(workspace)/accounting/reports/page.tsx](../../src/app/(workspace)/accounting/reports/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT, AUDITOR
- Purpose: Gross, operating and net profit; what the business owns and owes
- Static headings: Reports
- Named form controls (including imported UI): `from`, `mode`, `to`
- Direct guard calls: requireAccess("reports")
- Direct action imports: `@/lib/ledger-sync-actions`, `@/lib/ledger-sync-actions`
- Referenced tables (dependency closure): `acct_account_map`, `acct_accounting_periods`, `acct_advance_transactions`, `acct_advances`, `acct_app_users`, `acct_asset_dep_runs`, `acct_asset_depreciation`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_cash_closings`, `acct_cash_deposits`, `acct_change_settlements`, `acct_chart_of_accounts`, `acct_customer_credits`, `acct_customers`, `acct_divisions`, `acct_employees`, `acct_expense_payments`, `acct_expense_shares`, `acct_expenses`, `acct_financial_years`, `acct_fixed_assets`, `acct_free_stock`, `acct_funding_agreements`, `acct_funding_transactions`, `acct_gst_payments`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_post_sequences`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_opening_balance_batches`, `acct_opening_balance_lines`, `acct_opening_investor_bank_balances`, `acct_opening_stock`, `acct_owner_money`, `acct_party_setoff_lines`, `acct_party_setoffs`, `acct_posting_failures`, `acct_product_categories`, `acct_product_variants`, `acct_products`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_lines`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_return_lines`, `acct_sales_returns`, `acct_sessions`, `acct_staff_advances`, `acct_stock_damages`, `acct_stock_finds`, `acct_stock_movements`, `acct_supplier_refunds`, `acct_supplier_returns`, `acct_suppliers`, `acct_tax_challans`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Requests and approvals

- Route: `/accounting/requests`
- Source: [src/app/(workspace)/accounting/requests/page.tsx](../../src/app/(workspace)/accounting/requests/page.tsx)
- Access: GROUP_OWNER (navigation default)
- Purpose: Leave, attendance corrections, days at another branch, advances; managers answer here
- Static headings: Answered recently; My requests; Waiting for an answer; What do you need?
- Named form controls (including imported UI): `amount`, `branch_id`, `day_status`, `decision`, `employee_id`, `from_date`, `kind`, `note`, `reason`, `request_id`, `to_date`
- Direct guard calls: requireUser()
- Direct action imports: `@/lib/staff-request-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_attendance`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_employees`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_salary_payments`, `acct_sales_headers`, `acct_sessions`, `acct_staff_requests`, `acct_staff_shift_moves`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Returns and refunds

- Route: `/accounting/returns`
- Source: [src/app/(workspace)/accounting/returns/page.tsx](../../src/app/(workspace)/accounting/returns/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT, CASHIER, DIVISION_MANAGER
- Purpose: Customer returns, refunds, damaged stock
- Static headings: 1. Customer return; 2. Damaged or lost stock; Refunds paid; Returns and refunds owed; Returns, Refunds and Damaged Stock
- Named form controls (including imported UI): `amount`, `cash_notes`, `damage_date`, `damage_id`, `exchange`, `location_id`, `quantity`, `reason`, `refund_date`, `refund_delivery`, `refund_id`, `refund_now`, `remarks`, `return_date`, `return_id`, `sale`, `sale_id`, `variant_id`
- Direct guard calls: requireAccess("returns")
- Direct action imports: `@/lib/returns-actions`, `@/lib/write-off-cancel-actions`
- Referenced tables (dependency closure): `acct_accounting_periods`, `acct_advance_transactions`, `acct_app_users`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_cash_closings`, `acct_cash_deposits`, `acct_cash_note_log`, `acct_change_settlements`, `acct_customer_credits`, `acct_customers`, `acct_divisions`, `acct_document_sequences`, `acct_employees`, `acct_expense_payments`, `acct_expenses`, `acct_financial_years`, `acct_fixed_assets`, `acct_funding_transactions`, `acct_gst_payments`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_post_sequences`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_owner_money`, `acct_product_variants`, `acct_products`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_lines`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_return_lines`, `acct_sales_returns`, `acct_sessions`, `acct_staff_advances`, `acct_stock_batches`, `acct_stock_count_lines`, `acct_stock_damages`, `acct_stock_movements`, `acct_supplier_refunds`, `acct_suppliers`, `acct_tax_challans`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## /accounting/salaries/[id]/letters

- Route: `/accounting/salaries/[id]/letters`
- Source: [src/app/(workspace)/accounting/salaries/[id]/letters/page.tsx](../../src/app/(workspace)/accounting/salaries/[id]/letters/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: See page source and linked modules for redirect or dynamic content.
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): `effective`, `employee_id`, `hours`, `leaves`, `month`, `new_salary`, `notice`, `off`, `probation`, `reason`, `title`, `type`
- Direct guard calls: requireAccess("salary")
- Direct action imports: `@/lib/staff-paper-actions`
- Referenced tables (dependency closure): `acct_advance_transactions`, `acct_app_users`, `acct_attendance`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_cash_closings`, `acct_cash_deposits`, `acct_change_settlements`, `acct_customer_credits`, `acct_divisions`, `acct_document_sequences`, `acct_document_signatures`, `acct_employee_documents`, `acct_employee_pay_history`, `acct_employees`, `acct_expense_payments`, `acct_expenses`, `acct_fixed_assets`, `acct_funding_parties`, `acct_funding_transactions`, `acct_gst_payments`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_letter_sends`, `acct_letter_templates`, `acct_owner_money`, `acct_pay_components`, `acct_payslips`, `acct_product_variants`, `acct_purchase_headers`, `acct_purchase_payments`, `acct_salary_payments`, `acct_sales_headers`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_returns`, `acct_sessions`, `acct_staff_advance_recoveries`, `acct_staff_advances`, `acct_stock_movements`, `acct_supplier_refunds`, `acct_suppliers`, `acct_tax_challans`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Change the pay

- Route: `/accounting/salaries/[id]`
- Source: [src/app/(workspace)/accounting/salaries/[id]/page.tsx](../../src/app/(workspace)/accounting/salaries/[id]/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: Change the pay; Contact and job details (for letters); Joined, notice and leaving; Login to the app; PF, ESI and income tax; Pay changes; Payslips; Salary advances; Salary and cost to company (CTC); Salary paid; Type of work and attendance
- Static headings: Change the pay; Contact and job details (for letters); Joined, notice and leaving; Login to the app; PF, ESI and income tax; Pay changes; Payslips; Salary advances; Salary and cost to company (CTC); Salary paid; Type of work and attendance
- Named form controls (including imported UI): `aadhaar`, `back`, `ctc`, `daily_wage`, `date_of_birth`, `department`, `effective_from`, `email`, `employee_id`, `employment_type`, `esi_member`, `esi_number`, `file`, `from_date`, `home_address`, `hourly_rate`, `joined_on`, `kind`, `label`, `left_on`, `manager_id`, `monthly_salary`, `name_as_per_uan`, `note`, `notice_given_on`, `old_regime_deductions`, `pan`, `paper_id`, `pf_member`, `photo`, `place`, `pt_applicable`, `replace`, `reports_to`, `role`, `send_id`, `sign_in_with`, `signed_copy`, `status`, `tax_regime`, `uan`, `whatsapp_number`, `works_in`
- Direct guard calls: requireAccess("salary")
- Direct action imports: `@/lib/staff-login-actions`, `@/lib/staff-record-actions`, `@/lib/payroll-actions`, `@/lib/salary-actions`, `@/lib/staff-paper-actions`
- Referenced tables (dependency closure): `acct_accounting_periods`, `acct_advance_transactions`, `acct_app_users`, `acct_attendance`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_cash_closings`, `acct_cash_deposits`, `acct_change_settlements`, `acct_customer_credits`, `acct_divisions`, `acct_document_sequences`, `acct_document_signatures`, `acct_employee_documents`, `acct_employee_pay_history`, `acct_employees`, `acct_expense_payments`, `acct_expense_shares`, `acct_expenses`, `acct_fixed_assets`, `acct_funding_parties`, `acct_funding_transactions`, `acct_gst_payments`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_letter_sends`, `acct_letter_templates`, `acct_owner_money`, `acct_pay_components`, `acct_payslips`, `acct_positions`, `acct_product_variants`, `acct_purchase_headers`, `acct_purchase_payments`, `acct_salary_payments`, `acct_sales_headers`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_returns`, `acct_sessions`, `acct_staff_advance_recoveries`, `acct_staff_advances`, `acct_staff_postings`, `acct_staff_shift_moves`, `acct_statutory_logins`, `acct_statutory_remittances`, `acct_stock_movements`, `acct_supplier_refunds`, `acct_suppliers`, `acct_tax_challans`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Staff records

- Route: `/accounting/salaries`
- Source: [src/app/(workspace)/accounting/salaries/page.tsx](../../src/app/(workspace)/accounting/salaries/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: People, salaries, joining and leaving, letters
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): `branch_id`, `daily_wage`, `employment_type`, `full_name`, `hourly_rate`, `job_title`, `joined_on`, `month`, `monthly_salary`, `phone`, `whatsapp_number`
- Direct guard calls: requireAccess("salary")
- Direct action imports: `@/lib/salary-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_attendance`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_divisions`, `acct_employee_pay_history`, `acct_employees`, `acct_expense_shares`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_letter_sends`, `acct_product_variants`, `acct_salary_payments`, `acct_sales_headers`, `acct_sessions`, `acct_staff_advance_recoveries`, `acct_staff_advances`, `acct_staff_postings`, `acct_staff_shift_moves`, `acct_stock_movements`, `acct_suppliers`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Shift roster

- Route: `/accounting/salaries/roster`
- Source: [src/app/(workspace)/accounting/salaries/roster/page.tsx](../../src/app/(workspace)/accounting/salaries/roster/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: Days someone worked at another branch, so the salary counts there
- Static headings: Mark days at another branch
- Named form controls (including imported UI): `branch_id`, `employee_id`, `from`, `move_id`, `to`
- Direct guard calls: requireAccess("salary")
- Direct action imports: `@/lib/staff-posting-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_attendance`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_divisions`, `acct_employees`, `acct_expense_shares`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_salary_payments`, `acct_sales_headers`, `acct_sessions`, `acct_staff_postings`, `acct_staff_shift_moves`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Sales and purchase report

- Route: `/accounting/sales-purchase-report`
- Source: [src/app/(workspace)/accounting/sales-purchase-report/page.tsx](../../src/app/(workspace)/accounting/sales-purchase-report/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT, AUDITOR
- Purpose: Day-by-day sales, purchases and profit
- Static headings: Financial years; Sales, Purchase & Daily Profit
- Named form controls (including imported UI): `branch`, `division`, `month`, `type`, `year`
- Direct guard calls: requireAccess("reports")
- Direct action imports: None
- Referenced tables (dependency closure): `acct_account_map`, `acct_accounting_periods`, `acct_advance_transactions`, `acct_advances`, `acct_app_users`, `acct_asset_dep_runs`, `acct_asset_depreciation`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_cash_closings`, `acct_cash_deposits`, `acct_change_settlements`, `acct_chart_of_accounts`, `acct_customer_credits`, `acct_customers`, `acct_divisions`, `acct_employees`, `acct_expense_payments`, `acct_expense_shares`, `acct_expenses`, `acct_financial_years`, `acct_fixed_assets`, `acct_free_stock`, `acct_funding_agreements`, `acct_funding_transactions`, `acct_gst_payments`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_opening_balance_batches`, `acct_opening_balance_lines`, `acct_opening_investor_bank_balances`, `acct_opening_stock`, `acct_owner_money`, `acct_party_setoff_lines`, `acct_party_setoffs`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_lines`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_return_lines`, `acct_sales_returns`, `acct_sessions`, `acct_staff_advances`, `acct_stock_damages`, `acct_stock_finds`, `acct_stock_movements`, `acct_supplier_refunds`, `acct_supplier_returns`, `acct_suppliers`, `acct_tax_challans`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Payment Details

- Route: `/accounting/sales/[id]`
- Source: [src/app/(workspace)/accounting/sales/[id]/page.tsx](../../src/app/(workspace)/accounting/sales/[id]/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT, CASHIER, DIVISION_MANAGER
- Purpose: Payment Details; Returns on this bill
- Static headings: Payment Details; Returns on this bill
- Named form controls (including imported UI): `account`, `address`, `amount`, `cash_notes`, `method`, `money`, `op`, `payment_date`, `payment_id`, `phone`, `reason`, `reference`, `sale_id`, `submit_token`, `why`
- Direct guard calls: requireAccess("sales")
- Direct action imports: `@/lib/sales-actions`, `@/lib/customer-credit-actions`, `@/lib/sale-payment-actions`, `@/lib/sale-cancel-actions`, `@/lib/customer-merge-actions`
- Referenced tables (dependency closure): `acct_accounting_periods`, `acct_advance_transactions`, `acct_app_users`, `acct_approval_handouts`, `acct_approval_items`, `acct_attendance`, `acct_audit_events`, `acct_bank_accounts`, `acct_bill_terms`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_cash_closings`, `acct_cash_deposits`, `acct_cash_note_log`, `acct_change_settlements`, `acct_coupons`, `acct_customer_credits`, `acct_customer_messages`, `acct_customers`, `acct_divisions`, `acct_document_copies`, `acct_document_log`, `acct_document_sequences`, `acct_employee_pay_history`, `acct_employees`, `acct_expense_payments`, `acct_expenses`, `acct_financial_years`, `acct_fixed_assets`, `acct_free_stock`, `acct_funding_parties`, `acct_funding_transactions`, `acct_gst_payments`, `acct_inventory_locations`, `acct_invoice_shares`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_post_sequences`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_letter_templates`, `acct_online_orders`, `acct_operation_keys`, `acct_owner_money`, `acct_party_setoff_lines`, `acct_party_setoffs`, `acct_pay_components`, `acct_payslips`, `acct_product_variants`, `acct_products`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_payments`, `acct_salary_payments`, `acct_sale_rewards`, `acct_sales_headers`, `acct_sales_lines`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_return_lines`, `acct_sales_returns`, `acct_selling_prices`, `acct_serials`, `acct_sessions`, `acct_staff_advance_recoveries`, `acct_staff_advances`, `acct_stock_batches`, `acct_stock_drafts`, `acct_stock_movements`, `acct_stock_transfer_lines`, `acct_stock_transfers`, `acct_supplier_refunds`, `acct_supplier_returns`, `acct_suppliers`, `acct_tax_challans`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`, `acct_wa_delivery`

## New sale / bill

- Route: `/accounting/sales`
- Source: [src/app/(workspace)/accounting/sales/page.tsx](../../src/app/(workspace)/accounting/sales/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT, CASHIER, DIVISION_MANAGER
- Purpose: Make a bill and take payment
- Static headings: Recent Sales & Invoices; Recorded Payments; Sales and Billing
- Named form controls (including imported UI): `approval_item_ids`, `branch_id`, `buyer_gstin`, `confirm_draft_id`, `coupon_code`, `customer_address`, `customer_name`, `customer_phone`, `customer_type`, `exchange_return_id`, `helper`, `invoice_date`, `invoice_discount`, `lines_json`, `mode`, `online_order_id`, `payment_edits_json`, `payments_json`, `place_of_supply`, `points_used`, `remarks`, `report_id`, `sale_id`, `shipping_charge`, `sold_by`, `submit_token`
- Direct guard calls: requireAccess("sales")
- Direct action imports: None
- Referenced tables (dependency closure): `acct_accounting_periods`, `acct_app_users`, `acct_approval_handouts`, `acct_approval_items`, `acct_audit_events`, `acct_bank_accounts`, `acct_bill_terms`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_cash_note_log`, `acct_change_settlements`, `acct_coupons`, `acct_customer_credits`, `acct_customers`, `acct_divisions`, `acct_document_sequences`, `acct_employees`, `acct_expense_payments`, `acct_expenses`, `acct_financial_years`, `acct_funding_parties`, `acct_inventory_locations`, `acct_invoice_shares`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_post_sequences`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_offer_products`, `acct_offers`, `acct_online_order_lines`, `acct_online_orders`, `acct_party_setoff_lines`, `acct_party_setoffs`, `acct_product_media`, `acct_product_variants`, `acct_products`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_payments`, `acct_sale_rewards`, `acct_sales_headers`, `acct_sales_lines`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_return_lines`, `acct_sales_returns`, `acct_selling_prices`, `acct_serials`, `acct_sessions`, `acct_stock_batches`, `acct_stock_drafts`, `acct_stock_movements`, `acct_stock_transfer_lines`, `acct_stock_transfers`, `acct_supplier_refunds`, `acct_supplier_returns`, `acct_suppliers`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Two-step login

- Route: `/accounting/security`
- Source: [src/app/(workspace)/accounting/security/page.tsx](../../src/app/(workspace)/accounting/security/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: Authenticator code after your password
- Static headings: Step 1: scan this in your authenticator app; Step 2: type the 6-digit code the app shows; Two-step login; Your backup codes — save them now
- Named form controls (including imported UI): `code`
- Direct guard calls: requireUser()
- Direct action imports: `@/lib/two-step-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_login_challenges`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_backup_codes`, `acct_user_permissions`, `acct_user_scopes`, `acct_user_totp`

## Piece labels

- Route: `/accounting/serials/labels`
- Source: [src/app/(workspace)/accounting/serials/labels/page.tsx](../../src/app/(workspace)/accounting/serials/labels/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: Piece labels
- Static headings: Piece labels
- Named form controls (including imported UI): None detected statically
- Direct guard calls: requireAccess("products")
- Direct action imports: None
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_product_variants`, `acct_products`, `acct_sales_headers`, `acct_serials`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Piece tracking

- Route: `/accounting/serials`
- Source: [src/app/(workspace)/accounting/serials/page.tsx](../../src/app/(workspace)/accounting/serials/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: Give one-of-a-kind pieces their own code
- Static headings: All pieces (latest 400); Items tracked piece by piece; Piece by piece (serial) tracking
- Named form controls (including imported UI): `count`, `on`, `serial_id`, `variant_id`
- Direct guard calls: requireAccess("products")
- Direct action imports: `@/lib/serial-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_product_variants`, `acct_products`, `acct_sales_headers`, `acct_serials`, `acct_sessions`, `acct_stock_movements`, `acct_suppliers`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Website customers

- Route: `/accounting/shop-customers`
- Source: [src/app/(workspace)/accounting/shop-customers/page.tsx](../../src/app/(workspace)/accounting/shop-customers/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT, CASHIER
- Purpose: People with an account on the website
- Static headings: Website customers
- Named form controls (including imported UI): `customer_id`, `op`, `q`
- Direct guard calls: requireAccess("online_orders")
- Direct action imports: `@/lib/shop-customer-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_offer_products`, `acct_offers`, `acct_online_order_lines`, `acct_online_orders`, `acct_product_media`, `acct_product_variants`, `acct_products`, `acct_sales_headers`, `acct_selling_prices`, `acct_sessions`, `acct_shop_customers`, `acct_shop_password_resets`, `acct_shop_sessions`, `acct_stock_movements`, `acct_stock_transfer_lines`, `acct_stock_transfers`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Shop spending

- Route: `/accounting/shop-spending`
- Source: [src/app/(workspace)/accounting/shop-spending/page.tsx](../../src/app/(workspace)/accounting/shop-spending/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT, CASHIER, DIVISION_MANAGER
- Purpose: Note small cash spending: auto, tea, packing, repairs
- Static headings: Last 7 days; Shop spending
- Named form controls (including imported UI): `amount`, `cash_notes`, `kind`, `note`, `paid_from`, `payee`, `payment_method`, `submit_token`
- Direct guard calls: requireAccess("shop_spending")
- Direct action imports: `@/lib/shop-spending-actions`
- Referenced tables (dependency closure): `acct_advance_transactions`, `acct_app_users`, `acct_approval_requests`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_cash_closings`, `acct_cash_deposits`, `acct_cash_note_log`, `acct_change_settlements`, `acct_chart_of_accounts`, `acct_customer_credits`, `acct_customers`, `acct_divisions`, `acct_document_sequences`, `acct_employees`, `acct_expense_payments`, `acct_expenses`, `acct_fixed_assets`, `acct_funding_agreements`, `acct_funding_parties`, `acct_funding_transactions`, `acct_gst_payments`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_operation_keys`, `acct_owner_accounts`, `acct_owner_money`, `acct_product_variants`, `acct_products`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_lines`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_return_lines`, `acct_sales_returns`, `acct_scheduled_payments`, `acct_sessions`, `acct_staff_advances`, `acct_stock_movements`, `acct_stock_transfers`, `acct_supplier_refunds`, `acct_supplier_returns`, `acct_suppliers`, `acct_tax_challans`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Signature

- Route: `/accounting/signature`
- Source: [src/app/(workspace)/accounting/signature/page.tsx](../../src/app/(workspace)/accounting/signature/page.tsx)
- Access: GROUP_OWNER (navigation default)
- Purpose: Your electronic signature on payslips, letters and vouchers
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): `name`, `signature`, `title`
- Direct guard calls: requireGroupOwner()
- Direct action imports: `@/lib/esign-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_document_signatures`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Staff advances

- Route: `/accounting/staff-advances`
- Source: [src/app/(workspace)/accounting/staff-advances/page.tsx](../../src/app/(workspace)/accounting/staff-advances/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: Money given to staff before payday, taken off their salary
- Static headings: Give an advance; History; Staff advances; Who owes the business
- Named form controls (including imported UI): `account`, `amount`, `cash_notes`, `employee_id`, `given_on`, `how`, `instalment`, `mode`, `note`, `request_id`, `submit_token`
- Direct guard calls: requireAccess("salary")
- Direct action imports: `@/lib/staff-advance-actions`
- Referenced tables (dependency closure): `acct_advance_transactions`, `acct_app_users`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_cash_closings`, `acct_cash_deposits`, `acct_cash_note_log`, `acct_change_settlements`, `acct_customer_credits`, `acct_employees`, `acct_expense_payments`, `acct_expenses`, `acct_fixed_assets`, `acct_funding_parties`, `acct_funding_transactions`, `acct_gst_payments`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_operation_keys`, `acct_owner_money`, `acct_product_variants`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sessions`, `acct_staff_advance_recoveries`, `acct_staff_advances`, `acct_staff_requests`, `acct_stock_movements`, `acct_supplier_refunds`, `acct_suppliers`, `acct_tax_challans`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Staff Awards

- Route: `/accounting/staff-performance/awards`
- Source: [src/app/(workspace)/accounting/staff-performance/awards/page.tsx](../../src/app/(workspace)/accounting/staff-performance/awards/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: Staff Awards; Thank you, team
- Static headings: Staff Awards; Thank you, team
- Named form controls (including imported UI): None detected statically
- Direct guard calls: requireAccess("salary")
- Direct action imports: None
- Referenced tables (dependency closure): `acct_app_users`, `acct_attendance`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_employees`, `acct_expense_shares`, `acct_expenses`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_payslips`, `acct_sales_headers`, `acct_sales_lines`, `acct_sales_payments`, `acct_sales_return_lines`, `acct_sales_returns`, `acct_sessions`, `acct_staff_targets`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Performance and awards

- Route: `/accounting/staff-performance`
- Source: [src/app/(workspace)/accounting/staff-performance/page.tsx](../../src/app/(workspace)/accounting/staff-performance/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: Sales per person, ROI (sales for each rupee of cost), targets and award winners every quarter, half year and year
- Static headings: Branches; Staff
- Named form controls (including imported UI): None detected statically
- Direct guard calls: requireAccess("salary")
- Direct action imports: None
- Referenced tables (dependency closure): `acct_app_users`, `acct_attendance`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_employees`, `acct_expense_shares`, `acct_expenses`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_payslips`, `acct_sales_headers`, `acct_sales_lines`, `acct_sales_payments`, `acct_sales_return_lines`, `acct_sales_returns`, `acct_sessions`, `acct_staff_targets`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## /accounting/staff-performance/targets

- Route: `/accounting/staff-performance/targets`
- Source: [src/app/(workspace)/accounting/staff-performance/targets/page.tsx](../../src/app/(workspace)/accounting/staff-performance/targets/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: See page source and linked modules for redirect or dynamic content.
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): `month`
- Direct guard calls: requireAccess("salary")
- Direct action imports: `@/lib/staff-target-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_employees`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_sales_headers`, `acct_sessions`, `acct_staff_targets`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Count stock

- Route: `/accounting/stock-count`
- Source: [src/app/(workspace)/accounting/stock-count/page.tsx](../../src/app/(workspace)/accounting/stock-count/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT, CASHIER, DIVISION_MANAGER
- Purpose: Count what is on the shelf and compare with the books
- Static headings: Count stock; Earlier counts; Extra (you counted more than the books say); Short (books say more than you counted)
- Named form controls (including imported UI): `count_id`, `counted_${hit.id}`, `location`, `location_id`, `note`, `q`
- Direct guard calls: requireAccess("stock_count")
- Direct action imports: `@/lib/stock-count-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_divisions`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_product_variants`, `acct_products`, `acct_sales_headers`, `acct_sessions`, `acct_stock_batches`, `acct_stock_count_lines`, `acct_stock_counts`, `acct_stock_damages`, `acct_stock_finds`, `acct_stock_movements`, `acct_suppliers`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Staff stock reports

- Route: `/accounting/stock-reports`
- Source: [src/app/(workspace)/accounting/stock-reports/page.tsx](../../src/app/(workspace)/accounting/stock-reports/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT, DIVISION_MANAGER
- Purpose: Approve what staff report on WhatsApp
- Static headings: One-time set-up for automatic WhatsApp; Paste a message; Recently handled; Staff stock reports; Staff who can report
- Named form controls (including imported UI): `full_name`, `id`, `location_id`, `message`, `phone`
- Direct guard calls: requireAccess("stock")
- Direct action imports: `@/lib/stock-report-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_product_variants`, `acct_sales_headers`, `acct_sessions`, `acct_stock_batches`, `acct_stock_damages`, `acct_stock_drafts`, `acct_stock_movements`, `acct_stock_reporters`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Move stock

- Route: `/accounting/stock-transfers`
- Source: [src/app/(workspace)/accounting/stock-transfers/page.tsx](../../src/app/(workspace)/accounting/stock-transfers/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: Send stock between warehouse and shops
- Static headings: Count and receive; Missing on arrival; Stock Transfer History; Stock Transfers
- Named form controls (including imported UI): `counted`, `from_location_id`, `outcome`, `received_date`, `remarks`, `shortage_id`, `to_location_id`, `transfer_date`, `transfer_id`
- Direct guard calls: requireAccess("purchases")
- Direct action imports: `@/lib/stock-transfer-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_divisions`, `acct_document_sequences`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_product_variants`, `acct_products`, `acct_purchase_headers`, `acct_sales_headers`, `acct_sales_returns`, `acct_selling_prices`, `acct_sessions`, `acct_stock_batches`, `acct_stock_damages`, `acct_stock_movements`, `acct_stock_transfer_lines`, `acct_stock_transfer_shortages`, `acct_stock_transfers`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Stock value

- Route: `/accounting/stock-value`
- Source: [src/app/(workspace)/accounting/stock-value/page.tsx](../../src/app/(workspace)/accounting/stock-value/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT, AUDITOR
- Purpose: Every item with its value: at cost, today's buying price, selling price; whole company or by place; print, Excel, email for the bank
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): `division`, `place`, `view`
- Direct guard calls: requireAccess("reports")
- Direct action imports: None
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_divisions`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_product_variants`, `acct_products`, `acct_sales_headers`, `acct_selling_prices`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Stock on hand

- Route: `/accounting/stock`
- Source: [src/app/(workspace)/accounting/stock/page.tsx](../../src/app/(workspace)/accounting/stock/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT, DIVISION_MANAGER
- Purpose: What is in every warehouse and shop right now
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): `place`, `view`
- Direct guard calls: Inspect page dependencies / layout
- Direct action imports: None
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_product_categories`, `acct_product_variants`, `acct_products`, `acct_sales_headers`, `acct_selling_prices`, `acct_sessions`, `acct_stock_movements`, `acct_stock_transfer_lines`, `acct_stock_transfers`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Credit on my account

- Route: `/accounting/supplier-returns/[id]`
- Source: [src/app/(workspace)/accounting/supplier-returns/[id]/page.tsx](../../src/app/(workspace)/accounting/supplier-returns/[id]/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: Credit on my account; Is the credit wrong?; Refund (supplier paid money back); Replacement items; What did the supplier do?
- Static headings: Credit on my account; Is the credit wrong?; Refund (supplier paid money back); Replacement items; What did the supplier do?
- Named form controls (including imported UI): `account`, `agreed_value`, `amount`, `method`, `refund_date`, `replacement_purchase_id`, `return_id`
- Direct guard calls: requireAccess("supplier_returns")
- Direct action imports: `@/lib/supplier-return-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_customers`, `acct_expenses`, `acct_funding_parties`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_product_variants`, `acct_products`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_lines`, `acct_sales_return_lines`, `acct_sales_returns`, `acct_sessions`, `acct_stock_batches`, `acct_stock_damages`, `acct_stock_movements`, `acct_stock_transfers`, `acct_supplier_refunds`, `acct_supplier_return_lines`, `acct_supplier_return_replacements`, `acct_supplier_returns`, `acct_suppliers`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Return goods to supplier

- Route: `/accounting/supplier-returns`
- Source: [src/app/(workspace)/accounting/supplier-returns/page.tsx](../../src/app/(workspace)/accounting/supplier-returns/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: Send items back and get credit, refund or replacement
- Static headings: 1. Pick the purchase the goods came from; Earlier returns; Return goods to a supplier
- Named form controls (including imported UI): `accept_loss`, `agreed_value`, `batch_id`, `location`, `location_id`, `purchase`, `purchase_id`, `reason`, `remarks`, `return_date`, `supplier_note_no`
- Direct guard calls: requireAccess("supplier_returns")
- Direct action imports: `@/lib/supplier-return-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_customers`, `acct_expenses`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_product_variants`, `acct_products`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_lines`, `acct_sales_return_lines`, `acct_sales_returns`, `acct_sessions`, `acct_stock_batches`, `acct_stock_damages`, `acct_stock_movements`, `acct_supplier_refunds`, `acct_supplier_return_lines`, `acct_supplier_return_replacements`, `acct_supplier_returns`, `acct_suppliers`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Supplier statement

- Route: `/accounting/supplier-statement`
- Source: [src/app/(workspace)/accounting/supplier-statement/page.tsx](../../src/app/(workspace)/accounting/supplier-statement/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: What you owe each supplier, and how old it is
- Static headings: How old is what you owe?; Supplier statement; Where this stock went
- Named form controls (including imported UI): None detected statically
- Direct guard calls: requireAccess("supplier_returns")
- Direct action imports: None
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_customer_credits`, `acct_customers`, `acct_funding_parties`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_product_variants`, `acct_products`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_returns`, `acct_sessions`, `acct_stock_movements`, `acct_stock_transfers`, `acct_supplier_refunds`, `acct_supplier_returns`, `acct_suppliers`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Suppliers

- Route: `/accounting/suppliers`
- Source: [src/app/(workspace)/accounting/suppliers/page.tsx](../../src/app/(workspace)/accounting/suppliers/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: People you buy from
- Static headings: Add Supplier; Suppliers
- Named form controls (including imported UI): `address`, `city`, `contact_person`, `credit_days`, `email`, `gst_composition`, `gstin`, `mobile`, `notes`, `payment_terms`, `postal_code`, `short_code`, `state_name`, `supplier_id`, `supplier_name`, `supplier_type`, `whatsapp_number`
- Direct guard calls: requireAccess("purchases")
- Direct action imports: `@/lib/supplier-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_product_variants`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_suppliers`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## /accounting/tax/challans

- Route: `/accounting/tax/challans`
- Source: [src/app/(workspace)/accounting/tax/challans/page.tsx](../../src/app/(workspace)/accounting/tax/challans/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: See page source and linked modules for redirect or dynamic content.
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): `amount`, `bsr_code`, `challan_id`, `challan_serial`, `id`, `kind`, `note`, `owner_money_id`, `paid_from`, `paid_on`, `receipt`, `replace`, `separate_payment`, `submit_token`, `year`
- Direct guard calls: requireAccess("tax")
- Direct action imports: `@/lib/tax-actions`
- Referenced tables (dependency closure): `acct_account_map`, `acct_accounting_periods`, `acct_advance_transactions`, `acct_app_users`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_cash_closings`, `acct_cash_deposits`, `acct_change_settlements`, `acct_chart_of_accounts`, `acct_customer_credits`, `acct_customers`, `acct_divisions`, `acct_employees`, `acct_expense_payments`, `acct_expenses`, `acct_financial_years`, `acct_fixed_assets`, `acct_funding_parties`, `acct_funding_transactions`, `acct_gst_payments`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_post_sequences`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_loan_year_figures`, `acct_loans`, `acct_opening_balance_batches`, `acct_opening_balance_lines`, `acct_opening_investor_bank_balances`, `acct_operation_keys`, `acct_owner_money`, `acct_product_variants`, `acct_products`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_returns`, `acct_sessions`, `acct_staff_advances`, `acct_stock_movements`, `acct_stock_transfers`, `acct_supplier_refunds`, `acct_supplier_returns`, `acct_suppliers`, `acct_tax_challans`, `acct_tax_documents`, `acct_tax_statement_lines`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## /accounting/tax/depreciation

- Route: `/accounting/tax/depreciation`
- Source: [src/app/(workspace)/accounting/tax/depreciation/page.tsx](../../src/app/(workspace)/accounting/tax/depreciation/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: See page source and linked modules for redirect or dynamic content.
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): `it_wdv_year`, `year`
- Direct guard calls: requireAccess("tax")
- Direct action imports: `@/lib/tax-actions`
- Referenced tables (dependency closure): `acct_account_map`, `acct_accounting_periods`, `acct_advance_transactions`, `acct_app_users`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_cash_closings`, `acct_cash_deposits`, `acct_change_settlements`, `acct_chart_of_accounts`, `acct_customer_credits`, `acct_customers`, `acct_divisions`, `acct_employees`, `acct_expense_payments`, `acct_expenses`, `acct_financial_years`, `acct_fixed_assets`, `acct_funding_parties`, `acct_funding_transactions`, `acct_gst_payments`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_post_sequences`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_loan_year_figures`, `acct_loans`, `acct_opening_balance_batches`, `acct_opening_balance_lines`, `acct_opening_investor_bank_balances`, `acct_operation_keys`, `acct_owner_money`, `acct_product_variants`, `acct_products`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_returns`, `acct_sessions`, `acct_staff_advances`, `acct_stock_movements`, `acct_stock_transfers`, `acct_supplier_refunds`, `acct_supplier_returns`, `acct_suppliers`, `acct_tax_challans`, `acct_tax_documents`, `acct_tax_statement_lines`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## /accounting/tax/loans

- Route: `/accounting/tax/loans`
- Source: [src/app/(workspace)/accounting/tax/loans/page.tsx](../../src/app/(workspace)/accounting/tax/loans/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: See page source and linked modules for redirect or dynamic content.
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): `back`, `certified_closing`, `certified_interest`, `certified_principal`, `emi`, `first_emi_month`, `id`, `kind`, `lender_account_no`, `lender_name`, `loan_id`, `loan_kind`, `note`, `paper`, `principal`, `rate`, `status`, `taken_on`, `tenure_months`, `title`, `year`
- Direct guard calls: requireAccess("tax")
- Direct action imports: `@/lib/tax-actions`
- Referenced tables (dependency closure): `acct_account_map`, `acct_accounting_periods`, `acct_advance_transactions`, `acct_app_users`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_cash_closings`, `acct_cash_deposits`, `acct_change_settlements`, `acct_chart_of_accounts`, `acct_customer_credits`, `acct_customers`, `acct_divisions`, `acct_employees`, `acct_expense_payments`, `acct_expenses`, `acct_financial_years`, `acct_fixed_assets`, `acct_funding_parties`, `acct_funding_transactions`, `acct_gst_payments`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_post_sequences`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_loan_year_figures`, `acct_loans`, `acct_opening_balance_batches`, `acct_opening_balance_lines`, `acct_opening_investor_bank_balances`, `acct_operation_keys`, `acct_owner_money`, `acct_product_variants`, `acct_products`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_returns`, `acct_sessions`, `acct_staff_advances`, `acct_stock_movements`, `acct_stock_transfers`, `acct_supplier_refunds`, `acct_supplier_returns`, `acct_suppliers`, `acct_tax_challans`, `acct_tax_documents`, `acct_tax_statement_lines`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Income tax and year-end pack

- Route: `/accounting/tax`
- Source: [src/app/(workspace)/accounting/tax/page.tsx](../../src/app/(workspace)/accounting/tax/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: Advance tax, tax statement, loans, depreciation and one download for your accountant
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): `estimate`, `optout_ack`, `tax_audited`, `tax_company_scheme`, `tax_presumptive`, `tax_regime`, `year`
- Direct guard calls: requireAccess("tax")
- Direct action imports: `@/lib/tax-actions`
- Referenced tables (dependency closure): `acct_account_map`, `acct_accounting_periods`, `acct_advance_transactions`, `acct_app_users`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_cash_closings`, `acct_cash_deposits`, `acct_change_settlements`, `acct_chart_of_accounts`, `acct_customer_credits`, `acct_customers`, `acct_divisions`, `acct_employees`, `acct_expense_payments`, `acct_expenses`, `acct_financial_years`, `acct_fixed_assets`, `acct_funding_parties`, `acct_funding_transactions`, `acct_gst_payments`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_post_sequences`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_loan_year_figures`, `acct_loans`, `acct_opening_balance_batches`, `acct_opening_balance_lines`, `acct_opening_investor_bank_balances`, `acct_operation_keys`, `acct_owner_money`, `acct_product_variants`, `acct_products`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_returns`, `acct_sessions`, `acct_staff_advances`, `acct_stock_movements`, `acct_stock_transfers`, `acct_supplier_refunds`, `acct_supplier_returns`, `acct_suppliers`, `acct_tax_challans`, `acct_tax_documents`, `acct_tax_statement_lines`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## /accounting/tax/statement

- Route: `/accounting/tax/statement`
- Source: [src/app/(workspace)/accounting/tax/statement/page.tsx](../../src/app/(workspace)/accounting/tax/statement/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: See page source and linked modules for redirect or dynamic content.
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): `id`, `kind`, `paper`, `pasted`, `statement_file`, `title`, `year`
- Direct guard calls: requireAccess("tax")
- Direct action imports: `@/lib/tax-actions`
- Referenced tables (dependency closure): `acct_account_map`, `acct_accounting_periods`, `acct_advance_transactions`, `acct_app_users`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_cash_closings`, `acct_cash_deposits`, `acct_change_settlements`, `acct_chart_of_accounts`, `acct_customer_credits`, `acct_customers`, `acct_divisions`, `acct_employees`, `acct_expense_payments`, `acct_expenses`, `acct_financial_years`, `acct_fixed_assets`, `acct_funding_parties`, `acct_funding_transactions`, `acct_gst_payments`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_post_sequences`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_loan_year_figures`, `acct_loans`, `acct_opening_balance_batches`, `acct_opening_balance_lines`, `acct_opening_investor_bank_balances`, `acct_operation_keys`, `acct_owner_money`, `acct_product_variants`, `acct_products`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_returns`, `acct_sessions`, `acct_staff_advances`, `acct_stock_movements`, `acct_stock_transfers`, `acct_supplier_refunds`, `acct_supplier_returns`, `acct_suppliers`, `acct_tax_challans`, `acct_tax_documents`, `acct_tax_statement_lines`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## /accounting/tax/year-figures

- Route: `/accounting/tax/year-figures`
- Source: [src/app/(workspace)/accounting/tax/year-figures/page.tsx](../../src/app/(workspace)/accounting/tax/year-figures/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: See page source and linked modules for redirect or dynamic content.
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): `id`, `pan`, `party`, `year`
- Direct guard calls: requireAccess("tax")
- Direct action imports: `@/lib/tax-actions`
- Referenced tables (dependency closure): `acct_account_map`, `acct_accounting_periods`, `acct_advance_transactions`, `acct_app_users`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_cash_closings`, `acct_cash_deposits`, `acct_change_settlements`, `acct_chart_of_accounts`, `acct_customer_credits`, `acct_customers`, `acct_divisions`, `acct_employees`, `acct_expense_payments`, `acct_expenses`, `acct_financial_years`, `acct_fixed_assets`, `acct_funding_parties`, `acct_funding_transactions`, `acct_gst_payments`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_post_sequences`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_loan_year_figures`, `acct_loans`, `acct_opening_balance_batches`, `acct_opening_balance_lines`, `acct_opening_investor_bank_balances`, `acct_operation_keys`, `acct_owner_money`, `acct_product_variants`, `acct_products`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_returns`, `acct_sessions`, `acct_staff_advances`, `acct_stock_movements`, `acct_stock_transfers`, `acct_supplier_refunds`, `acct_supplier_returns`, `acct_suppliers`, `acct_tax_challans`, `acct_tax_documents`, `acct_tax_statement_lines`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## History

- Route: `/accounting/tickets/[id]`
- Source: [src/app/(workspace)/accounting/tickets/[id]/page.tsx](../../src/app/(workspace)/accounting/tickets/[id]/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT, CASHIER, DIVISION_MANAGER
- Purpose: History; Update
- Static headings: History; Update
- Named form controls (including imported UI): `follow_up_on`, `id`, `note`, `resolution`, `status`
- Direct guard calls: requireAccess("customers")
- Direct action imports: `@/lib/ticket-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_customers`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_product_variants`, `acct_sales_headers`, `acct_service_ticket_log`, `acct_service_tickets`, `acct_sessions`, `acct_stock_movements`, `acct_suppliers`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Customer tickets

- Route: `/accounting/tickets`
- Source: [src/app/(workspace)/accounting/tickets/page.tsx](../../src/app/(workspace)/accounting/tickets/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT, CASHIER, DIVISION_MANAGER
- Purpose: Complaints, exchange requests, alterations
- Static headings: Customer tickets; Open a ticket
- Named form controls (including imported UI): `contact_name`, `contact_phone`, `details`, `follow_up_on`, `invoice_no`, `kind`, `summary`
- Direct guard calls: requireAccess("customers")
- Direct action imports: `@/lib/ticket-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_customers`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_product_variants`, `acct_sales_headers`, `acct_service_ticket_log`, `acct_service_tickets`, `acct_sessions`, `acct_stock_movements`, `acct_suppliers`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## /accounting/warehouse-inventory

- Route: `/accounting/warehouse-inventory`
- Source: [src/app/(workspace)/accounting/warehouse-inventory/page.tsx](../../src/app/(workspace)/accounting/warehouse-inventory/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT, DIVISION_MANAGER
- Purpose: See page source and linked modules for redirect or dynamic content.
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): None detected statically
- Direct guard calls: Inspect page dependencies / layout
- Direct action imports: None
- Referenced tables (dependency closure): None detected

## Incoming WhatsApp messages

- Route: `/accounting/whatsapp-inbox`
- Source: [src/app/(workspace)/accounting/whatsapp-inbox/page.tsx](../../src/app/(workspace)/accounting/whatsapp-inbox/page.tsx)
- Access: GROUP_OWNER (navigation default)
- Purpose: Messages that could not be handled: try again or close
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): `force_reply`, `id`, `note`
- Direct guard calls: requireGroupOwner()
- Direct action imports: `@/lib/whatsapp-inbox-actions`
- Referenced tables (dependency closure): `acct_account_map`, `acct_advance_transactions`, `acct_ai_drafts`, `acct_ai_request_actions`, `acct_ai_requests`, `acct_app_users`, `acct_asset_depreciation`, `acct_attendance`, `acct_attendance_unmatched`, `acct_audit_events`, `acct_bank_accounts`, `acct_bot_answers`, `acct_bot_conversations`, `acct_bot_messages`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_cash_closings`, `acct_cash_deposits`, `acct_change_settlements`, `acct_chart_of_accounts`, `acct_customer_credits`, `acct_customers`, `acct_divisions`, `acct_document_sequences`, `acct_document_signatures`, `acct_employee_documents`, `acct_employee_pay_history`, `acct_employees`, `acct_expense_payments`, `acct_expenses`, `acct_financial_scenarios`, `acct_fixed_assets`, `acct_funding_parties`, `acct_funding_transactions`, `acct_gst_payments`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_letter_sends`, `acct_letter_templates`, `acct_login_attempts`, `acct_login_challenges`, `acct_offer_products`, `acct_offers`, `acct_online_order_lines`, `acct_online_orders`, `acct_opening_balance_batches`, `acct_opening_balance_lines`, `acct_opening_investor_bank_balances`, `acct_owner_money`, `acct_party_setoff_lines`, `acct_party_setoffs`, `acct_pay_components`, `acct_payslips`, `acct_product_categories`, `acct_product_media`, `acct_product_variants`, `acct_products`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_order_lines`, `acct_purchase_orders`, `acct_purchase_payments`, `acct_salary_payments`, `acct_sales_headers`, `acct_sales_lines`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_returns`, `acct_scenario_assumptions`, `acct_selling_prices`, `acct_sessions`, `acct_shop_customers`, `acct_shop_email_verifications`, `acct_shop_password_resets`, `acct_shop_sessions`, `acct_staff_advance_recoveries`, `acct_staff_advances`, `acct_statutory_logins`, `acct_stock_drafts`, `acct_stock_movements`, `acct_stock_reporters`, `acct_stock_transfer_lines`, `acct_stock_transfers`, `acct_supplier_refunds`, `acct_supplier_returns`, `acct_suppliers`, `acct_tax_challans`, `acct_user_access`, `acct_user_backup_codes`, `acct_user_permissions`, `acct_user_scopes`, `acct_user_totp`, `acct_wa_delivery`, `acct_wa_status_log`, `acct_whatsapp_inbox`, `acct_whatsapp_inbox_history`

## Send reports on WhatsApp

- Route: `/accounting/whatsapp`
- Source: [src/app/(workspace)/accounting/whatsapp/page.tsx](../../src/app/(workspace)/accounting/whatsapp/page.tsx)
- Access: GROUP_OWNER (navigation default)
- Purpose: Daily and monthly reports to your team
- Static headings: Add a person; Automatic sending; Message log; People and their reports; Send today&apos;s reports; WhatsApp Reports
- Named form controls (including imported UI): `full_name`, `investor_party_id`, `phone`, `recipient_id`, `report_type`, `scope`, `status`, `subscription_id`
- Direct guard calls: requireGroupOwner()
- Direct action imports: `@/lib/whatsapp-actions`
- Referenced tables (dependency closure): `acct_account_map`, `acct_advance_transactions`, `acct_advances`, `acct_agreement_versions`, `acct_ai_drafts`, `acct_app_users`, `acct_asset_dep_runs`, `acct_asset_depreciation`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_cash_closings`, `acct_cash_deposits`, `acct_change_settlements`, `acct_chart_of_accounts`, `acct_customer_credits`, `acct_customers`, `acct_divisions`, `acct_employees`, `acct_expense_payments`, `acct_expense_shares`, `acct_expenses`, `acct_fixed_assets`, `acct_free_stock`, `acct_funding_agreements`, `acct_funding_parties`, `acct_funding_transactions`, `acct_gst_payments`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_online_orders`, `acct_opening_balance_batches`, `acct_opening_balance_lines`, `acct_opening_investor_bank_balances`, `acct_opening_stock`, `acct_owner_money`, `acct_party_setoff_lines`, `acct_party_setoffs`, `acct_product_variants`, `acct_products`, `acct_profit_waterfall_policies`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_lines`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_return_lines`, `acct_sales_returns`, `acct_sessions`, `acct_staff_advances`, `acct_stock_damages`, `acct_stock_finds`, `acct_stock_movements`, `acct_stock_transfers`, `acct_supplier_refunds`, `acct_supplier_returns`, `acct_suppliers`, `acct_tax_challans`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`, `acct_whatsapp_outbox`, `acct_whatsapp_recipients`, `acct_whatsapp_subscriptions`

## Year end

- Route: `/accounting/year-end`
- Source: [src/app/(workspace)/accounting/year-end/page.tsx](../../src/app/(workspace)/accounting/year-end/page.tsx)
- Access: GROUP_OWNER (navigation default)
- Purpose: Start the new year and close the old one
- Static headings: Step 2: close the old year (after it has ended); Year end; Years
- Named form controls (including imported UI): `confirm`, `year_id`
- Direct guard calls: requireGroupOwner()
- Direct action imports: `@/lib/year-end-actions`
- Referenced tables (dependency closure): `acct_account_map`, `acct_accounting_periods`, `acct_advance_transactions`, `acct_advances`, `acct_app_users`, `acct_asset_dep_runs`, `acct_asset_depreciation`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_cash_closings`, `acct_cash_deposits`, `acct_change_settlements`, `acct_chart_of_accounts`, `acct_customer_credits`, `acct_customers`, `acct_employees`, `acct_expense_payments`, `acct_expense_shares`, `acct_expenses`, `acct_financial_years`, `acct_fixed_assets`, `acct_free_stock`, `acct_funding_agreements`, `acct_funding_transactions`, `acct_gst_payments`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_opening_balance_batches`, `acct_opening_balance_lines`, `acct_opening_stock`, `acct_owner_money`, `acct_party_setoff_lines`, `acct_party_setoffs`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_lines`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_return_lines`, `acct_sales_returns`, `acct_sessions`, `acct_staff_advances`, `acct_stock_damages`, `acct_stock_finds`, `acct_stock_movements`, `acct_supplier_refunds`, `acct_supplier_returns`, `acct_suppliers`, `acct_tax_challans`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Branches

- Route: `/branches`
- Source: [src/app/(workspace)/branches/page.tsx](../../src/app/(workspace)/branches/page.tsx)
- Access: GROUP_OWNER (navigation default)
- Purpose: Branch Management; Branch Register; Create Branch; Finish branch set-up
- Static headings: Branch Management; Branch Register; Create Branch; Finish branch set-up
- Named form controls (including imported UI): `address_line1`, `address_line2`, `branch_id`, `branch_name`, `city`, `division_id`, `opened_on`, `postal_code`, `state`, `status`
- Direct guard calls: requireGroupOwner()
- Direct action imports: `@/lib/branch-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_chart_of_accounts`, `acct_divisions`, `acct_document_sequences`, `acct_financial_years`, `acct_funding_agreements`, `acct_inventory_locations`, `acct_journal_lines`, `acct_legal_businesses`, `acct_product_variants`, `acct_purchase_headers`, `acct_sales_headers`, `acct_sales_returns`, `acct_sessions`, `acct_stock_movements`, `acct_suppliers`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Dashboard

- Route: `/dashboard`
- Source: [src/app/(workspace)/dashboard/page.tsx](../../src/app/(workspace)/dashboard/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT
- Purpose: Today's sales, profit and money at a glance
- Static headings: Dashboard; How net profit is worked out; Last 30 days; Money you hold now; Stock, suppliers and investors; This month so far; Today
- Named form controls (including imported UI): None detected statically
- Direct guard calls: requireAccess("dashboard")
- Direct action imports: None
- Referenced tables (dependency closure): `acct_account_map`, `acct_advance_transactions`, `acct_advances`, `acct_app_users`, `acct_asset_dep_runs`, `acct_asset_depreciation`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_documents`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_cash_closings`, `acct_cash_deposits`, `acct_change_settlements`, `acct_chart_of_accounts`, `acct_customer_credits`, `acct_customers`, `acct_divisions`, `acct_employees`, `acct_expense_payments`, `acct_expense_shares`, `acct_expenses`, `acct_financial_years`, `acct_fixed_assets`, `acct_free_stock`, `acct_funding_agreements`, `acct_funding_parties`, `acct_funding_transactions`, `acct_gst_payments`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_loan_paper_items`, `acct_online_orders`, `acct_opening_balance_batches`, `acct_opening_balance_lines`, `acct_opening_investor_bank_balances`, `acct_opening_stock`, `acct_owner_money`, `acct_party_setoff_lines`, `acct_party_setoffs`, `acct_product_variants`, `acct_products`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_payments`, `acct_quality_doc_versions`, `acct_quality_docs`, `acct_quality_issues`, `acct_sales_headers`, `acct_sales_lines`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_return_lines`, `acct_sales_returns`, `acct_sessions`, `acct_staff_advances`, `acct_stock_damages`, `acct_stock_finds`, `acct_stock_movements`, `acct_stock_transfers`, `acct_supplier_refunds`, `acct_supplier_returns`, `acct_suppliers`, `acct_tax_challans`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Divisions

- Route: `/divisions`
- Source: [src/app/(workspace)/divisions/page.tsx](../../src/app/(workspace)/divisions/page.tsx)
- Access: GROUP_OWNER (navigation default)
- Purpose: Add New Division; Business Divisions; Division Register
- Static headings: Add New Division; Business Divisions; Division Register
- Named form controls (including imported UI): `divisionId`, `name`, `status`, `trade_type`
- Direct guard calls: requireGroupOwner()
- Direct action imports: `@/lib/division-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_divisions`, `acct_financial_years`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_product_categories`, `acct_product_variants`, `acct_products`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_suppliers`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Papers for the bank

- Route: `/documents/bank-papers`
- Source: [src/app/(workspace)/documents/bank-papers/page.tsx](../../src/app/(workspace)/documents/bank-papers/page.tsx)
- Access: GROUP_OWNER (navigation default)
- Purpose: Checklist for a loan or overdraft: what is ready, missing or ending soon
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): `custom_name`, `document_id`, `expires_on`, `line_id`, `not_needed`, `note`, `paper_key`, `period_label`
- Direct guard calls: requireGroupOwner()
- Direct action imports: `@/lib/loan-paper-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_documents`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_loan_paper_items`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Business documents

- Route: `/documents`
- Source: [src/app/(workspace)/documents/page.tsx](../../src/app/(workspace)/documents/page.tsx)
- Access: GROUP_OWNER (navigation default)
- Purpose: Registration papers, licences and agreements: upload, open, archive
- Static headings: Archived Documents; Business Documents
- Named form controls (including imported UI): `archive_reason`, `division_id`, `document`, `document_id`, `document_type`
- Direct guard calls: requireGroupOwner()
- Direct action imports: `@/lib/document-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_documents`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_divisions`, `acct_financial_years`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Agreement Documents

- Route: `/funding/agreements/[id]`
- Source: [src/app/(workspace)/funding/agreements/[id]/page.tsx](../../src/app/(workspace)/funding/agreements/[id]/page.tsx)
- Access: GROUP_OWNER (navigation default)
- Purpose: Agreement Documents; Amendment Decision; Funding &amp; Profit/Loss Policy; Generate Agreement Document; Partner branch agreement (PDF to sign); Propose Agreement Amendment; Registered Documents; Review &amp; Activate Original Agreement; Revise Investor Profit Share; Signed Amendment Review; Signed Document; Upload Agreement Document; Version History
- Static headings: Agreement Documents; Amendment Decision; Funding &amp; Profit/Loss Policy; Generate Agreement Document; Partner branch agreement (PDF to sign); Propose Agreement Amendment; Registered Documents; Review &amp; Activate Original Agreement; Revise Investor Profit Share; Signed Amendment Review; Signed Document; Upload Agreement Document; Version History
- Named form controls (including imported UI): `additional_funding_allowed`, `agreement_document_role`, `agreement_id`, `agreement_notes`, `agreement_version_id`, `amendment_id`, `amendment_reason`, `bank_account_id`, `change_reason`, `committed_amount`, `confirmed`, `decision`, `document`, `document_verified`, `effective_from`, `effective_to`, `entitlement_on_zero_balance`, `evidence_id`, `evidence_reference`, `file`, `flexible_repayment_allowed`, `funding_model`, `gl_account_id`, `interest_method`, `investor_consent_verified`, `loss_settlement_method`, `loss_share_percentage`, `loss_sharing_model`, `loss_sharing_terms`, `maximum_loss_exposure`, `maximum_outstanding`, `minimum_funding`, `payout_frequency`, `policy_notes`, `principal_repayment_terms`, `profit_basis`, `profit_calculation_order`, `profit_entitlement_model`, `profit_share_percentage`, `return_percentage`, `return_to`, `review_notes`, `signed_document_id`, `verification_notes`
- Direct guard calls: requireGroupOwner()
- Direct action imports: `@/lib/agreement-amendment-actions`, `@/lib/agreement-activation-actions`, `@/lib/amendment-approval-actions`, `@/lib/agreement-document-actions`, `@/lib/generate-agreement-actions`, `@/lib/profit-share-amendment-actions`, `@/lib/amendment-review-actions`
- Referenced tables (dependency closure): `acct_account_map`, `acct_advance_transactions`, `acct_agreement_amendments`, `acct_agreement_funding_policies`, `acct_agreement_versions`, `acct_amendment_evidence_reviews`, `acct_app_users`, `acct_audit_events`, `acct_bank_accounts`, `acct_bank_evidence`, `acct_bank_verifications`, `acct_branches`, `acct_business_documents`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_chart_of_accounts`, `acct_divisions`, `acct_expense_payments`, `acct_funding_agreements`, `acct_funding_parties`, `acct_funding_transactions`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_legal_businesses`, `acct_opening_balance_batches`, `acct_opening_balance_lines`, `acct_opening_investor_bank_balances`, `acct_profit_waterfall_policies`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Agreements

- Route: `/funding/agreements`
- Source: [src/app/(workspace)/funding/agreements/page.tsx](../../src/app/(workspace)/funding/agreements/page.tsx)
- Access: GROUP_OWNER (navigation default)
- Purpose: Profit-sharing and loan agreements
- Static headings: Agreement Register; Create Funding Agreement; Funding Agreements
- Named form controls (including imported UI): `agreement_notes`, `branch_id`, `committed_amount`, `division_id`, `effective_from`, `effective_to`, `first_stock_share_pct`, `funding_scope`, `funding_type`, `group_pays_running_costs`, `interest_method`, `interest_rate_percentage`, `loss_sharing_terms`, `money_stays`, `partner_branch`, `partner_pays_setup`, `party_id`, `payout_frequency`, `principal_repayment_terms`, `profit_basis`, `profit_share_percentage`, `sales_fee_pct`, `stock_markup_pct`
- Direct guard calls: requireGroupOwner()
- Direct action imports: None
- Referenced tables (dependency closure): `acct_agreement_versions`, `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_divisions`, `acct_financial_years`, `acct_funding_agreements`, `acct_funding_parties`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_product_variants`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_suppliers`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Investors and lenders

- Route: `/funding`
- Source: [src/app/(workspace)/funding/page.tsx](../../src/app/(workspace)/funding/page.tsx)
- Access: GROUP_OWNER (navigation default)
- Purpose: People who put money into the business
- Static headings: Add Funding Party; Funding Party Register; Investors & Lenders
- Named form controls (including imported UI): `email`, `full_name`, `notes`, `pan_last4`, `party_code`, `party_id`, `party_type`, `phone`, `status`
- Direct guard calls: requireGroupOwner()
- Direct action imports: `@/lib/funding-party-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_funding_agreements`, `acct_funding_parties`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_product_variants`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_suppliers`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Share register

- Route: `/funding/participation`
- Source: [src/app/(workspace)/funding/participation/page.tsx](../../src/app/(workspace)/funding/participation/page.tsx)
- Access: GROUP_OWNER (navigation default)
- Purpose: Who holds what share, by division and branch
- Static headings: Agreement Version History; Illustrative Effective Profit Participation; Investor & Profit Participation Register; Participation Date
- Named form controls (including imported UI): `asOf`
- Direct guard calls: requireGroupOwner()
- Direct action imports: None
- Referenced tables (dependency closure): `acct_agreement_amendments`, `acct_agreement_funding_policies`, `acct_agreement_versions`, `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_divisions`, `acct_funding_agreements`, `acct_funding_parties`, `acct_funding_transactions`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Share check

- Route: `/funding/reconciliation`
- Source: [src/app/(workspace)/funding/reconciliation/page.tsx](../../src/app/(workspace)/funding/reconciliation/page.tsx)
- Access: GROUP_OWNER (navigation default)
- Purpose: Check that shares add up correctly
- Static headings: Direct Profit Pool Reconciliation; Interpretation; Profit Participation Reconciliation; Reconciliation Findings; Reconciliation Summary
- Named form controls (including imported UI): `date`
- Direct guard calls: requireGroupOwner()
- Direct action imports: None
- Referenced tables (dependency closure): `acct_agreement_amendments`, `acct_agreement_funding_policies`, `acct_agreement_versions`, `acct_amendment_evidence_reviews`, `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_divisions`, `acct_funding_agreements`, `acct_funding_parties`, `acct_funding_transactions`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Money received and returned

- Route: `/funding/transactions`
- Source: [src/app/(workspace)/funding/transactions/page.tsx](../../src/app/(workspace)/funding/transactions/page.tsx)
- Access: GROUP_OWNER (navigation default)
- Purpose: Deposits, repayments and profit paid out
- Static headings: Eligible Agreement Balances; Funding Transaction Register; Funding Transactions; Investor money received; Pay an investor
- Named form controls (including imported UI): `account`, `agreement_id`, `amount`, `kind`, `paid_to_bank_account_id`, `payment_method`, `payment_reference`, `remarks`, `submit_token`, `transaction_date`, `transaction_id`, `treatment`
- Direct guard calls: requireGroupOwner()
- Direct action imports: `@/lib/funding-transactions`, `@/lib/investor-payment-actions`, `@/lib/funding-receipt-actions`
- Referenced tables (dependency closure): `acct_advance_transactions`, `acct_agreement_amendments`, `acct_agreement_funding_policies`, `acct_agreement_versions`, `acct_app_users`, `acct_audit_events`, `acct_bank_accounts`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_cash_closings`, `acct_cash_deposits`, `acct_change_settlements`, `acct_customer_credits`, `acct_divisions`, `acct_employees`, `acct_expense_payments`, `acct_expenses`, `acct_fixed_assets`, `acct_funding_agreements`, `acct_funding_parties`, `acct_funding_transactions`, `acct_gst_payments`, `acct_inventory_locations`, `acct_journal_entries`, `acct_journal_lines`, `acct_journal_reversals`, `acct_legal_businesses`, `acct_operation_keys`, `acct_owner_money`, `acct_product_variants`, `acct_products`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_purchase_payments`, `acct_sales_headers`, `acct_sales_payments`, `acct_sales_refunds`, `acct_sales_returns`, `acct_sessions`, `acct_staff_advances`, `acct_stock_movements`, `acct_stock_transfers`, `acct_supplier_refunds`, `acct_supplier_returns`, `acct_suppliers`, `acct_tax_challans`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Business details

- Route: `/group`
- Source: [src/app/(workspace)/group/page.tsx](../../src/app/(workspace)/group/page.tsx)
- Access: GROUP_OWNER (navigation default)
- Purpose: Legal details and people of the business
- Static headings: Business Information; Business documents; Financial Years; Group Master; Owners &amp; Authorized Persons; Update Business Registration
- Named form controls (including imported UI): `division_id`, `email`, `full_name`, `gstin`, `legal_name`, `pan_last4`, `person_id`, `phone`, `registration_year`, `role`, `status`, `trading_name`, `udyam_registration_no`
- Direct guard calls: requireGroupOwner()
- Direct action imports: `@/lib/group-actions`, `@/lib/person-update-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_people`, `acct_business_settings`, `acct_cash_accounts`, `acct_divisions`, `acct_financial_years`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## /home/branch/[id]

- Route: `/home/branch/[id]`
- Source: [src/app/(workspace)/home/branch/[id]/page.tsx](../../src/app/(workspace)/home/branch/[id]/page.tsx)
- Access: GROUP_OWNER (navigation default)
- Purpose: See page source and linked modules for redirect or dynamic content.
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): `back`, `employee_id`, `photo`
- Direct guard calls: requireUser()
- Direct action imports: None
- Referenced tables (dependency closure): `acct_app_users`, `acct_attendance`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_employees`, `acct_expense_shares`, `acct_expenses`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_payslips`, `acct_sales_headers`, `acct_sales_lines`, `acct_sales_payments`, `acct_sales_return_lines`, `acct_sales_returns`, `acct_sessions`, `acct_staff_requests`, `acct_staff_targets`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## My home

- Route: `/home`
- Source: [src/app/(workspace)/home/page.tsx](../../src/app/(workspace)/home/page.tsx)
- Access: GROUP_OWNER (navigation default)
- Purpose: Your details, today's work, your sales and your branch
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): `back`, `employee_id`, `photo`
- Direct guard calls: requireUser()
- Direct action imports: None
- Referenced tables (dependency closure): `acct_app_users`, `acct_attendance`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_employees`, `acct_expense_shares`, `acct_expenses`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_payslips`, `acct_sales_headers`, `acct_sales_lines`, `acct_sales_payments`, `acct_sales_return_lines`, `acct_sales_returns`, `acct_sessions`, `acct_staff_requests`, `acct_staff_targets`, `acct_stock_batches`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## /home/payslip/[id]

- Route: `/home/payslip/[id]`
- Source: [src/app/(workspace)/home/payslip/[id]/page.tsx](../../src/app/(workspace)/home/payslip/[id]/page.tsx)
- Access: GROUP_OWNER (navigation default)
- Purpose: See page source and linked modules for redirect or dynamic content.
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): None detected statically
- Direct guard calls: requireUser()
- Direct action imports: None
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_document_signatures`, `acct_employees`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_payslips`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## 1. What happened

- Route: `/quality/[id]`
- Source: [src/app/(workspace)/quality/[id]/page.tsx](../../src/app/(workspace)/quality/[id]/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT, CASHIER, DIVISION_MANAGER, AUDITOR
- Purpose: 1. What happened; 2. What we fixed right away; 3. Why it happened; 4. What changes so it does not happen again
- Static headings: 1. What happened; 2. What we fixed right away; 3. Why it happened; 4. What changes so it does not happen again
- Named form controls (including imported UI): `action_due`, `action_owner_id`, `action_plan`, `check_result`, `done_on`, `fixed_now`, `issue_id`, `reason`, `seen`, `why_happened`, `worked`
- Direct guard calls: requireAccess("quality")
- Direct action imports: `@/lib/quality-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_customers`, `acct_divisions`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_product_variants`, `acct_quality_issues`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_suppliers`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## /quality/documents/[id]

- Route: `/quality/documents/[id]`
- Source: [src/app/(workspace)/quality/documents/[id]/page.tsx](../../src/app/(workspace)/quality/documents/[id]/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT, CASHIER, DIVISION_MANAGER, AUDITOR
- Purpose: See page source and linked modules for redirect or dynamic content.
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): `body`, `change_note`, `decision`, `decision_note`, `doc_id`, `document_id`, `keeper_user_id`, `reason`, `review_months`, `version_id`
- Direct guard calls: requireAccess("quality")
- Direct action imports: `@/lib/quality-doc-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_documents`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_loan_paper_items`, `acct_product_variants`, `acct_quality_doc_versions`, `acct_quality_docs`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_suppliers`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Procedures and forms

- Route: `/quality/documents`
- Source: [src/app/(workspace)/quality/documents/page.tsx](../../src/app/(workspace)/quality/documents/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT, CASHIER, DIVISION_MANAGER, AUDITOR
- Purpose: How we work, written down: approved versions in use, old versions kept, review dates
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): `body`, `document_id`, `keeper_user_id`, `kind`, `review_months`, `title`
- Direct guard calls: requireAccess("quality")
- Direct action imports: `@/lib/quality-doc-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_documents`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_loan_paper_items`, `acct_product_variants`, `acct_quality_doc_versions`, `acct_quality_docs`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_suppliers`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Complaints and problems

- Route: `/quality`
- Source: [src/app/(workspace)/quality/page.tsx](../../src/app/(workspace)/quality/page.tsx)
- Access: GROUP_OWNER, ACCOUNTANT, CASHIER, DIVISION_MANAGER, AUDITOR
- Purpose: Customer complaints, supplier problems and our own mistakes: fix, find why, stop it happening again
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): `customer_phone`, `fixed_now`, `kind`, `place`, `reference`, `supplier_id`, `what_happened`
- Direct guard calls: requireAccess("quality")
- Direct action imports: `@/lib/quality-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_customers`, `acct_divisions`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_product_variants`, `acct_quality_issues`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_suppliers`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## /users/[id]/access

- Route: `/users/[id]/access`
- Source: [src/app/(workspace)/users/[id]/access/page.tsx](../../src/app/(workspace)/users/[id]/access/page.tsx)
- Access: GROUP_OWNER (navigation default)
- Purpose: See page source and linked modules for redirect or dynamic content.
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): `back`, `mode`, `place`, `user_id`, `works_in`
- Direct guard calls: requireGroupOwner()
- Direct action imports: `@/lib/staff-login-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_divisions`, `acct_employees`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Users and access

- Route: `/users`
- Source: [src/app/(workspace)/users/page.tsx](../../src/app/(workspace)/users/page.tsx)
- Access: GROUP_OWNER (navigation default)
- Purpose: Who can sign in and what they can open
- Static headings: Add a person; People; Users &amp; Access; What each access level can open
- Named form controls (including imported UI): `email`, `full_name`, `party_id`, `password`, `role`, `scope_division_id`, `status`, `user_id`
- Direct guard calls: requireGroupOwner()
- Direct action imports: `@/lib/user-actions`
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_divisions`, `acct_funding_parties`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_login_challenges`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_backup_codes`, `acct_user_permissions`, `acct_user_scopes`, `acct_user_totp`

## /about

- Route: `/about`
- Source: [src/app/about/page.tsx](../../src/app/about/page.tsx)
- Access: Outside workspace; public or shop-account-specific checks apply
- Purpose: See page source and linked modules for redirect or dynamic content.
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): None detected statically
- Direct guard calls: Inspect page dependencies / layout
- Direct action imports: None
- Referenced tables (dependency closure): `acct_bill_terms`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_legal_businesses`, `acct_offer_products`, `acct_offers`, `acct_online_order_lines`, `acct_online_orders`, `acct_product_media`, `acct_product_variants`, `acct_products`, `acct_sales_headers`, `acct_selling_prices`, `acct_stock_movements`, `acct_stock_transfer_lines`, `acct_stock_transfers`

## /contact

- Route: `/contact`
- Source: [src/app/contact/page.tsx](../../src/app/contact/page.tsx)
- Access: Outside workspace; public or shop-account-specific checks apply
- Purpose: See page source and linked modules for redirect or dynamic content.
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): None detected statically
- Direct guard calls: Inspect page dependencies / layout
- Direct action imports: None
- Referenced tables (dependency closure): `acct_bill_terms`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_legal_businesses`, `acct_offer_products`, `acct_offers`, `acct_online_order_lines`, `acct_online_orders`, `acct_product_media`, `acct_product_variants`, `acct_products`, `acct_sales_headers`, `acct_selling_prices`, `acct_stock_movements`, `acct_stock_transfer_lines`, `acct_stock_transfers`

## /i/[code]

- Route: `/i/[code]`
- Source: [src/app/i/[code]/page.tsx](../../src/app/i/[code]/page.tsx)
- Access: Outside workspace; public or shop-account-specific checks apply
- Purpose: See page source and linked modules for redirect or dynamic content.
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): None detected statically
- Direct guard calls: Inspect page dependencies / layout
- Direct action imports: None
- Referenced tables (dependency closure): `acct_business_hosts`, `acct_business_settings`, `acct_legal_businesses`, `acct_offer_products`, `acct_offers`, `acct_online_order_lines`, `acct_online_orders`, `acct_product_media`, `acct_product_variants`, `acct_products`, `acct_selling_prices`, `acct_stock_movements`, `acct_stock_transfer_lines`, `acct_stock_transfers`

## Enter your code

- Route: `/login/code`
- Source: [src/app/login/code/page.tsx](../../src/app/login/code/page.tsx)
- Access: Outside workspace; public or shop-account-specific checks apply
- Purpose: Enter your code
- Static headings: Enter your code
- Named form controls (including imported UI): `code`
- Direct guard calls: Inspect page dependencies / layout
- Direct action imports: None
- Referenced tables (dependency closure): `acct_business_hosts`, `acct_business_settings`, `acct_legal_businesses`, `acct_login_challenges`, `acct_user_backup_codes`, `acct_user_totp`

## /login

- Route: `/login`
- Source: [src/app/login/page.tsx](../../src/app/login/page.tsx)
- Access: Outside workspace; public or shop-account-specific checks apply
- Purpose: See page source and linked modules for redirect or dynamic content.
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): `email`, `password`
- Direct guard calls: getSessionUser()
- Direct action imports: None
- Referenced tables (dependency closure): `acct_app_users`, `acct_audit_events`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_cash_accounts`, `acct_inventory_locations`, `acct_legal_businesses`, `acct_sales_headers`, `acct_sessions`, `acct_stock_movements`, `acct_user_access`, `acct_user_permissions`, `acct_user_scopes`

## Prices

- Route: `/`
- Source: [src/app/page.tsx](../../src/app/page.tsx)
- Access: Outside workspace; public or shop-account-specific checks apply
- Purpose: Prices
- Static headings: Prices
- Named form controls (including imported UI): None detected statically
- Direct guard calls: Inspect page dependencies / layout
- Direct action imports: None
- Referenced tables (dependency closure): `acct_bill_terms`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_legal_businesses`, `acct_offer_products`, `acct_offers`, `acct_online_order_lines`, `acct_online_orders`, `acct_product_media`, `acct_product_variants`, `acct_products`, `acct_sales_headers`, `acct_selling_prices`, `acct_stock_movements`, `acct_stock_transfer_lines`, `acct_stock_transfers`

## /shop/[id]

- Route: `/shop/[id]`
- Source: [src/app/shop/[id]/page.tsx](../../src/app/shop/[id]/page.tsx)
- Access: Outside workspace; public or shop-account-specific checks apply
- Purpose: See page source and linked modules for redirect or dynamic content.
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): None detected statically
- Direct guard calls: Inspect page dependencies / layout
- Direct action imports: None
- Referenced tables (dependency closure): `acct_business_hosts`, `acct_business_settings`, `acct_legal_businesses`, `acct_offer_products`, `acct_offers`, `acct_online_order_lines`, `acct_online_orders`, `acct_product_media`, `acct_product_variants`, `acct_products`, `acct_selling_prices`, `acct_stock_movements`, `acct_stock_transfer_lines`, `acct_stock_transfers`

## /shop/account/forgot

- Route: `/shop/account/forgot`
- Source: [src/app/shop/account/forgot/page.tsx](../../src/app/shop/account/forgot/page.tsx)
- Access: Outside workspace; public or shop-account-specific checks apply
- Purpose: See page source and linked modules for redirect or dynamic content.
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): `email`, `password`
- Direct guard calls: Inspect page dependencies / layout
- Direct action imports: None
- Referenced tables (dependency closure): None detected

## /shop/account/login

- Route: `/shop/account/login`
- Source: [src/app/shop/account/login/page.tsx](../../src/app/shop/account/login/page.tsx)
- Access: Outside workspace; public or shop-account-specific checks apply
- Purpose: See page source and linked modules for redirect or dynamic content.
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): `email`, `name`, `password`, `phone`
- Direct guard calls: Inspect page dependencies / layout
- Direct action imports: None
- Referenced tables (dependency closure): `acct_business_hosts`, `acct_business_settings`, `acct_legal_businesses`, `acct_offer_products`, `acct_offers`, `acct_online_order_lines`, `acct_online_orders`, `acct_product_media`, `acct_product_variants`, `acct_products`, `acct_selling_prices`, `acct_shop_customers`, `acct_shop_email_verifications`, `acct_shop_sessions`, `acct_stock_movements`, `acct_stock_transfer_lines`, `acct_stock_transfers`

## Your orders

- Route: `/shop/account`
- Source: [src/app/shop/account/page.tsx](../../src/app/shop/account/page.tsx)
- Access: Outside workspace; public or shop-account-specific checks apply
- Purpose: Your orders
- Static headings: Your orders
- Named form controls (including imported UI): None detected statically
- Direct guard calls: Inspect page dependencies / layout
- Direct action imports: None
- Referenced tables (dependency closure): `acct_business_hosts`, `acct_business_settings`, `acct_legal_businesses`, `acct_offer_products`, `acct_offers`, `acct_online_order_lines`, `acct_online_orders`, `acct_product_media`, `acct_product_variants`, `acct_products`, `acct_selling_prices`, `acct_shop_customers`, `acct_shop_email_verifications`, `acct_shop_sessions`, `acct_stock_movements`, `acct_stock_transfer_lines`, `acct_stock_transfers`

## /shop/account/register

- Route: `/shop/account/register`
- Source: [src/app/shop/account/register/page.tsx](../../src/app/shop/account/register/page.tsx)
- Access: Outside workspace; public or shop-account-specific checks apply
- Purpose: See page source and linked modules for redirect or dynamic content.
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): `email`, `name`, `password`, `phone`
- Direct guard calls: Inspect page dependencies / layout
- Direct action imports: None
- Referenced tables (dependency closure): `acct_business_hosts`, `acct_business_settings`, `acct_legal_businesses`, `acct_offer_products`, `acct_offers`, `acct_online_order_lines`, `acct_online_orders`, `acct_product_media`, `acct_product_variants`, `acct_products`, `acct_selling_prices`, `acct_shop_customers`, `acct_shop_email_verifications`, `acct_shop_sessions`, `acct_stock_movements`, `acct_stock_transfer_lines`, `acct_stock_transfers`

## /shop/account/reset

- Route: `/shop/account/reset`
- Source: [src/app/shop/account/reset/page.tsx](../../src/app/shop/account/reset/page.tsx)
- Access: Outside workspace; public or shop-account-specific checks apply
- Purpose: See page source and linked modules for redirect or dynamic content.
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): `email`, `password`
- Direct guard calls: Inspect page dependencies / layout
- Direct action imports: None
- Referenced tables (dependency closure): None detected

## Confirm your email

- Route: `/shop/account/verify`
- Source: [src/app/shop/account/verify/page.tsx](../../src/app/shop/account/verify/page.tsx)
- Access: Outside workspace; public or shop-account-specific checks apply
- Purpose: Confirm your email
- Static headings: Confirm your email
- Named form controls (including imported UI): `token`
- Direct guard calls: Inspect page dependencies / layout
- Direct action imports: `@/lib/shop-verify-actions`
- Referenced tables (dependency closure): `acct_business_hosts`, `acct_business_settings`, `acct_legal_businesses`, `acct_offer_products`, `acct_offers`, `acct_online_order_lines`, `acct_online_orders`, `acct_product_media`, `acct_product_variants`, `acct_products`, `acct_selling_prices`, `acct_shop_customers`, `acct_shop_email_verifications`, `acct_stock_movements`, `acct_stock_transfer_lines`, `acct_stock_transfers`

## /shop/bill/[token]

- Route: `/shop/bill/[token]`
- Source: [src/app/shop/bill/[token]/page.tsx](../../src/app/shop/bill/[token]/page.tsx)
- Access: Outside workspace; public or shop-account-specific checks apply
- Purpose: See page source and linked modules for redirect or dynamic content.
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): None detected statically
- Direct guard calls: Inspect page dependencies / layout
- Direct action imports: None
- Referenced tables (dependency closure): `acct_bill_terms`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_customers`, `acct_expenses`, `acct_invoice_shares`, `acct_legal_businesses`, `acct_offer_products`, `acct_offers`, `acct_online_order_lines`, `acct_online_orders`, `acct_product_media`, `acct_product_variants`, `acct_products`, `acct_purchase_headers`, `acct_purchase_lines`, `acct_sales_headers`, `acct_sales_lines`, `acct_sales_payments`, `acct_sales_return_lines`, `acct_sales_returns`, `acct_selling_prices`, `acct_stock_batches`, `acct_stock_movements`, `acct_stock_transfer_lines`, `acct_stock_transfers`, `acct_suppliers`

## /shop/cart

- Route: `/shop/cart`
- Source: [src/app/shop/cart/page.tsx](../../src/app/shop/cart/page.tsx)
- Access: Outside workspace; public or shop-account-specific checks apply
- Purpose: See page source and linked modules for redirect or dynamic content.
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): None detected statically
- Direct guard calls: Inspect page dependencies / layout
- Direct action imports: None
- Referenced tables (dependency closure): None detected

## /shop/checkout

- Route: `/shop/checkout`
- Source: [src/app/shop/checkout/page.tsx](../../src/app/shop/checkout/page.tsx)
- Access: Outside workspace; public or shop-account-specific checks apply
- Purpose: See page source and linked modules for redirect or dynamic content.
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): `address`, `city`, `country`, `country_other`, `email`, `name`, `note`, `phone`, `postal`, `state`, `website`
- Direct guard calls: Inspect page dependencies / layout
- Direct action imports: None
- Referenced tables (dependency closure): `acct_business_hosts`, `acct_business_settings`, `acct_legal_businesses`, `acct_offer_products`, `acct_offers`, `acct_online_order_lines`, `acct_online_orders`, `acct_product_media`, `acct_product_variants`, `acct_products`, `acct_selling_prices`, `acct_shop_customers`, `acct_shop_email_verifications`, `acct_shop_sessions`, `acct_stock_movements`, `acct_stock_transfer_lines`, `acct_stock_transfers`

## Fresh on the shelf

- Route: `/shop`
- Source: [src/app/shop/page.tsx](../../src/app/shop/page.tsx)
- Access: Outside workspace; public or shop-account-specific checks apply
- Purpose: Fresh on the shelf; Not sure about size or colour?; Shop
- Static headings: Fresh on the shelf; Not sure about size or colour?; Shop
- Named form controls (including imported UI): `fabric`, `q`
- Direct guard calls: Inspect page dependencies / layout
- Direct action imports: None
- Referenced tables (dependency closure): `acct_business_hosts`, `acct_business_settings`, `acct_legal_businesses`, `acct_offer_products`, `acct_offers`, `acct_online_order_lines`, `acct_online_orders`, `acct_product_media`, `acct_product_variants`, `acct_products`, `acct_selling_prices`, `acct_stock_movements`, `acct_stock_transfer_lines`, `acct_stock_transfers`

## Thank you!

- Route: `/shop/thanks`
- Source: [src/app/shop/thanks/page.tsx](../../src/app/shop/thanks/page.tsx)
- Access: Outside workspace; public or shop-account-specific checks apply
- Purpose: Thank you!
- Static headings: Thank you!
- Named form controls (including imported UI): None detected statically
- Direct guard calls: Inspect page dependencies / layout
- Direct action imports: None
- Referenced tables (dependency closure): None detected

## /terms

- Route: `/terms`
- Source: [src/app/terms/page.tsx](../../src/app/terms/page.tsx)
- Access: Outside workspace; public or shop-account-specific checks apply
- Purpose: See page source and linked modules for redirect or dynamic content.
- Static headings: Dynamic or delegated
- Named form controls (including imported UI): None detected statically
- Direct guard calls: Inspect page dependencies / layout
- Direct action imports: None
- Referenced tables (dependency closure): `acct_bill_terms`, `acct_branches`, `acct_business_hosts`, `acct_business_settings`, `acct_legal_businesses`, `acct_offer_products`, `acct_offers`, `acct_online_order_lines`, `acct_online_orders`, `acct_product_media`, `acct_product_variants`, `acct_products`, `acct_sales_headers`, `acct_selling_prices`, `acct_stock_movements`, `acct_stock_transfer_lines`, `acct_stock_transfers`

## Not found

- Route: `/verify/[code]`
- Source: [src/app/verify/[code]/page.tsx](../../src/app/verify/[code]/page.tsx)
- Access: Outside workspace; public or shop-account-specific checks apply
- Purpose: Not found; ✓ Genuine paper
- Static headings: Not found; ✓ Genuine paper
- Named form controls (including imported UI): None detected statically
- Direct guard calls: Inspect page dependencies / layout
- Direct action imports: None
- Referenced tables (dependency closure): `acct_audit_events`, `acct_business_settings`, `acct_document_signatures`, `acct_legal_businesses`


