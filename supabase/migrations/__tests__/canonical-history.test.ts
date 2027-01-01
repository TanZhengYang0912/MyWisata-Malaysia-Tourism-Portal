import { existsSync, readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const migrationsDirectory = resolve(process.cwd(), "supabase/migrations");
const baselinePath = resolve(process.cwd(), "supabase/canonical-migration-baseline.json");
// Keep post-snapshot migrations explicit; this is not a production apply list.
const approvedForwardMigrations = [
  "20261105200653_admin_dashboard_withdrawal_summary.sql",
  "20261106113000_admin_support_queue_pagination.sql",
  "20261114030000_restore_definer_support_unread_count.sql",
  "20261116193729_preserve_account_ui_language.sql",
  "20261116193730_drop_account_language_preference.sql",
  "20261117070806_event_staff_member_approval.sql",
  "20261117073833_event_staff_location_scope.sql",
  "20261117112128_restore_account_ui_language.sql",
  "20261117134300_customer_trip_batch_add.sql",
  "20261117160000_support_chat_ticket_idempotency.sql",
  "20261117173500_update_customer_trip_dates.sql",
  "20261118013000_fix_wallet_topup_rpc_parameter_names.sql",
  "20261121175846_catalogue_translation_readiness.sql",
  "20261204214500_kyc_challenge_video_liveness.sql",
  "20261204235000_restore_localized_email_delivery.sql",
  "20261205011200_content_translation_priority.sql",
  "20261205035200_vendor_outlet_content_translations.sql",
  "20261208133500_kyc_fix_super_admin_and_gate_ready.sql",
  "20261210162500_kyc_fix_super_admin_countersign_override.sql",
  "20261211235000_catalogue_published_voucher_review.sql",
  "20261212001000_vendor_business_types_array.sql",
  "20261212002000_auto_approve_default_outlet_on_vendor_approval.sql",
  "20261212003000_vendor_document_upload_idempotency.sql",
  "20261212004000_staff_password_code_step_up.sql",
  "20261212005000_staff_sign_in_audit.sql",
  "20261212006000_staff_password_key.sql",
  "20261212040000_promotion_campaign_reminders.sql",
  "20261212090000_concurrency_hardening.sql",
  "20261212091023_rbac_access_control_hardening.sql",
  "20261212092823_rbac_reconciliation_filter_permission.sql",
  "20261212100000_revoke_client_debit_withdrawal.sql",
  "20261212100100_harden_redemption_rpcs.sql",
  "20261212181641_harden_wallet_adjustment_and_financial_outcome_audit.sql",
  "20261212183937_harden_admin_queries_rls_initplan_and_advisors.sql",
  "20261212191528_harden_trip_planner_bounds.sql",
  "20261213001500_consolidate_admin_navigation_sections.sql",
  "20261213090000_complete_food_at_handover.sql",
  "20261214090000_payment_live_provenance_and_hold_safety.sql",
  "20261214150000_payment_withdrawal_audit_fixes.sql",
  "20261214160000_event_location_place.sql",
  "20261214200000_seed_federal_territory_region_images.sql",
  "20261214220000_profile_recommendation_security_hardening.sql",
  "20261215020000_payment_withdrawal_security_and_state_hardening.sql",
  "20261215100000_admin_platform_sales.sql",
  "20261215120000_order_pickup_codes.sql",
  "20261215190000_harden_is_admin_and_rls_boundaries.sql",
  "20261215191000_harden_audit_kyc_provenance_and_governance.sql",
  "20261215192000_atomic_audit_rpcs_idle_and_receipts.sql",
  "20261215221500_harden_toyyibpay_and_wallet_adjustment.sql",
  "20261216001500_harden_cart_checkout_and_toyyibpay_recovery.sql",
  "20261216022500_outlet_manager_invitation_delivery_state.sql",
  "20261217143500_home_event_cards.sql",
  "20261217042547_trip_checkout_cart_add_idempotency.sql",
  "20261217044219_customer_trip_hub_page.sql",
  "20261218035100_harden_public_rpc_permissions.sql",
  "20261218060300_public_recommendation_projection_invoker.sql",
  "20261219041500_split_guest_catalogue_read_policies.sql",
  "20261219042000_scope_public_policies_to_roles.sql",
  "20261219042500_close_guest_access_by_default.sql",
  "20261220151500_voucher_cross_channel_customer_limit.sql",
  "20261222234500_vendor_transaction_integrity.sql",
  "20261222235400_retire_demo_vouchers.sql",
  "20261222235500_platform_vouchers.sql",
  "20261223040000_rls_staff_check_once_orders.sql",
  "20261223040500_rls_staff_check_once_payments.sql",
  "20261223041000_rls_staff_check_once_chat.sql",
  "20261223041500_rls_staff_check_once_catalogue.sql",
  "20261223150000_lock_customer_commerce_writes.sql",
  "20261223150100_kyc_finalize_named_arguments.sql",
  "20261223150200_refund_stock_and_admission_integrity.sql",
  "20261223150300_vendor_read_performance.sql",
  "20261223150400_payout_event_read_for_reconciliation.sql",
  "20261223150500_fix_trip_function_runtime_errors.sql",
  "20261223150600_vendor_voucher_funded_by_its_vendor.sql",
  "20261224000000_kyc_two_sided_passport_evidence.sql",
  "20261224120500_vendor_read_indexes_and_unread_count.sql",
  "20261224144500_unread_count_ignores_team_messages.sql",
  "20261224150000_list_tickets_without_a_slot.sql",
  "20261224153000_server_only_vendor_and_chat_writes.sql",
  "20261224160000_price_rules_match_cart_pricing.sql",
  "20261224170000_review_and_refund_mail_content.sql",
  "20261224180000_revoke_direct_cart_items_dml.sql",
  "20261225011800_audit_logs_jsonb_indexes.sql",
  "20261225100000_trip_hours_use_one_off_days.sql",
  "20261225110000_checkout_multiple_vouchers.sql",
  "20261225120000_registration_photos_to_first_outlet.sql",
  "20261225120500_redemption_history_readable_references.sql",
  "20261225125000_slots_remember_stopped_sales.sql",
  "20261225130000_room_nights_use_room_count.sql",
  "20261225140000_price_rules_belong_to_an_outlet.sql",
  "20261225150000_hide_anonymous_authors_and_protect_voucher_counts.sql",
  "20261225160000_suspended_vendors_cannot_sell.sql",
  "20261225170000_event_promotions_can_be_paid.sql",
  "20261225180000_event_stall_refund_notices.sql",
  "20261225190000_kyc_applications_can_be_sent.sql",
  "20261225195000_allow_delegated_withdrawal_approver_helpers.sql",
  "20261225200000_kyc_video_reasons_can_be_saved.sql",
  "20261225210000_shop_owners_can_withdraw.sql",
  "20261225220000_invited_staff_can_receive_roles.sql",
  "20261225230000_refund_mail_order_link_and_reference.sql",
  "20261225233000_exclude_staff_from_customer_user_management.sql",
  "20261225235000_buy_x_get_y_counts_free_pieces.sql",
  "20261225235500_kyc_reviewer_sessions_can_end.sql",
  "20261225235600_withdrawal_receipt_and_report_totals.sql",
  "20261225235700_kyc_liveness_stays_bound_to_evidence.sql",
  "20261226000100_close_member_writes.sql",
  "20261226000200_close_member_access_by_default.sql",
  "20261226000300_enforce_self_dealing_and_ownership_rules.sql",
  "20261226000400_close_unused_member_functions.sql",
  "20261226000500_suspended_vendor_paid_order_fulfilment.sql",
  "20261226000600_seller_order_reads_and_cancel_race.sql",
  "20261226000700_event_stalls_owner_only.sql",
  "20261227000100_kyc_ocr_jobs_queue.sql",
  "20261228000100_review_reasons_and_queue_order.sql",
  "20261228000200_vendor_creation_gate_and_outlet_badges.sql",
  "20261228000300_manager_outlets_and_voucher_timeout.sql",
  "20261228000400_ai_generation_logs.sql",
  "20261228000500_listing_updates_wait_for_review.sql",
  "20261228000600_similar_listings_for_reviewers.sql",
  "20261228000700_management_reports.sql",
  "20261228000800_one_vendor_per_account.sql",
  "20261228000900_vendor_creation_one_lock.sql",
  "20261228100712_revoke_wallet_adjustment_rpc.sql",
  "20261228165904_wallet_proof_precheck_and_topup_terminal_guard.sql",
  "20261228190000_vendor_suspension_rules.sql",
  "20261228191000_manager_may_accept_more_outlets.sql",
  "20261228192000_payout_recovery_final_notice.sql",
  "20261228193000_commission_rules_and_cleanup.sql",
  "20261228212744_block_unknown_tng_payout_reconciliation.sql",
  "20261228212830_reconcile_late_terminal_topup_sessions.sql",
  "20261229050741_claim_connect_reversal_recovery_events.sql",
  "20261229123915_allow_reconciled_payout_failure_category.sql",
  "20261229213147_group_b_payment_uniqueness_and_settlement_totals.sql",
  "20261230122034_check_recovery_resolve_rowcount.sql",
  "20261230124700_harden_withdrawal_payout_guards.sql",
  "20261230125519_harden_reconcile_atomicity_and_resume_guards.sql",
  "20261230132550_allow_reconcile_payout_step_up.sql",
  "20261230132618_reconcile_claim_cooldown.sql",
  "20261230132700_drop_legacy_withdrawal_approval_idx.sql",
  "20261230152218_audit_wave2_sql_hardening.sql",
  "20261230153343_harden_refund_leases_and_non_event_claims.sql",
  "20261231000100_recommendation_business_type.sql",
  "20261231000200_atomic_business_type_rpcs.sql",
  "20270101181410_open_operational_job_keys.sql",
  "20270101190022_refund_attempt_and_takeover.sql",
];

function migrationFiles() {
  return readdirSync(migrationsDirectory).filter((filename) => filename.endsWith(".sql")).sort();
}

describe("canonical production migration history", () => {
  it("contains one SQL file per migration version", () => {
    const versions = migrationFiles().map((filename) => filename.split("_", 1)[0]);
    expect(new Set(versions).size).toBe(versions.length);
  });

  it("preserves the captured migration snapshot and explicit forward inventory", () => {
    expect(existsSync(baselinePath)).toBe(true);
    if (!existsSync(baselinePath)) return;

    const baseline = JSON.parse(readFileSync(baselinePath, "utf8")) as { fetchedAt: string; migrations: string[] };
    expect(baseline.fetchedAt).toBe("2026-11-22");
    expect(baseline.migrations).toHaveLength(576);
    expect(migrationFiles()).toEqual([...baseline.migrations, ...approvedForwardMigrations].sort());
  });

  it("never deploys the Demo Purchase RPC through production migrations", () => {
    const productionSql = migrationFiles()
      .map((filename) => readFileSync(resolve(migrationsDirectory, filename), "utf8"))
      .join("\n");

    expect(productionSql).not.toMatch(/CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+public\.create_demo_purchase/i);
  });
});
