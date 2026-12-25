# Migration register

For a new empty database, the documented baseline is the base dump through 040, then 041–078 in numeric order. For an existing database, inspect actual schema and migration history before choosing files. This register is not evidence of production application or safe replay.

| Migration | Purpose from filename | Referenced tables |
| --- | --- | --- |
| [migrations/001_investor_capital_account.sql](../../migrations/001_investor_capital_account.sql) | investor capital account | acct_chart_of_accounts, acct_legal_businesses |
| [migrations/002_missing_schema_and_accounts.sql](../../migrations/002_missing_schema_and_accounts.sql) | missing schema and accounts | acct_chart_of_accounts, acct_funding_transactions, acct_legal_businesses, acct_opening_investor_bank_balances |
| [migrations/003_setup_costs.sql](../../migrations/003_setup_costs.sql) | setup costs | acct_chart_of_accounts, acct_expenses, acct_journal_entries, acct_legal_businesses |
| [migrations/004_opening_date_12_oct.sql](../../migrations/004_opening_date_12_oct.sql) | opening date 12 oct | acct_opening_balance_batches |
| [migrations/005_returns_refunds_damages.sql](../../migrations/005_returns_refunds_damages.sql) | returns refunds damages | acct_chart_of_accounts, acct_legal_businesses, acct_sales_refunds, acct_sales_return_lines, acct_sales_returns, acct_stock_damages |
| [migrations/006_setup_costs_as_asset.sql](../../migrations/006_setup_costs_as_asset.sql) | setup costs as asset | acct_chart_of_accounts, acct_legal_businesses |
| [migrations/007_business_settings.sql](../../migrations/007_business_settings.sql) | business settings | acct_business_settings, acct_legal_businesses |
| [migrations/008_whatsapp_reports.sql](../../migrations/008_whatsapp_reports.sql) | whatsapp reports | acct_app_users, acct_business_settings, acct_legal_businesses, acct_whatsapp_outbox, acct_whatsapp_recipients, acct_whatsapp_subscriptions |
| [migrations/009_backfill_barcodes.sql](../../migrations/009_backfill_barcodes.sql) | backfill barcodes | acct_product_variants |
| [migrations/010_customers.sql](../../migrations/010_customers.sql) | customers | acct_customers, acct_legal_businesses, acct_sales_headers |
| [migrations/011_catalogue_media.sql](../../migrations/011_catalogue_media.sql) | catalogue media | acct_product_media, acct_stock_events |
| [migrations/012_customer_messages.sql](../../migrations/012_customer_messages.sql) | customer messages | acct_customer_messages |
| [migrations/013_stock_reports.sql](../../migrations/013_stock_reports.sql) | stock reports | acct_stock_drafts, acct_stock_reporters |
| [migrations/014_online_shop.sql](../../migrations/014_online_shop.sql) | online shop | acct_products |
| [migrations/015_instagram_posts.sql](../../migrations/015_instagram_posts.sql) | instagram posts | acct_instagram_posts |
| [migrations/016_shop_prices.sql](../../migrations/016_shop_prices.sql) | shop prices | acct_product_variants |
| [migrations/017_gst_ready.sql](../../migrations/017_gst_ready.sql) | gst ready | acct_business_settings, acct_legal_businesses, acct_products, acct_purchase_lines, acct_sales_headers, acct_sales_lines |
| [migrations/018_supplier_returns_free_stock.sql](../../migrations/018_supplier_returns_free_stock.sql) | supplier returns free stock | acct_chart_of_accounts, acct_free_stock, acct_free_stock_lines, acct_legal_businesses, acct_supplier_refunds, acct_supplier_return_lines, acct_supplier_return_replacements, acct_supplier_returns |
| [migrations/019_items_on_approval.sql](../../migrations/019_items_on_approval.sql) | items on approval | acct_approval_handouts, acct_approval_items |
| [migrations/020_cash_closing.sql](../../migrations/020_cash_closing.sql) | cash closing | acct_cash_closings |
| [migrations/021_settlement_discount.sql](../../migrations/021_settlement_discount.sql) | settlement discount | acct_sales_payments |
| [migrations/022_sale_submit_token.sql](../../migrations/022_sale_submit_token.sql) | sale submit token | acct_sales_headers |
| [migrations/023_stock_count_low_stock.sql](../../migrations/023_stock_count_low_stock.sql) | stock count low stock | acct_product_variants, acct_stock_count_lines, acct_stock_counts |
| [migrations/024_auditor_role.sql](../../migrations/024_auditor_role.sql) | auditor role | acct_user_access |
| [migrations/025_auditor_adjustments.sql](../../migrations/025_auditor_adjustments.sql) | auditor adjustments | acct_auditor_adjustments |
| [migrations/026_salaries_and_spending.sql](../../migrations/026_salaries_and_spending.sql) | salaries and spending | acct_employees, acct_expenses, acct_salary_payments |
| [migrations/027_party_link_setoff.sql](../../migrations/027_party_link_setoff.sql) | party link setoff | acct_customers, acct_party_setoff_lines, acct_party_setoffs, acct_purchase_payments, acct_sales_payments, acct_suppliers |
| [migrations/028_purchase_orders.sql](../../migrations/028_purchase_orders.sql) | purchase orders | acct_purchase_order_lines, acct_purchase_orders |
| [migrations/029_manager_investor_logins.sql](../../migrations/029_manager_investor_logins.sql) | manager investor logins | acct_user_access |
| [migrations/030_fixed_assets.sql](../../migrations/030_fixed_assets.sql) | fixed assets | acct_asset_dep_runs, acct_asset_depreciation, acct_chart_of_accounts, acct_fixed_assets, acct_legal_businesses |
| [migrations/031_staff_advances.sql](../../migrations/031_staff_advances.sql) | staff advances | acct_chart_of_accounts, acct_expense_payments, acct_legal_businesses, acct_salary_payments, acct_staff_advance_recoveries, acct_staff_advances |
| [migrations/032_cash_denominations.sql](../../migrations/032_cash_denominations.sql) | cash denominations | acct_cash_closings |
| [migrations/033_online_orders.sql](../../migrations/033_online_orders.sql) | online orders | acct_online_order_lines, acct_online_orders |
| [migrations/034_online_details_offers.sql](../../migrations/034_online_details_offers.sql) | online details offers | acct_offer_products, acct_offers, acct_online_order_lines, acct_product_variants, acct_products |
| [migrations/035_shop_customers.sql](../../migrations/035_shop_customers.sql) | shop customers | acct_online_orders, acct_shop_customers, acct_shop_sessions |
| [migrations/036_shop_password_resets.sql](../../migrations/036_shop_password_resets.sql) | shop password resets | acct_shop_customers, acct_shop_password_resets |
| [migrations/037_owner_money.sql](../../migrations/037_owner_money.sql) | owner money | acct_owner_money |
| [migrations/038_invoice_shares.sql](../../migrations/038_invoice_shares.sql) | invoice shares | acct_invoice_shares |
| [migrations/039_cash_taken_destination.sql](../../migrations/039_cash_taken_destination.sql) | cash taken destination | acct_cash_closings |
| [migrations/040_funding_confirmation.sql](../../migrations/040_funding_confirmation.sql) | funding confirmation | acct_funding_transactions |
| [migrations/041_shop_email_verification.sql](../../migrations/041_shop_email_verification.sql) | shop email verification | acct_shop_customers, acct_shop_email_verifications |
| [migrations/042_sale_delivery_charge.sql](../../migrations/042_sale_delivery_charge.sql) | sale delivery charge | acct_chart_of_accounts, acct_legal_businesses, acct_sales_headers |
| [migrations/043_stock_finds.sql](../../migrations/043_stock_finds.sql) | stock finds | acct_stock_count_lines, acct_stock_finds |
| [migrations/044_exchange.sql](../../migrations/044_exchange.sql) | exchange | acct_sales_payments |
| [migrations/045_morning_digest.sql](../../migrations/045_morning_digest.sql) | morning digest | acct_whatsapp_subscriptions |
| [migrations/046_chatbot.sql](../../migrations/046_chatbot.sql) | chatbot | acct_bot_answers, acct_bot_conversations, acct_bot_messages |
| [migrations/047_investor_returns.sql](../../migrations/047_investor_returns.sql) | investor returns | acct_chart_of_accounts, acct_funding_transactions, acct_legal_businesses |
| [migrations/048_estimates_address.sql](../../migrations/048_estimates_address.sql) | estimates address | acct_sales_headers |
| [migrations/049_social_posts.sql](../../migrations/049_social_posts.sql) | social posts | acct_instagram_posts |
| [migrations/050_exchange_index.sql](../../migrations/050_exchange_index.sql) | exchange index | acct_sales_payments |
| [migrations/051_posting_failures.sql](../../migrations/051_posting_failures.sql) | posting failures | acct_posting_failures |
| [migrations/052_stock_movement_key.sql](../../migrations/052_stock_movement_key.sql) | stock movement key | acct_stock_movements |
| [migrations/053_return_delivery_refund.sql](../../migrations/053_return_delivery_refund.sql) | return delivery refund | acct_sales_returns |
| [migrations/054_login_attempts.sql](../../migrations/054_login_attempts.sql) | login attempts | acct_login_attempts |
| [migrations/055_loans_payable_account.sql](../../migrations/055_loans_payable_account.sql) | loans payable account | acct_chart_of_accounts, acct_legal_businesses |
| [migrations/056_vouchers.sql](../../migrations/056_vouchers.sql) | vouchers | acct_vouchers |
| [migrations/057_expense_payee.sql](../../migrations/057_expense_payee.sql) | expense payee | acct_expenses |
| [migrations/058_document_register.sql](../../migrations/058_document_register.sql) | document register | acct_document_copies, acct_document_log |
| [migrations/059_quantity_prices.sql](../../migrations/059_quantity_prices.sql) | quantity prices | acct_product_variants |
| [migrations/060_selling_prices.sql](../../migrations/060_selling_prices.sql) | selling prices | acct_selling_prices |
| [migrations/061_bank_statements.sql](../../migrations/061_bank_statements.sql) | bank statements | acct_bank_statement_lines |
| [migrations/062_staff_record.sql](../../migrations/062_staff_record.sql) | staff record | acct_employee_pay_history, acct_employees |
| [migrations/063_rewards.sql](../../migrations/063_rewards.sql) | rewards | acct_coupons, acct_sale_rewards |
| [migrations/064_offer_branches.sql](../../migrations/064_offer_branches.sql) | offer branches | acct_coupons, acct_offers |
| [migrations/065_two_step_login.sql](../../migrations/065_two_step_login.sql) | two step login | acct_login_challenges, acct_user_backup_codes, acct_user_totp |
| [migrations/066_bill_terms.sql](../../migrations/066_bill_terms.sql) | bill terms | acct_bill_terms, acct_sales_headers |
| [migrations/067_customer_notes.sql](../../migrations/067_customer_notes.sql) | customer notes | acct_customer_notes |
| [migrations/068_leads.sql](../../migrations/068_leads.sql) | leads | acct_leads |
| [migrations/069_deals.sql](../../migrations/069_deals.sql) | deals | acct_deals |
| [migrations/070_lots.sql](../../migrations/070_lots.sql) | lots | acct_purchase_lines, acct_sales_lines |
| [migrations/071_serials.sql](../../migrations/071_serials.sql) | serials | acct_product_variants, acct_serials |
| [migrations/072_cash_note_log.sql](../../migrations/072_cash_note_log.sql) | cash note log | acct_cash_note_log |
| [migrations/073_reel_tracks.sql](../../migrations/073_reel_tracks.sql) | reel tracks | acct_reel_tracks |
| [migrations/074_wa_broadcasts.sql](../../migrations/074_wa_broadcasts.sql) | wa broadcasts | acct_customers, acct_wa_broadcast_recipients, acct_wa_broadcasts, acct_wa_delivery |
| [migrations/075_supplier_payment_batches.sql](../../migrations/075_supplier_payment_batches.sql) | supplier payment batches | acct_purchase_payments |
| [migrations/076_owner_accounts_cash_destinations.sql](../../migrations/076_owner_accounts_cash_destinations.sql) | owner accounts cash destinations | acct_cash_closings, acct_expense_payments, acct_owner_accounts, acct_owner_money, acct_purchase_payments |
| [migrations/077_wa_status_log.sql](../../migrations/077_wa_status_log.sql) | wa status log | acct_wa_status_log |
| [migrations/078_follow_ups.sql](../../migrations/078_follow_ups.sql) | follow ups | acct_customer_notes |
| [migrations/079_service_tickets.sql](../../migrations/079_service_tickets.sql) | service tickets | acct_service_ticket_log, acct_service_tickets |
| [migrations/080_budgets.sql](../../migrations/080_budgets.sql) | budgets | acct_budgets |
| [migrations/081_approval_requests.sql](../../migrations/081_approval_requests.sql) | approval requests | acct_approval_requests |
| [migrations/082_customer_credit.sql](../../migrations/082_customer_credit.sql) | customer credit | acct_customer_credits, acct_sales_payments |
| [migrations/083_business_hosts_and_brand.sql](../../migrations/083_business_hosts_and_brand.sql) | business hosts and brand | acct_business_hosts, acct_business_settings, acct_legal_businesses |
| [migrations/084_letter_templates.sql](../../migrations/084_letter_templates.sql) | letter templates | acct_legal_businesses, acct_letter_templates |
| [migrations/085_account_map.sql](../../migrations/085_account_map.sql) | account map | acct_account_map, acct_legal_businesses |
| [migrations/086_business_payment_account.sql](../../migrations/086_business_payment_account.sql) | business payment account | acct_sales_payments |
| [migrations/087_document_number_codes.sql](../../migrations/087_document_number_codes.sql) | document number codes | acct_business_settings, acct_divisions, acct_legal_businesses |
| [migrations/088_payroll.sql](../../migrations/088_payroll.sql) | payroll | acct_business_settings, acct_chart_of_accounts, acct_employees, acct_expenses, acct_legal_businesses, acct_pay_components, acct_payslips, acct_statutory_remittances |
| [migrations/089_tax_and_year_end.sql](../../migrations/089_tax_and_year_end.sql) | tax and year end | acct_customers, acct_legal_businesses, acct_loan_year_figures, acct_loans, acct_suppliers, acct_tax_challans, acct_tax_documents, acct_tax_statement_lines |
| [migrations/090_gst.sql](../../migrations/090_gst.sql) | gst | acct_business_settings, acct_chart_of_accounts, acct_expenses, acct_gst_payments, acct_legal_businesses, acct_products, acct_purchase_headers, acct_sales_headers, acct_sales_returns, acct_supplier_returns, acct_suppliers |
| [migrations/091_staff_attendance_statutory.sql](../../migrations/091_staff_attendance_statutory.sql) | staff attendance statutory | acct_attendance, acct_employees, acct_legal_businesses, acct_statutory_login_views, acct_statutory_logins |
| [migrations/092_hourly_workers.sql](../../migrations/092_hourly_workers.sql) | hourly workers | acct_employees |
| [migrations/093_staff_folder_and_papers.sql](../../migrations/093_staff_folder_and_papers.sql) | staff folder and papers | acct_employee_documents, acct_employees, acct_legal_businesses |
| [migrations/094_attendance_unmatched.sql](../../migrations/094_attendance_unmatched.sql) | attendance unmatched | acct_attendance_unmatched, acct_legal_businesses |
| [migrations/095_staff_id_and_contact.sql](../../migrations/095_staff_id_and_contact.sql) | staff id and contact | acct_employees |
| [migrations/096_letter_sends.sql](../../migrations/096_letter_sends.sql) | letter sends | acct_legal_businesses, acct_letter_sends |
| [migrations/097_returns_clear_unpaid_bills.sql](../../migrations/097_returns_clear_unpaid_bills.sql) | returns clear unpaid bills | acct_sales_headers, acct_sales_payments, acct_sales_refunds, acct_sales_returns |
| [migrations/098_personal_money.sql](../../migrations/098_personal_money.sql) | personal money | acct_owner_accounts, acct_personal_entries, acct_personal_investments, acct_personal_loans |
| [migrations/099_personal_bank_details.sql](../../migrations/099_personal_bank_details.sql) | personal bank details | acct_owner_accounts |
| [migrations/100_bank_reconcile.sql](../../migrations/100_bank_reconcile.sql) | bank reconcile | acct_bank_reconcile_checks, acct_bank_reconcile_ticks |
| [migrations/101_ai_drafts.sql](../../migrations/101_ai_drafts.sql) | ai drafts | acct_ai_drafts |
| [migrations/102_division_trade.sql](../../migrations/102_division_trade.sql) | division trade | acct_divisions |
| [migrations/103_ai_draft_outcome.sql](../../migrations/103_ai_draft_outcome.sql) | ai draft outcome | acct_ai_drafts |
| [migrations/104_transfer_shortages.sql](../../migrations/104_transfer_shortages.sql) | transfer shortages | acct_stock_transfer_lines, acct_stock_transfer_shortages |
| [migrations/105_purchase_order_receipts.sql](../../migrations/105_purchase_order_receipts.sql) | purchase order receipts | acct_purchase_headers, acct_purchase_orders |
| [migrations/106_payslip_overrides_and_accepted_copies.sql](../../migrations/106_payslip_overrides_and_accepted_copies.sql) | payslip overrides and accepted copies | acct_letter_sends, acct_payslips |
| [migrations/107_product_name_abhicore.sql](../../migrations/107_product_name_abhicore.sql) | product name abhicore | acct_business_settings |
| [migrations/108_staff_logins_and_access.sql](../../migrations/108_staff_logins_and_access.sql) | staff logins and access | acct_app_users, acct_customers, acct_employees, acct_legal_businesses, acct_user_access, acct_user_permissions |
| [migrations/109_sold_by.sql](../../migrations/109_sold_by.sql) | sold by | acct_sales_headers |
| [migrations/110_staff_postings_and_shifts.sql](../../migrations/110_staff_postings_and_shifts.sql) | staff postings and shifts | acct_employees, acct_expense_shares, acct_legal_businesses, acct_staff_postings, acct_staff_shift_moves |
| [migrations/111_staff_requests.sql](../../migrations/111_staff_requests.sql) | staff requests | acct_employees, acct_legal_businesses, acct_staff_requests |
| [migrations/112_supplier_short_code.sql](../../migrations/112_supplier_short_code.sql) | supplier short code | acct_suppliers |
| [migrations/113_helper_and_targets.sql](../../migrations/113_helper_and_targets.sql) | helper and targets | acct_legal_businesses, acct_sales_headers, acct_staff_targets |
| [migrations/114_user_work_scope.sql](../../migrations/114_user_work_scope.sql) | user work scope | acct_legal_businesses, acct_user_scopes |
| [migrations/115_branch_shop_places.sql](../../migrations/115_branch_shop_places.sql) | branch shop places | acct_branches, acct_inventory_locations, acct_user_access |
| [migrations/116_cash_handover.sql](../../migrations/116_cash_handover.sql) | cash handover | acct_cash_note_log, acct_change_settlements, acct_legal_businesses |
| [migrations/117_staff_photo.sql](../../migrations/117_staff_photo.sql) | staff photo | acct_employees |
| [migrations/118_advance_taken_off_salary.sql](../../migrations/118_advance_taken_off_salary.sql) | advance taken off salary | acct_expense_payments |
| [migrations/119_esignatures.sql](../../migrations/119_esignatures.sql) | esignatures | acct_business_settings, acct_document_signatures |
| [migrations/120_group_office_salaries.sql](../../migrations/120_group_office_salaries.sql) | group office salaries | acct_account_map, acct_branches, acct_chart_of_accounts, acct_employees, acct_expenses |
| [migrations/121_bank_reports.sql](../../migrations/121_bank_reports.sql) | bank reports | acct_bank_reports, acct_legal_businesses |
| [migrations/122_opening_stock.sql](../../migrations/122_opening_stock.sql) | opening stock | acct_opening_stock |
| [migrations/123_group_and_division_costs.sql](../../migrations/123_group_and_division_costs.sql) | group and division costs | acct_account_map, acct_chart_of_accounts |
| [migrations/124_batches_expiry_mrp.sql](../../migrations/124_batches_expiry_mrp.sql) | batches expiry mrp | acct_divisions, acct_product_variants, acct_purchase_lines, acct_stock_batches, acct_stock_movements |
| [migrations/125_stock_count_batches.sql](../../migrations/125_stock_count_batches.sql) | stock count batches | acct_stock_count_lines |
| [migrations/126_reporting_structure.sql](../../migrations/126_reporting_structure.sql) | reporting structure | acct_legal_businesses, acct_position_changes, acct_position_revisions, acct_positions |
| [migrations/127_bank_report_chapters.sql](../../migrations/127_bank_report_chapters.sql) | bank report chapters | acct_bank_reports |
| [migrations/128_bank_packs.sql](../../migrations/128_bank_packs.sql) | bank packs | acct_bank_packs, acct_legal_businesses |
| [migrations/129_owner_money_place.sql](../../migrations/129_owner_money_place.sql) | owner money place | acct_owner_money |
| [migrations/130_person_links_paid_to.sql](../../migrations/130_person_links_paid_to.sql) | person links paid to | acct_funding_transactions, acct_purchase_payments, acct_suppliers |
| [migrations/131_cash_deposits.sql](../../migrations/131_cash_deposits.sql) | cash deposits | acct_cash_deposits, acct_legal_businesses |
| [migrations/132_loan_papers.sql](../../migrations/132_loan_papers.sql) | loan papers | acct_legal_businesses, acct_loan_paper_items |
| [migrations/133_quality_issues.sql](../../migrations/133_quality_issues.sql) | quality issues | acct_legal_businesses, acct_quality_issues |
| [migrations/134_quality_documents.sql](../../migrations/134_quality_documents.sql) | quality documents | acct_legal_businesses, acct_quality_doc_versions, acct_quality_docs |
| [migrations/135_operation_keys.sql](../../migrations/135_operation_keys.sql) | operation keys | acct_legal_businesses, acct_operation_keys |
| [migrations/136_approval_post_attempt.sql](../../migrations/136_approval_post_attempt.sql) | approval post attempt | acct_approval_requests |
| [migrations/137_tax_challan_paid_from.sql](../../migrations/137_tax_challan_paid_from.sql) | tax challan paid from | acct_tax_challans |
| [migrations/138_tax_challan_owner_money_link.sql](../../migrations/138_tax_challan_owner_money_link.sql) | tax challan owner money link | acct_tax_challans |
| [migrations/139_payment_transfers_and_receipt_uploads.sql](../../migrations/139_payment_transfers_and_receipt_uploads.sql) | payment transfers and receipt uploads | acct_legal_businesses, acct_payment_transfer_parts, acct_payment_transfers, acct_tax_documents |
| [migrations/140_transfer_part_states_and_receipt_fingerprint.sql](../../migrations/140_transfer_part_states_and_receipt_fingerprint.sql) | transfer part states and receipt fingerprint | acct_payment_transfer_parts, acct_tax_documents |
| [migrations/141_transfer_attempt_and_checked_parts.sql](../../migrations/141_transfer_attempt_and_checked_parts.sql) | transfer attempt and checked parts | acct_payment_transfer_parts |
| [migrations/142_transfer_check_outcomes.sql](../../migrations/142_transfer_check_outcomes.sql) | transfer check outcomes | acct_payment_transfer_parts |
| [migrations/143_ai_draft_key_and_whatsapp_inbox.sql](../../migrations/143_ai_draft_key_and_whatsapp_inbox.sql) | ai draft key and whatsapp inbox | acct_ai_drafts, acct_legal_businesses, acct_whatsapp_inbox |
| [migrations/144_whatsapp_retry_and_request_refs.sql](../../migrations/144_whatsapp_retry_and_request_refs.sql) | whatsapp retry and request refs | acct_ai_drafts, acct_whatsapp_inbox, acct_whatsapp_inbox_history |
| [migrations/145_ai_requests_and_whatsapp_replies.sql](../../migrations/145_ai_requests_and_whatsapp_replies.sql) | ai requests and whatsapp replies | acct_ai_requests, acct_legal_businesses, acct_whatsapp_inbox |
| [migrations/146_my_money_start_and_plans.sql](../../migrations/146_my_money_start_and_plans.sql) | my money start and plans | acct_legal_businesses, acct_personal_entries, acct_personal_note_updates, acct_personal_notes, acct_personal_settings, acct_personal_start_balances |
| [migrations/147_ai_action_plans_and_reply_sending.sql](../../migrations/147_ai_action_plans_and_reply_sending.sql) | ai action plans and reply sending | acct_ai_request_actions, acct_ai_requests, acct_legal_businesses, acct_whatsapp_inbox |
| [migrations/148_ai_action_expected_facts.sql](../../migrations/148_ai_action_expected_facts.sql) | ai action expected facts | acct_ai_request_actions |
| [migrations/149_bot_reply_states.sql](../../migrations/149_bot_reply_states.sql) | bot reply states | acct_bot_messages |
| [migrations/150_personal_form16.sql](../../migrations/150_personal_form16.sql) | personal form16 | acct_legal_businesses, acct_personal_form16 |
| [migrations/151_scheduled_payments.sql](../../migrations/151_scheduled_payments.sql) | scheduled payments | acct_legal_businesses, acct_scheduled_payments |
| [migrations/152_form16_other_deductions.sql](../../migrations/152_form16_other_deductions.sql) | form16 other deductions | acct_personal_form16 |
| [migrations/153_due_to_pay_remainders_and_form16_files.sql](../../migrations/153_due_to_pay_remainders_and_form16_files.sql) | due to pay remainders and form16 files | acct_personal_form16, acct_scheduled_payments |
| [migrations/154_festivals_and_place_budgets.sql](../../migrations/154_festivals_and_place_budgets.sql) | festivals and place budgets | acct_festivals, acct_legal_businesses, acct_place_budgets |
| [migrations/155_automatic_setoffs.sql](../../migrations/155_automatic_setoffs.sql) | automatic setoffs | acct_party_setoff_lines, acct_party_setoffs |
| [migrations/156_private_history.sql](../../migrations/156_private_history.sql) | private history | acct_audit_events, acct_legal_businesses, acct_personal_history |

