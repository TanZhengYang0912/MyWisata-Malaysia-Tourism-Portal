import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const sql = readFileSync(
  resolve(process.cwd(), 'supabase/migrations/20261214090000_payment_live_provenance_and_hold_safety.sql'),
  'utf8',
);

describe('payment live provenance and hold safety migration', () => {
  it('extends mark_checkout_payment_environment to ToyyibPay while staying service_role-only', () => {
    expect(sql).toContain("AND p.provider IN ('stripe', 'toyyibpay')");
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.mark_checkout_payment_environment\(UUID, TEXT, BOOLEAN\) FROM PUBLIC, anon, authenticated/i);
    expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION public\.mark_checkout_payment_environment\(UUID, TEXT, BOOLEAN\) TO service_role/i);
  });

  it('adds the 12-argument account_prepare_checkout overload with p_claim_id', () => {
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.account_prepare_checkout(');
    expect(sql).toContain('p_claim_id UUID');
    expect(sql).toContain('p_claim_id,');
    expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION public\.account_prepare_checkout\(UUID, UUID\[\], TEXT, TEXT, TEXT, NUMERIC, NUMERIC, NUMERIC, TEXT, UUID, JSONB, JSONB\) TO authenticated, service_role/i);
  });

  it('adds 30-second creating recovery to begin_toyyibpay_checkout and expiry guards to wallet split', () => {
    expect(sql).toContain("v_payment.provider_create_attempted_at > NOW() - INTERVAL '30 seconds'");
    expect(sql).toContain("v_session.status IN ('paid', 'failed', 'cancelled', 'expired') OR v_session.expires_at <= NOW()");
    expect(sql).toContain("'wallet_split', 'free_reservation'");
    expect(sql).toContain("RAISE EXCEPTION 'paid_method_requires_positive_total'");
    expect(sql).toContain("SET is_live = TRUE, updated_at = NOW()");
  });
});
