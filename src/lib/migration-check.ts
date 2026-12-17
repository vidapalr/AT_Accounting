import "server-only";
import type { Pool, RowDataPacket } from "mysql2/promise";

/**
 * Database files (migrations) and one thing each of them creates. If that thing is missing from the
 * live database, the file has not been run there. Files that only change data or settings are not listed.
 */
/** `enumValue`: the column must allow this value (for files that change a list of allowed values). */
type Marker = { file: string; table: string; column?: string; index?: string; enumValue?: string };

export const MIGRATION_MARKERS: Marker[] = [
  { file: "005_returns_refunds_damages", table: "acct_sales_returns" },
  { file: "007_business_settings", table: "acct_business_settings" },
  { file: "008_whatsapp_reports", table: "acct_whatsapp_recipients" },
  { file: "010_customers", table: "acct_customers" },
  { file: "011_catalogue_media", table: "acct_product_media" },
  { file: "012_customer_messages", table: "acct_customer_messages" },
  { file: "013_stock_reports", table: "acct_stock_reporters" },
  { file: "014_online_shop", table: "acct_products", column: "show_in_shop" },
  { file: "015_instagram_posts", table: "acct_instagram_posts" },
  { file: "016_shop_prices", table: "acct_product_variants", column: "shop_price" },
  { file: "017_gst_ready", table: "acct_sales_headers", column: "gst_applied" },
  { file: "018_supplier_returns_free_stock", table: "acct_supplier_returns" },
  { file: "019_items_on_approval", table: "acct_approval_items" },
  { file: "020_cash_closing", table: "acct_cash_closings" },
  { file: "022_sale_submit_token", table: "acct_sales_headers", column: "submit_token" },
  { file: "023_stock_count_low_stock", table: "acct_product_variants", column: "low_stock_level" },
  { file: "025_auditor_adjustments", table: "acct_auditor_adjustments" },
  { file: "026_salaries_and_spending", table: "acct_employees" },
  { file: "027_party_link_setoff", table: "acct_party_setoffs" },
  { file: "028_purchase_orders", table: "acct_purchase_orders" },
  { file: "029_manager_investor_logins", table: "acct_user_access", column: "scope_division_id" },
  { file: "030_fixed_assets", table: "acct_fixed_assets" },
  { file: "031_staff_advances", table: "acct_staff_advances" },
  { file: "032_cash_denominations", table: "acct_cash_closings", column: "denominations_json" },
  { file: "033_online_orders", table: "acct_online_orders" },
  { file: "034_online_details_offers", table: "acct_offers" },
  { file: "035_shop_customers", table: "acct_shop_customers" },
  { file: "036_shop_password_resets", table: "acct_shop_password_resets" },
  { file: "037_owner_money", table: "acct_owner_money" },
  { file: "038_invoice_shares", table: "acct_invoice_shares" },
  { file: "039_cash_taken_destination", table: "acct_cash_closings", column: "taken_to" },
  { file: "040_funding_confirmation", table: "acct_funding_transactions", column: "verified_by" },
  { file: "041_shop_email_verification", table: "acct_shop_email_verifications" },
  { file: "042_sale_delivery_charge", table: "acct_sales_headers", column: "shipping_charge" },
  { file: "043_stock_finds", table: "acct_stock_finds" },
  { file: "044_exchange", table: "acct_sales_payments", column: "exchange_return_id" },
  { file: "046_chatbot", table: "acct_bot_answers" },
  { file: "047_investor_returns", table: "acct_funding_transactions", column: "return_treatment" },
  { file: "048_estimates_address", table: "acct_sales_headers", column: "customer_address" },
  { file: "049_social_posts", table: "acct_instagram_posts", column: "channel" },
  { file: "050_exchange_index", table: "acct_sales_payments", index: "idx_sales_payments_exchange_return" },
  { file: "051_posting_failures", table: "acct_posting_failures" },
  { file: "053_return_delivery_refund", table: "acct_sales_returns", column: "delivery_value" },
  { file: "060_selling_prices", table: "acct_selling_prices" },
  { file: "061_bank_statements", table: "acct_bank_statement_lines" },
  { file: "062_staff_record", table: "acct_employee_pay_history" },
  { file: "063_rewards", table: "acct_sale_rewards" },
  { file: "064_offer_branches", table: "acct_offers", column: "branch_id" },
  { file: "065_two_step_login", table: "acct_user_totp" },
  { file: "071_serials", table: "acct_serials" },
  { file: "072_cash_note_log", table: "acct_cash_note_log" },
  { file: "073_reel_tracks", table: "acct_reel_tracks" },
  { file: "074_wa_broadcasts", table: "acct_wa_broadcasts" },
  { file: "075_supplier_payment_batches", table: "acct_purchase_payments", column: "batch_no" },
  { file: "076_owner_accounts_cash_destinations", table: "acct_owner_accounts" },
  { file: "077_wa_status_log", table: "acct_wa_status_log" },
  { file: "078_follow_ups", table: "acct_customer_notes", column: "follow_up_on" },
  { file: "079_service_tickets", table: "acct_service_tickets" },
  { file: "080_budgets", table: "acct_budgets" },
  { file: "081_approval_requests", table: "acct_approval_requests" },
  { file: "088_payroll", table: "acct_payslips" },
  { file: "089_tax_and_year_end", table: "acct_tax_challans" },
  { file: "089_tax_and_year_end", table: "acct_suppliers", column: "pan" },
  { file: "090_gst", table: "acct_gst_payments" },
  { file: "090_gst", table: "acct_products", column: "gst_rate_high" },
  { file: "091_staff_attendance_statutory", table: "acct_attendance" },
  { file: "091_staff_attendance_statutory", table: "acct_statutory_logins" },
  { file: "092_hourly_workers", table: "acct_employees", column: "hourly_rate" },
  { file: "092_hourly_workers", table: "acct_employees", column: "employment_type", enumValue: "HOURLY" },
  { file: "093_staff_folder_and_papers", table: "acct_employee_documents" },
  { file: "094_attendance_unmatched", table: "acct_attendance_unmatched" },
  { file: "095_staff_id_and_contact", table: "acct_employees", column: "employee_code" },
  { file: "096_letter_sends", table: "acct_letter_sends" },
  { file: "098_personal_money", table: "acct_personal_entries" },
  { file: "099_personal_bank_details", table: "acct_owner_accounts", column: "account_no_cipher" },
  { file: "100_bank_reconcile", table: "acct_bank_reconcile_checks" },
  { file: "101_ai_drafts", table: "acct_ai_drafts" },
  { file: "102_division_trade", table: "acct_divisions", column: "trade_type" },
  { file: "103_ai_draft_outcome", table: "acct_ai_drafts", column: "result_link" },
  { file: "104_transfer_shortages", table: "acct_stock_transfer_shortages" },
  { file: "105_purchase_order_receipts", table: "acct_purchase_headers", column: "purchase_order_id" },
  { file: "106_payslip_overrides_and_accepted_copies", table: "acct_payslips", column: "days_set_by_hand" },
  { file: "108_staff_logins_and_access", table: "acct_user_permissions" },
  { file: "109_sold_by", table: "acct_sales_headers", column: "sold_by_kind" },
  { file: "110_staff_postings_and_shifts", table: "acct_staff_postings" },
  { file: "111_staff_requests", table: "acct_staff_requests" },
  { file: "112_supplier_short_code", table: "acct_suppliers", column: "short_code" },
  { file: "113_helper_and_targets", table: "acct_staff_targets" },
  { file: "114_user_work_scope", table: "acct_user_scopes" },
  { file: "116_cash_handover", table: "acct_change_settlements" },
  { file: "117_staff_photo", table: "acct_employees", column: "photo_key" },
  // 118 is not needed (see the file).
  { file: "119_esignatures", table: "acct_document_signatures" },
  { file: "121_bank_reports", table: "acct_bank_reports" },
  { file: "122_opening_stock", table: "acct_opening_stock" },
  { file: "124_batches_expiry_mrp", table: "acct_stock_batches" },
  { file: "127_bank_report_chapters", table: "acct_bank_reports", column: "chapters_json" },
  { file: "128_bank_packs", table: "acct_bank_packs" },
  { file: "129_owner_money_place", table: "acct_owner_money", column: "division_id" },
  { file: "130_person_links_paid_to", table: "acct_suppliers", column: "funding_party_id" },
  { file: "131_cash_deposits", table: "acct_cash_deposits" },
  { file: "132_loan_papers", table: "acct_loan_paper_items" },
  { file: "133_quality_issues", table: "acct_quality_issues" },
  { file: "134_quality_documents", table: "acct_quality_doc_versions" },
  { file: "135_operation_keys", table: "acct_operation_keys" },
  { file: "136_approval_post_attempt", table: "acct_approval_requests", column: "post_attempt" },
  // Tracker 1.61 part C (16 Dec 2026): where each income tax payment was paid from.
  // Review D16-07: all three columns of 137 are checked, not only the first.
  { file: "137_tax_challan_paid_from", table: "acct_tax_challans", column: "paid_from" },
  { file: "137_tax_challan_paid_from", table: "acct_tax_challans", column: "bank_account_id" },
  { file: "137_tax_challan_paid_from", table: "acct_tax_challans", column: "cash_account_id" },
  // Tracker 1.61 review D16-01: the Owner money entry a tax payment was already booked as.
  { file: "138_tax_challan_owner_money_link", table: "acct_tax_challans", column: "owner_money_id" },
  { file: "138_tax_challan_owner_money_link", table: "acct_tax_challans", index: "uq_tax_challan_owner_money" },
  // Tracker 1.61 review D16c (16 Dec 2026): Pay a person transfer records and the receipt "upload in progress" state.
  { file: "139_payment_transfers_and_receipt_uploads", table: "acct_payment_transfers", index: "uq_payment_transfer_key" },
  { file: "139_payment_transfers_and_receipt_uploads", table: "acct_payment_transfer_parts", index: "uq_payment_transfer_part" },
  { file: "139_payment_transfers_and_receipt_uploads", table: "acct_tax_documents", column: "status", enumValue: "UPLOADING" },
  // Tracker 1.61 review D16d: part states MAKING / NEEDS_CHECK and the receipt file fingerprint.
  { file: "140_transfer_part_states_and_receipt_fingerprint", table: "acct_payment_transfer_parts", column: "status", enumValue: "NEEDS_CHECK" },
  { file: "140_transfer_part_states_and_receipt_fingerprint", table: "acct_payment_transfer_parts", column: "making_since" },
  { file: "140_transfer_part_states_and_receipt_fingerprint", table: "acct_tax_documents", column: "file_sha256" },
  // Tracker 1.70 review D16e (16 Dec 2026): the id of each try at a part, and "Checked" with its reason.
  { file: "141_transfer_attempt_and_checked_parts", table: "acct_payment_transfer_parts", column: "status", enumValue: "CHECKED" },
  { file: "141_transfer_attempt_and_checked_parts", table: "acct_payment_transfer_parts", column: "making_attempt" },
  { file: "141_transfer_attempt_and_checked_parts", table: "acct_payment_transfer_parts", column: "check_note" },
  // Tracker 1.70 review D17 (17 Dec 2026): the two outcomes of checking a part.
  { file: "142_transfer_check_outcomes", table: "acct_payment_transfer_parts", column: "status", enumValue: "CHECKED_NOT_PAID" },
  // 120 and 123 only change data (cost accounts no longer demand a branch); checked when a group or division cost is saved.
  { file: "086_business_payment_account", table: "acct_sales_payments", column: "payment_account", enumValue: "BUSINESS" },
  { file: "085_account_map", table: "acct_account_map" },
  { file: "084_letter_templates", table: "acct_letter_templates" },
  { file: "083_business_hosts_and_brand", table: "acct_business_hosts" },
  { file: "082_customer_credit", table: "acct_customer_credits" },
  { file: "070_lots", table: "acct_purchase_lines", column: "lot_no" },
  { file: "069_deals", table: "acct_deals" },
  { file: "068_leads", table: "acct_leads" },
  { file: "067_customer_notes", table: "acct_customer_notes" },
  { file: "066_bill_terms", table: "acct_sales_headers", column: "terms_text" },
  { file: "059_quantity_prices", table: "acct_product_variants", column: "qty_price_10" },
  { file: "058_document_register", table: "acct_document_log" },
  { file: "057_expense_payee", table: "acct_expenses", column: "payee_name" },
  { file: "056_vouchers", table: "acct_vouchers" },
  { file: "054_login_attempts", table: "acct_login_attempts" },
  { file: "052_stock_movement_key", table: "acct_stock_movements", index: "uq_stock_source_line_v2" },
];

/** The files from the list above that are not in the live database yet. */
export async function missingMigrations(pool: Pool): Promise<string[]> {
  const [cols] = await pool.query<RowDataPacket[]>(
    `SELECT table_name AS t, column_name AS c, column_type AS ty FROM information_schema.columns WHERE table_schema = DATABASE()`
  );
  const [idx] = await pool.query<RowDataPacket[]>(
    `SELECT DISTINCT table_name AS t, index_name AS i FROM information_schema.statistics WHERE table_schema = DATABASE()`
  );
  const tables = new Set(cols.map((r) => String(r.t)));
  const columns = new Set(cols.map((r) => `${r.t}.${r.c}`));
  const indexes = new Set(idx.map((r) => `${r.t}.${r.i}`));
  const types = new Map(cols.map((r) => [`${r.t}.${r.c}`, String(r.ty)]));
  return MIGRATION_MARKERS.filter((m) =>
    m.enumValue ? !(types.get(`${m.table}.${m.column}`) ?? "").includes(`'${m.enumValue}'`)
    : m.column ? !columns.has(`${m.table}.${m.column}`)
    : m.index ? !indexes.has(`${m.table}.${m.index}`)
    : !tables.has(m.table)
  // A file with several markers is named once (review D16-07, 16 Dec 2026).
  ).map((m) => m.file).filter((f, i, all) => all.indexOf(f) === i);
}
