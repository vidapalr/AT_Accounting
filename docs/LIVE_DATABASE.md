# Live database record

Author: Ravi Shanker Vidapalapati. Created 14 Dec 2026 (tracker 1.59 part 5); 15 Dec 2026 (tracker 1.60): evidence
files and notes are kept. What has been run on the LIVE database, file by file. Kept by hand;
`node scripts/migration-register.mjs` only adds rows for new files and never removes a row, a note or an evidence
link (it stops without writing if it would). A file stays here after a code rollback (its table stays in the
database). The app's own list is [MIGRATIONS.md](MIGRATIONS.md).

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
| 041 | 041_shop_email_verification.sql | Unknown |  |  |  |  |
| 042 | 042_sale_delivery_charge.sql | Unknown |  |  |  |  |
| 043 | 043_stock_finds.sql | Unknown |  |  |  |  |
| 044 | 044_exchange.sql | Unknown |  |  |  |  |
| 045 | 045_morning_digest.sql | Unknown |  |  |  |  |
| 046 | 046_chatbot.sql | Unknown |  |  |  |  |
| 047 | 047_investor_returns.sql | Unknown |  |  |  |  |
| 048 | 048_estimates_address.sql | Unknown |  |  |  |  |
| 049 | 049_social_posts.sql | Unknown |  |  |  |  |
| 050 | 050_exchange_index.sql | Unknown |  |  |  |  |
| 051 | 051_posting_failures.sql | Unknown |  |  |  |  |
| 052 | 052_stock_movement_key.sql | Unknown |  |  |  |  |
| 053 | 053_return_delivery_refund.sql | Unknown |  |  |  |  |
| 054 | 054_login_attempts.sql | Unknown |  |  |  |  |
| 055 | 055_loans_payable_account.sql | Unknown |  |  |  |  |
| 056 | 056_vouchers.sql | Unknown |  |  |  |  |
| 057 | 057_expense_payee.sql | Unknown |  |  |  |  |
| 058 | 058_document_register.sql | Unknown |  |  |  |  |
| 059 | 059_quantity_prices.sql | Unknown |  |  |  |  |
| 060 | 060_selling_prices.sql | Unknown |  |  |  |  |
| 061 | 061_bank_statements.sql | Unknown |  |  |  |  |
| 062 | 062_staff_record.sql | Unknown |  |  |  |  |
| 063 | 063_rewards.sql | Unknown |  |  |  |  |
| 064 | 064_offer_branches.sql | Unknown |  |  |  |  |
| 065 | 065_two_step_login.sql | Unknown |  |  |  |  |
| 066 | 066_bill_terms.sql | Unknown |  |  | Present (data change: check by hand) (live check 14 Dec 2026) | Data change still to check by hand; see [live-checks/2026-12-14-partial.md](live-checks/2026-12-14-partial.md) |
| 067 | 067_customer_notes.sql | Verified |  |  | Present (live check 14 Dec 2026) | [live-checks/2026-12-14-partial.md](live-checks/2026-12-14-partial.md) |
| 068 | 068_leads.sql | Verified |  |  | Present (live check 14 Dec 2026) | [live-checks/2026-12-14-partial.md](live-checks/2026-12-14-partial.md) |
| 069 | 069_deals.sql | Verified |  |  | Present (live check 14 Dec 2026) | [live-checks/2026-12-14-partial.md](live-checks/2026-12-14-partial.md) |
| 070 | 070_lots.sql | Verified |  |  | Present (live check 14 Dec 2026) | [live-checks/2026-12-14-partial.md](live-checks/2026-12-14-partial.md) |
| 071 | 071_serials.sql | Verified |  |  | Present (live check 14 Dec 2026) | [live-checks/2026-12-14-partial.md](live-checks/2026-12-14-partial.md) |
| 072 | 072_cash_note_log.sql | Verified |  |  | Present (live check 14 Dec 2026) | [live-checks/2026-12-14-partial.md](live-checks/2026-12-14-partial.md) |
| 073 | 073_reel_tracks.sql | Verified |  |  | Present (live check 14 Dec 2026) | [live-checks/2026-12-14-partial.md](live-checks/2026-12-14-partial.md) |
| 074 | 074_wa_broadcasts.sql | Unknown |  |  | Present (data change: check by hand) (live check 14 Dec 2026) | Data change still to check by hand; see [live-checks/2026-12-14-partial.md](live-checks/2026-12-14-partial.md) |
| 075 | 075_supplier_payment_batches.sql | Verified |  |  | Present (live check 14 Dec 2026) | [live-checks/2026-12-14-partial.md](live-checks/2026-12-14-partial.md) |
| 076 | 076_owner_accounts_cash_destinations.sql | Verified |  |  | Present (live check 14 Dec 2026) | [live-checks/2026-12-14-partial.md](live-checks/2026-12-14-partial.md) |
| 077 | 077_wa_status_log.sql | Verified |  |  | Present (live check 14 Dec 2026) | [live-checks/2026-12-14-partial.md](live-checks/2026-12-14-partial.md) |
| 078 | 078_follow_ups.sql | Verified |  |  | Present (live check 14 Dec 2026) | [live-checks/2026-12-14-partial.md](live-checks/2026-12-14-partial.md) |
| 079 | 079_service_tickets.sql | Verified |  |  | Present (live check 14 Dec 2026) | [live-checks/2026-12-14-partial.md](live-checks/2026-12-14-partial.md) |
| 080 | 080_budgets.sql | Verified |  |  | Present (live check 14 Dec 2026) | [live-checks/2026-12-14-partial.md](live-checks/2026-12-14-partial.md) |
| 081 | 081_approval_requests.sql | Verified |  |  | Present (live check 14 Dec 2026) | [live-checks/2026-12-14-partial.md](live-checks/2026-12-14-partial.md) |
| 082 | 082_customer_credit.sql | Verified |  |  | Present (live check 14 Dec 2026) | [live-checks/2026-12-14-partial.md](live-checks/2026-12-14-partial.md) |
| 083 | 083_business_hosts_and_brand.sql | Unknown |  |  | Present (data change: check by hand) (live check 14 Dec 2026) | Data change still to check by hand; see [live-checks/2026-12-14-partial.md](live-checks/2026-12-14-partial.md) |
| 084 | 084_letter_templates.sql | Verified |  |  | Present (live check 14 Dec 2026) | [live-checks/2026-12-14-partial.md](live-checks/2026-12-14-partial.md) |
| 085 | 085_account_map.sql | Verified |  |  | Present (live check 14 Dec 2026) | [live-checks/2026-12-14-partial.md](live-checks/2026-12-14-partial.md) |
| 086 | 086_business_payment_account.sql | Unknown |  |  | Present (data change: check by hand) (live check 14 Dec 2026) | Data change still to check by hand; see [live-checks/2026-12-14-partial.md](live-checks/2026-12-14-partial.md) |
| 087 | 087_document_number_codes.sql | Unknown |  |  | data change: check by hand (live check 14 Dec 2026) | Data change still to check by hand; see [live-checks/2026-12-14-partial.md](live-checks/2026-12-14-partial.md) |
| 088 | 088_payroll.sql | Unknown |  |  | Present (data change: check by hand) (live check 14 Dec 2026) | Data change still to check by hand; see [live-checks/2026-12-14-partial.md](live-checks/2026-12-14-partial.md) |
| 089 | 089_tax_and_year_end.sql | Verified |  |  | Present (live check 14 Dec 2026) | [live-checks/2026-12-14-partial.md](live-checks/2026-12-14-partial.md) |
| 090 | 090_gst.sql | Unknown |  |  | Present (data change: check by hand) (live check 14 Dec 2026) | Data change still to check by hand; see [live-checks/2026-12-14-partial.md](live-checks/2026-12-14-partial.md) |
| 091 | 091_staff_attendance_statutory.sql | Unknown |  |  |  |  |
| 092 | 092_hourly_workers.sql | Unknown |  |  |  |  |
| 093 | 093_staff_folder_and_papers.sql | Unknown |  |  |  |  |
| 094 | 094_attendance_unmatched.sql | Unknown |  |  |  |  |
| 095 | 095_staff_id_and_contact.sql | Unknown |  |  |  |  |
| 096 | 096_letter_sends.sql | Unknown |  |  |  |  |
| 097 | 097_returns_clear_unpaid_bills.sql | Unknown |  |  |  |  |
| 098 | 098_personal_money.sql | Unknown |  |  |  |  |
| 099 | 099_personal_bank_details.sql | Unknown |  |  |  |  |
| 100 | 100_bank_reconcile.sql | Unknown |  |  |  |  |
| 101 | 101_ai_drafts.sql | Unknown |  |  |  |  |
| 102 | 102_division_trade.sql | Unknown |  |  |  |  |
| 103 | 103_ai_draft_outcome.sql | Unknown |  |  |  |  |
| 104 | 104_transfer_shortages.sql | Unknown |  |  |  |  |
| 105 | 105_purchase_order_receipts.sql | Unknown |  |  |  |  |
| 106 | 106_payslip_overrides_and_accepted_copies.sql | Unknown |  |  |  |  |
| 107 | 107_product_name_abhicore.sql | Unknown |  |  |  |  |
| 108 | 108_staff_logins_and_access.sql | Unknown |  |  |  |  |
| 109 | 109_sold_by.sql | Unknown |  |  |  |  |
| 110 | 110_staff_postings_and_shifts.sql | Unknown |  |  |  |  |
| 111 | 111_staff_requests.sql | Unknown |  |  |  |  |
| 112 | 112_supplier_short_code.sql | Unknown |  |  |  |  |
| 113 | 113_helper_and_targets.sql | Unknown |  |  |  |  |
| 114 | 114_user_work_scope.sql | Unknown |  |  |  |  |
| 115 | 115_branch_shop_places.sql | Unknown |  |  |  |  |
| 116 | 116_cash_handover.sql | Unknown |  |  |  |  |
| 117 | 117_staff_photo.sql | Unknown |  |  |  |  |
| 118 | 118_advance_taken_off_salary.sql | Superseded |  |  |  |  |
| 119 | 119_esignatures.sql | Unknown |  |  |  |  |
| 120 | 120_group_office_salaries.sql | Unknown |  |  |  |  |
| 121 | 121_bank_reports.sql | Unknown |  |  |  |  |
| 122 | 122_opening_stock.sql | Unknown |  |  |  |  |
| 123 | 123_group_and_division_costs.sql | Unknown |  |  |  |  |
| 124 | 124_batches_expiry_mrp.sql | Unknown |  |  |  |  |
| 125 | 125_stock_count_batches.sql | Unknown |  |  |  |  |
| 126 | 126_reporting_structure.sql | Unknown |  |  |  |  |
| 127 | 127_bank_report_chapters.sql | Unknown |  |  |  |  |
| 128 | 128_bank_packs.sql | Unknown |  |  |  |  |
| 129 | 129_owner_money_place.sql | Unknown |  |  |  |  |
| 130 | 130_person_links_paid_to.sql | Unknown |  |  |  |  |
| 131 | 131_cash_deposits.sql | Unknown |  |  |  |  |
| 132 | 132_loan_papers.sql | Unknown |  |  |  |  |
| 133 | 133_quality_issues.sql | Unknown |  |  |  |  |
| 134 | 134_quality_documents.sql | Unknown |  |  |  |  |
| 135 | 135_operation_keys.sql | Unknown |  |  |  |  |
| 136 | 136_approval_post_attempt.sql | Unknown |  |  |  |  |

## Evidence (live checks)

- [2026-12-14-partial](live-checks/2026-12-14-partial.md)

## Notes kept as written

_Kept by the generator exactly as written below the table. Move pasted results into a dated live-checks file._

None.
