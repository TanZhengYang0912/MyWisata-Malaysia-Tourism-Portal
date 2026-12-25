import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const migrationPath = resolve(
  process.cwd(),
  "supabase/migrations/20261219042500_close_guest_access_by_default.sql",
);
const contractPath = resolve(process.cwd(), "supabase/tests/anon_access_contract.sql");

const privateTables = [
  "affiliate_attributions", "affiliate_clicks", "affiliate_fraud_flags", "affiliate_links", "audit_logs",
  "bookings", "cart_items", "carts", "chat_conduct_reports", "chat_message_deliveries", "chat_message_reads",
  "chat_message_translations", "chat_messages", "chat_report_bans", "chat_reports", "chat_thread_mutes",
  "chat_threads", "chatbot_message_kb_refs", "check_in_events", "checkout_reservations", "checkout_sessions",
  "checkout_wallet_reservations", "content_reviews", "customer_saved_destinations", "customer_saved_outlets",
  "customer_voucher_claims", "customer_wishlists", "digital_entitlements", "email_outbox", "email_verifications",
  "external_booking_sources", "external_reservations", "geocode_cache", "hotel_profile_submissions",
  "idempotency_keys", "moderation_custom_words", "moderation_flags", "monthly_payout_reports", "notifications",
  "order_items", "order_settlements", "orders", "outlet_manager_invitations", "outlet_managers", "payment_events",
  "payments", "payout_destinations", "payout_transactions", "phone_verifications", "preference_survey_responses",
  "product_source_evidence", "promotion_campaign_pickup_slots", "promotion_campaign_vendor_products",
  "promotion_campaign_vendors", "recommendation_commissions", "recommendation_conversions",
  "recommendation_images", "recommendation_snapshots", "refunds", "settlement_clawback_shortfalls",
  "share_events", "sync_outbox", "ticket_mutes", "ticket_passes", "user_interactions", "user_roles",
  "vendor_documents", "vendor_event_promotions", "vendor_onboarding_profiles", "vendor_recommendation_claims",
  "vendor_recommendation_invites", "vendor_suggestions", "voucher_events", "voucher_holds",
  "voucher_redemptions", "wallet_adjustments", "wallet_ledger", "wallet_moderation_attempts",
  "wallet_transactions", "wallets", "withdrawal_approvals", "withdrawal_requests", "withdrawal_risk_assessments",
];

const memberOnlyFunctions = [
  "admin_recommendation_facets", "get_converted_vendor_earliest_suggestions", "purge_expired_closed_accounts",
  "recalculate_wallet_balance", "record_profile_bio_violation", "save_moderated_profile_bio",
];

function migrationSql() {
  expect(existsSync(migrationPath), "closed-by-default migration must exist").toBe(true);
  return readFileSync(migrationPath, "utf8");
}

function anonReadable() {
  const block = readFileSync(contractPath, "utf8").match(/-- anon-readable:start([\s\S]*?)-- anon-readable:end/);
  expect(block, "contract must keep the anon-readable list").not.toBeNull();
  return [...block![1].matchAll(/'([a-z_]+)'/g)].map((match) => match[1]);
}

describe("closed-by-default guest access migration", () => {
  it("stops new tables, sequences and functions from opening to guests", () => {
    const sql = migrationSql();

    for (const kind of ["TABLES", "SEQUENCES", "FUNCTIONS"]) {
      expect(sql).toMatch(
        new RegExp(`ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON ${kind} FROM anon;`),
      );
    }
    expect(sql).toMatch(/ALTER DEFAULT PRIVILEGES FOR ROLE postgres REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;/);
    expect(sql).toMatch(/REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon;/);
  });

  it("revokes guest access from every private table", () => {
    const sql = migrationSql();

    expect(privateTables).toHaveLength(83);
    for (const table of privateTables) expect(sql).toContain(`REVOKE ALL ON TABLE public.${table} FROM anon;`);
  });

  it("never revokes a table guests are allowed to read", () => {
    const sql = migrationSql();
    const readable = anonReadable();

    expect(readable).toHaveLength(26);
    for (const name of readable) expect(sql).not.toMatch(new RegExp(`REVOKE[^;]*public\\.${name}\\b`, "i"));
  });

  it("takes member-only functions away from guests", () => {
    const sql = migrationSql();

    for (const name of memberOnlyFunctions) {
      expect(sql).toMatch(new RegExp(`REVOKE EXECUTE ON FUNCTION public\\.${name}\\([^)]*\\) FROM PUBLIC, anon;`));
    }
  });

  it("grants guests nothing and calls no staff check", () => {
    const sql = migrationSql().replace(/--.*$/gm, "");

    expect(sql).not.toMatch(/\bGRANT\b[^;]*\bTO\b[^;]*\banon\b/i);
    expect(sql).not.toContain("has_staff_permission");
  });
});
