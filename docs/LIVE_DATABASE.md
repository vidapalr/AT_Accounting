# Live database record

Author: Ravi Shanker Vidapalapati. Created 14 Dec 2026 (tracker 1.59 part 5); 15 Dec 2026 (tracker 1.60): evidence
files and notes are kept. What has been run on the LIVE database, file by file. Kept by hand;
`node scripts/migration-register.mjs` only adds rows for new files and never removes a row, a note or an evidence
link (it stops without writing if it would). A file stays here after a code rollback (its table stays in the
database). The app's own list is [MIGRATIONS.md](MIGRATIONS.md). Write your own notes under "Notes kept as
written" at the end; a note written anywhere else is moved there, never deleted.

| Status | Meaning |
|---|---|
| Included in base | Part of `db/base_schema_2026-10-28.sql` (001 to 040): a new database has it. |
| Verified | `scripts/verify-migrations.sql` said Present (with no "check by hand"), or a person checked the data or structure by hand and wrote what in "check after". |
| Pending | Confirmed missing on live and needed: run it. |
| Unknown | No evidence yet, or a "check by hand" is still open. **Do not run it just because the date is blank.** Run the live check first. |
| Failed | Run on live and gave an error: see the result column. |
| Superseded | Not needed any more (the file says so); running it does nothing harmful. |

How: paste `scripts/verify-migrations.sql` on live (it only reads) and tick **Show all** so all rows are shown.
Save the whole result as a new dated file in [live-checks/](live-checks/) (copy the latest one; leave out the
database name, server and web addresses). Then update the rows here: Present → Verified; Missing → Pending;
"Partly present or different" or "check by hand" → read the file with the developer first. Run only Pending files,
in number order; take a backup first for a file that changes data. Then run the check again and save that too.

Required now: **135_operation_keys.sql** (the check must say Present: the table and a UNIQUE key on exactly
legal_business_id, op_key) and **136_approval_post_attempt.sql** (column post_attempt INT UNSIGNED NOT NULL DEFAULT 0).

| No. | File | Live status | Live: date run | Live: run by | Live: result | Live: check after |
|---|---|---|---|---|---|---|
| 001 | 001_investor_capital_account.sql | Included in base |  |  |  |  |
| 002 | 002_missing_schema_and_accounts.sql | Included in base |  |  |  |  |
| 003 | 003_setup_costs.sql | Included in base |  |  |  |  |
| 004 | 004_opening_date_12_oct.sql | Included in base |  |  |  |  |
| 005 | 005_returns_refunds_damages.sql | Included in base |  |  |  |  |
| 006 | 006_setup_costs_as_asset.sql | Included in base |  |  |  |  |
| 007 | 007_business_settings.sql | Included in base |  |  |  |  |
| 008 | 008_whatsapp_reports.sql | Included in base |  |  |  |  |
| 009 | 009_backfill_barcodes.sql | Included in base |  |  |  |  |
| 010 | 010_customers.sql | Included in base |  |  |  |  |
| 011 | 011_catalogue_media.sql | Included in base |  |  |  |  |
| 012 | 012_customer_messages.sql | Included in base |  |  |  |  |
| 013 | 013_stock_reports.sql | Included in base |  |  |  |  |
| 014 | 014_online_shop.sql | Included in base |  |  |  |  |
| 015 | 015_instagram_posts.sql | Included in base |  |  |  |  |
| 016 | 016_shop_prices.sql | Included in base |  |  |  |  |
| 017 | 017_gst_ready.sql | Included in base |  |  |  |  |
| 018 | 018_supplier_returns_free_stock.sql | Included in base |  |  |  |  |
| 019 | 019_items_on_approval.sql | Included in base |  |  |  |  |
| 020 | 020_cash_closing.sql | Included in base |  |  |  |  |
| 021 | 021_settlement_discount.sql | Included in base |  |  |  |  |
| 022 | 022_sale_submit_token.sql | Included in base |  |  |  |  |
| 023 | 023_stock_count_low_stock.sql | Included in base |  |  |  |  |
| 024 | 024_auditor_role.sql | Included in base |  |  |  |  |
| 025 | 025_auditor_adjustments.sql | Included in base |  |  |  |  |
| 026 | 026_salaries_and_spending.sql | Included in base |  |  |  |  |
| 027 | 027_party_link_setoff.sql | Included in base |  |  |  |  |
| 028 | 028_purchase_orders.sql | Included in base |  |  |  |  |
| 029 | 029_manager_investor_logins.sql | Included in base |  |  |  |  |
| 030 | 030_fixed_assets.sql | Included in base |  |  |  |  |
| 031 | 031_staff_advances.sql | Included in base |  |  |  |  |
| 032 | 032_cash_denominations.sql | Included in base |  |  |  |  |
| 033 | 033_online_orders.sql | Included in base |  |  |  |  |
| 034 | 034_online_details_offers.sql | Included in base |  |  |  |  |
| 035 | 035_shop_customers.sql | Included in base |  |  |  |  |
| 036 | 036_shop_password_resets.sql | Included in base |  |  |  |  |
| 037 | 037_owner_money.sql | Included in base |  |  |  |  |
| 038 | 038_invoice_shares.sql | Included in base |  |  |  |  |
| 039 | 039_cash_taken_destination.sql | Included in base |  |  |  |  |
| 040 | 040_funding_confirmation.sql | Included in base |  |  |  |  |
| 041 | 041_shop_email_verification.sql | Unknown |  |  | Present (data change: check by hand) (live check 15 Dec 2026) | Still to check by hand; see [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 042 | 042_sale_delivery_charge.sql | Unknown |  |  | Present (data change: check by hand) (live check 15 Dec 2026) | Still to check by hand; see [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 043 | 043_stock_finds.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 044 | 044_exchange.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 045 | 045_morning_digest.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 046 | 046_chatbot.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 047 | 047_investor_returns.sql | Unknown |  |  | Present (data change: check by hand) (live check 15 Dec 2026) | Still to check by hand; see [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 048 | 048_estimates_address.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 049 | 049_social_posts.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 050 | 050_exchange_index.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 051 | 051_posting_failures.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 052 | 052_stock_movement_key.sql | Unknown |  |  | Present (structure change: check by hand) (live check 15 Dec 2026) | Still to check by hand; see [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 053 | 053_return_delivery_refund.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 054 | 054_login_attempts.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 055 | 055_loans_payable_account.sql | Unknown |  |  | data change: check by hand (live check 15 Dec 2026) | Still to check by hand; see [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 056 | 056_vouchers.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 057 | 057_expense_payee.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 058 | 058_document_register.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 059 | 059_quantity_prices.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 060 | 060_selling_prices.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 061 | 061_bank_statements.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 062 | 062_staff_record.sql | Unknown |  |  | Present (data change: check by hand) (live check 15 Dec 2026) | Still to check by hand; see [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 063 | 063_rewards.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 064 | 064_offer_branches.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 065 | 065_two_step_login.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 066 | 066_bill_terms.sql | Unknown |  |  | Present (data change: check by hand) (live check 15 Dec 2026) | Still to check by hand; see [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 067 | 067_customer_notes.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 068 | 068_leads.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 069 | 069_deals.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 070 | 070_lots.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 071 | 071_serials.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 072 | 072_cash_note_log.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 073 | 073_reel_tracks.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 074 | 074_wa_broadcasts.sql | Unknown |  |  | Present (data change: check by hand) (live check 15 Dec 2026) | Still to check by hand; see [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 075 | 075_supplier_payment_batches.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 076 | 076_owner_accounts_cash_destinations.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 077 | 077_wa_status_log.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 078 | 078_follow_ups.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 079 | 079_service_tickets.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 080 | 080_budgets.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 081 | 081_approval_requests.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 082 | 082_customer_credit.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 083 | 083_business_hosts_and_brand.sql | Unknown |  |  | Present (data change: check by hand) (live check 15 Dec 2026) | Still to check by hand; see [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 084 | 084_letter_templates.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 085 | 085_account_map.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 086 | 086_business_payment_account.sql | Unknown |  |  | Present (data change: check by hand) (live check 15 Dec 2026) | Still to check by hand; see [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 087 | 087_document_number_codes.sql | Unknown |  |  | data change: check by hand (live check 15 Dec 2026) | Still to check by hand; see [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 088 | 088_payroll.sql | Unknown |  |  | Present (data change: check by hand) (live check 15 Dec 2026) | Still to check by hand; see [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 089 | 089_tax_and_year_end.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 090 | 090_gst.sql | Unknown |  |  | Present (data change: check by hand) (live check 15 Dec 2026) | Still to check by hand; see [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 091 | 091_staff_attendance_statutory.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 092 | 092_hourly_workers.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 093 | 093_staff_folder_and_papers.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 094 | 094_attendance_unmatched.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 095 | 095_staff_id_and_contact.sql | Unknown |  |  | Present (data change: check by hand) (live check 15 Dec 2026) | Still to check by hand; see [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 096 | 096_letter_sends.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 097 | 097_returns_clear_unpaid_bills.sql | Unknown |  |  | data change: check by hand (live check 15 Dec 2026) | Still to check by hand; see [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 098 | 098_personal_money.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 099 | 099_personal_bank_details.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 100 | 100_bank_reconcile.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 101 | 101_ai_drafts.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 102 | 102_division_trade.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 103 | 103_ai_draft_outcome.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 104 | 104_transfer_shortages.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 105 | 105_purchase_order_receipts.sql | Unknown |  |  | Present (data change: check by hand) (live check 15 Dec 2026) | Still to check by hand; see [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 106 | 106_payslip_overrides_and_accepted_copies.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 107 | 107_product_name_abhicore.sql | Unknown |  |  | data change: check by hand (live check 15 Dec 2026) | Still to check by hand; see [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 108 | 108_staff_logins_and_access.sql | Unknown |  |  | Present (data change: check by hand) (live check 15 Dec 2026) | Still to check by hand; see [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 109 | 109_sold_by.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 110 | 110_staff_postings_and_shifts.sql | Unknown |  |  | Present (data change: check by hand) (live check 15 Dec 2026) | Still to check by hand; see [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 111 | 111_staff_requests.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 112 | 112_supplier_short_code.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 113 | 113_helper_and_targets.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 114 | 114_user_work_scope.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 115 | 115_branch_shop_places.sql | Unknown |  |  | data change: check by hand (live check 15 Dec 2026) | Still to check by hand; see [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 116 | 116_cash_handover.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 117 | 117_staff_photo.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 118 | 118_advance_taken_off_salary.sql | Unknown |  |  | structure change: check by hand (live check 15 Dec 2026) | Still to check by hand; see [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 119 | 119_esignatures.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 120 | 120_group_office_salaries.sql | Unknown |  |  | data change: check by hand (live check 15 Dec 2026) | Still to check by hand; see [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 121 | 121_bank_reports.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 122 | 122_opening_stock.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 123 | 123_group_and_division_costs.sql | Unknown |  |  | data change: check by hand (live check 15 Dec 2026) | Still to check by hand; see [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 124 | 124_batches_expiry_mrp.sql | Unknown |  |  | Present (structure change: check by hand; data change: check by hand) (live check 15 Dec 2026) | Still to check by hand; see [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 125 | 125_stock_count_batches.sql | Unknown |  |  | Present (structure change: check by hand) (live check 15 Dec 2026) | Still to check by hand; see [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 126 | 126_reporting_structure.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 127 | 127_bank_report_chapters.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 128 | 128_bank_packs.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 129 | 129_owner_money_place.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 130 | 130_person_links_paid_to.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 131 | 131_cash_deposits.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 132 | 132_loan_papers.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 133 | 133_quality_issues.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 134 | 134_quality_documents.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 135 | 135_operation_keys.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 136 | 136_approval_post_attempt.sql | Verified |  |  | Present (live check 15 Dec 2026) | [live-checks/2026-12-15-full.md](live-checks/2026-12-15-full.md) |
| 137 | 137_tax_challan_paid_from.sql | Verified | by 16 Dec 2026 | Owner | Present (live check 16 Dec 2026) | [live-checks/2026-12-16-after-138.md](live-checks/2026-12-16-after-138.md) |
| 138 | 138_tax_challan_owner_money_link.sql | Verified | 16 Dec 2026 | Owner | Present (live check 16 Dec 2026) | [live-checks/2026-12-16-after-138.md](live-checks/2026-12-16-after-138.md) |
| 139 | 139_payment_transfers_and_receipt_uploads.sql | Unknown | 16 Dec 2026 | Owner | Run (owner: "all the 142 queries are available in the live db", 17 Dec 2026 20:10; check output not yet saved) | Needed by release 2026-12-16-c. The live check counts its two tables and keys; the receipt status list (UPLOADING) is checked by Accounting > Health "database files" |
| 140 | 140_transfer_part_states_and_receipt_fingerprint.sql | Unknown | 16 Dec 2026 | Owner | Run (owner: "all the 142 queries are available in the live db", 17 Dec 2026 20:10; check output not yet saved) | Needed by release 2026-12-16-d (after 139). Owner ran it on 16 Dec 2026; confirm with `scripts/verify-migrations.sql` |
| 141 | 141_transfer_attempt_and_checked_parts.sql | Unknown | by 17 Dec 2026 | Owner | Run (owner: "all the 142 queries are available in the live db", 17 Dec 2026 20:10; check output not yet saved) | Needed by release 2026-12-17-a (prepared as 2026-12-16-f), live since 17 Dec 2026 11:45. Not confirmed on live: if it was not run, Pay a person refuses to make parts with a message. Confirm with `scripts/verify-migrations.sql` (corrected 17 Dec 2026) |
| 142 | 142_transfer_check_outcomes.sql | Unknown | 17 Dec 2026 | Owner | Run (owner: "all the 142 queries are available in the live db", 17 Dec 2026 20:10; check output not yet saved) | Needed by release 2026-12-17-b (live 583b247). Confirm with `scripts/verify-migrations.sql` |
| 143 | 143_ai_draft_key_and_whatsapp_inbox.sql | Unknown | 20 Dec 2026 | Owner | Run (owner: "I have ran the migration file 143 and its live", 20 Dec 2026 20:37; again "all database migration files are in live and run on live database", 21 Dec 2026 12:36; the reviewer reports it Present; check output not yet saved) | Needed by release 2026-12-20-d (live 568c55b) (review D25: one draft per WhatsApp message, message inbox). Run it before the merge. Safe to run twice. Without it, WhatsApp messages are handled as before (no protection against a repeated delivery) |
| 144 | 144_whatsapp_retry_and_request_refs.sql | Unknown | 21 Dec 2026 | Owner | Run (owner: "all database migration files are in live and run on live database", 21 Dec 2026 12:36; check output not yet saved) | Needed by release 2026-12-21-a (live b7e8178). Confirm with `scripts/verify-migrations.sql` |
| 145 | 145_ai_requests_and_whatsapp_replies.sql | Unknown | 21 Dec 2026 | Owner | Run (owner: "run the 145 migration query and its live, all data looks good", 21 Dec 2026 13:06; check output not yet saved) | Needed by release 2026-12-21-b (live 22e4c56). Confirm with `scripts/verify-migrations.sql` |
| 146 | 146_my_money_start_and_plans.sql | Unknown |  |  | Run by the owner (21 Dec 17:02: "All migrations till 147 are live and ran on live db"); the check output was not sent | Needed by release 2026-12-21-c (tracker 1.77: My money start date and Plans and ideas). Safe to run twice. Without it, My money works as before and the new tab and step ask for the file |
| 147 | 147_ai_action_plans_and_reply_sending.sql | Unknown |  |  | Run by the owner (21 Dec 17:02: "All migrations till 147 are live and ran on live db"); the check output was not sent | Needed by release 2026-12-21-d (review D27: assistant action lists, WhatsApp reply "sending" mark, lookups of a stored answer). Needs 145 first. Safe to run twice. Without it, drafts are saved and replies sent as with 145 and stored chat answers are not shown again |
| 148 | 148_ai_action_expected_facts.sql | Unknown |  |  | Run by the owner (22 Dec 16:49: "all the migration files ran in live db"); check output not sent | Needed by release 2026-12-21-f (review D29-02: each assistant action keeps the amount, person and date the message asked for). Needs 147 first. Safe to run twice. Without it, actions that move money are never ticked off by themselves (the message waits for the owner) |
| 149 | 149_bot_reply_states.sql | Unknown |  |  | Run by the owner (confirmed in review D33, 23 Dec 2026: files 001-151 run on live); the check output was not sent | Needed by release 2026-12-22-c (tracker 1.81: customer chatbot reply states). Safe to run twice. Without it the chatbot works as before |
| 150 | 150_personal_form16.sql | Unknown |  |  | Run by the owner (confirmed in review D33, 23 Dec 2026: files 001-151 run on live); the check output was not sent | Needed by release 2026-12-22-e (tracker 1.76: Form 16 in My money > Business and tax). Needs 146 first. Safe to run twice. Without it, the Business and tax tab shows the profit share and tax without salary and says this file is needed; the rest of My money works |
| 151 | 151_scheduled_payments.sql | Unknown |  |  | Run by the owner (confirmed in review D33, 23 Dec 2026: files 001-151 run on live); the check output was not sent | Needed by release 2026-12-22-f (tracker 1.71: scheduled payments, Due to pay). Safe to run twice. Without it, Due to pay says this file is needed; every payment screen works as before |
| 152 | 152_form16_other_deductions.sql | Unknown |  |  | Run by the owner (23 Dec 2026 15:54: "all sql files ran in live and available in live db"); the check output was not sent | Needed by release 2026-12-23-a (review D33-04: Form 16 other section 16 deductions such as professional tax). Needs 150. Safe to run twice. Without it, Form 16 without other deductions still saves; one with them is refused with the reason |
| 153 | 153_due_to_pay_remainders_and_form16_files.sql | Unknown |  |  | Run by the owner (23 Dec 2026 15:54: "all sql files ran in live and available in live db"); the check output was not sent | Needed by release 2026-12-23-d (review D34: Due to pay "plan the rest" once; room for Form 16 file names in each owner's folder). Needs 150 and 151. Safe to run twice. Without it, a part-cancelled plan is shown but its rest cannot be planned (the screen says so), and a Form 16 PDF whose name does not fit is refused with the reason |
| 154 | 154_festivals_and_place_budgets.sql | Unknown |  |  | Run by the owner (23 Dec 2026 18:57: "all the sql migrations queries ran on live db and they are available"); the check output was not sent | Needed by release 2026-12-23-e (prepared as 2026-12-24-a; tracker 4.5 festival dates on Running low; 4.10 division and group own budgets). Safe to run twice. Without it, the festival box and the division / group budget boxes say this file is needed; everything else works as before |
| 155 | 155_automatic_setoffs.sql | Unknown |  |  | Run by the owner (24 Dec 2026 20:12, "Done" after the column check); the check output was not sent | Needed by the automatic set-off release (owner 24 Dec: a person who is both customer and supplier; set-offs made by the app, undone, and undone when an invoice is cancelled). Safe to run twice. Without it, set-offs are made by hand as before; the automatic ones and Undo say this file is needed |
| 156 | 156_private_history.sql | Unknown |  |  | Run on live, confirmed by the owner (25 Dec 2026 12:40: "Live database migrations 156/156 — confirmed by you"); check output not sent | Needed by release 2026-12-24-d (review D35-01, P0: Form 16 history private to its owner). Moves existing Form 16 history lines out of the shared history into each owner's private history. Safe to run twice |
| 157 | 157_my_money_year_lines.sql | Unknown | 2027-01-01 |  | Owner said Done 1 Jan 2027 16:36; not yet checked with scripts/verify-migrations.sql | Needed by release 2027-01-01-b (My money Year statements: "earlier this year" income). Creates one new table; no figures change. Safe to run twice |
| 158 | 158_card_due_after_bill.sql | Unknown |  |  | Owner said Done 1 Jan 2027 18:27; not yet checked with scripts/verify-migrations.sql | Needed by release 2027-01-01-c (card due "days after the bill"). Adds one column; no figures change. Safe to run twice |
| 159 | 159_chit_funds.sql | Unknown |  |  | Owner said run on live 1 Jan 2027 20:43; not yet checked with scripts/verify-migrations.sql | Needed by release 2027-01-01-f (Chits). Five new tables and the accounts 1140 / 4400 for every company; no figures change. Safe to run twice |
| 160 | 160_division_web_address.sql | Unknown |  |  | Owner said run on live 1 Jan 2027 20:43; not yet checked with scripts/verify-migrations.sql | Needed by release 2027-01-01-g (division web addresses). Adds one column and an index to acct_business_hosts; no figures change. Safe to run twice |
| 161 | 161_chit_holder_and_own_tickets.sql | Pending |  |  |  | Needed by release 2027-01-02-a (chit run for the chit holder, Textiles' ticket, bank by division). New columns on the chit tables, one new table (acct_chit_holder_payments) and the accounts 1145 / 2150 / 4410 for every company; no existing figures or posted entries change. Safe to run twice |
| 162 | 162_chit_cancel_refunds_member_details.sql | Pending |  |  |  | Needed by release 2027-01-02-d (cancel a chitti, money returned, member details, chitti statement, expenses for a chitti). Adds CANCELLED to chit groups with the reason, member detail columns (Aadhaar last 4 only, PAN encrypted), table acct_chit_refunds, and acct_expenses.chit_group_id; no existing figures change. Safe to run twice |
| 162 | 162_chit_cancel_refunds_member_details.sql | Unknown |  |  |  |  |

## Evidence (live checks)

- [2026-12-14-partial](live-checks/2026-12-14-partial.md)
- [2026-12-15-full](live-checks/2026-12-15-full.md)
- [2026-12-16-after-138](live-checks/2026-12-16-after-138.md)
- [2026-12-16-books-integrity](live-checks/2026-12-16-books-integrity.md)

## Notes kept as written

_Kept by the generator exactly as written, wherever it was in this file. Move pasted results into a dated live-checks file._

None.
