import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const migrationPath = resolve(
  process.cwd(),
  "supabase/migrations/20261212090000_concurrency_hardening.sql",
);
const sql = readFileSync(migrationPath, "utf8");

describe("20261212090000_concurrency_hardening.sql contracts", () => {
  it("adds guest IP hash tracking and service-role-only active checkout counter excluding caller", () => {
    expect(sql).toContain("ADD COLUMN IF NOT EXISTS ip_hash TEXT");
    expect(sql).toContain("idx_guest_checkout_subjects_ip_hash");
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.count_active_guest_checkouts_by_ip");
    expect(sql).toContain("p_exclude_guest_subject_id UUID DEFAULT NULL");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.count_active_guest_checkouts_by_ip(TEXT, UUID) FROM PUBLIC, anon, authenticated;");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.count_active_guest_checkouts_by_ip(TEXT, UUID) TO service_role;");
  });

  it("persists Stripe provider_expires_at and provider_session_expired_at with dedicated partial cleanup index", () => {
    expect(sql).toContain("ADD COLUMN IF NOT EXISTS provider_expires_at BIGINT");
    expect(sql).toContain("ADD COLUMN IF NOT EXISTS provider_session_expired_at TIMESTAMPTZ");
    expect(sql).toContain("idx_payments_stripe_expired_cleanup");
    expect(sql).toContain("provider_session_expired_at IS NULL");
    expect(sql).toContain("'provider_expires_at', v_provider_expires_at");
    expect(sql).toContain("^cs_(?:(?:test|live)_)?[A-Za-z0-9_-]{4,128}$");
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.begin_stripe_checkout");
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.complete_stripe_checkout");
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.settle_stripe_expired_session");
    expect(sql).toContain("provider_create_attempted_at > NOW() - INTERVAL '30 seconds'");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.begin_stripe_checkout(UUID) FROM PUBLIC, anon, authenticated;");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.complete_stripe_checkout(UUID, TEXT) FROM PUBLIC, anon, authenticated;");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.settle_stripe_expired_session(UUID, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.begin_stripe_checkout(UUID) TO service_role;");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.complete_stripe_checkout(UUID, TEXT) TO service_role;");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.settle_stripe_expired_session(UUID, TEXT, TEXT, TEXT) TO service_role;");
  });

  it("moves lazy reclaim into an independent service_role RPC with owner-first non-blocking lock", () => {
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.reclaim_expired_holds_for_checkout");
    expect(sql).toContain("p_variant_ids UUID[] DEFAULT ARRAY[]::UUID[]");
    expect(sql).toContain("p_slot_ids UUID[] DEFAULT ARRAY[]::UUID[]");
    expect(sql).toContain("'checkout-owner:' || COALESCE(v_session.user_id, v_session.guest_subject_id)::TEXT");
    expect(sql).toContain("FOR UPDATE SKIP LOCKED");
    expect(sql).toContain("WHEN deadlock_detected OR lock_not_available THEN");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.reclaim_expired_holds_for_checkout(UUID[], UUID[]) FROM PUBLIC, anon, authenticated;");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.reclaim_expired_holds_for_checkout(UUID[], UUID[]) TO service_role;");
  });

  it("batches expire_checkout_sessions with owner-first advisory lock and per-session fault isolation", () => {
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.expire_checkout_sessions()");
    expect(sql).toContain("ORDER BY expires_at ASC, id ASC");
    expect(sql).toContain("FOR UPDATE SKIP LOCKED");
    expect(sql).toContain("LIMIT 50");
    expect(sql).toContain("WHEN OTHERS THEN");
  });

  it("enforces canonical upfront lock ordering in checkout_transaction_core and guards same-slot reschedule", () => {
    expect(sql).toContain("ORDER BY i.variant_id ASC, i.outlet_id ASC NULLS FIRST, i.id ASC");
    expect(sql).toContain("ORDER BY id ASC");
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.reschedule_booking_core");
    expect(sql).toContain("IF p_new_slot_id = v_booking.slot_id THEN");
    expect(sql).toContain("RAISE EXCEPTION 'same_slot_reschedule'");
    expect(sql).toContain("WHERE id IN (v_booking.slot_id, p_new_slot_id)");
  });

  it("re-enables auto-refund for checkout_hold_expired on Stripe and simulators while keeping eligibility loss manual", () => {
    expect(sql).toContain("record_event_payment_exception");
    expect(sql).toContain("WHEN p_reason = ''checkout_eligibility_lost'' THEN false");
    expect(sql).toContain("WHEN p_reason = ''checkout_hold_expired'' THEN (p_provider IN (''stripe''");
  });

  it("caps voucher claims at 3x max_uses while keeping authenticated-only grant", () => {
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.claim_voucher(p_voucher_id UUID)");
    expect(sql).toContain("v_active_claims + v_voucher.uses_count >= v_voucher.max_uses * 3");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.claim_voucher(UUID) FROM PUBLIC;");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.claim_voucher(UUID) TO authenticated;");
  });
});
