import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const migration = readFileSync(
  resolve(process.cwd(), 'supabase/migrations/20261228212744_block_unknown_tng_payout_reconciliation.sql'),
  'utf8',
);

describe('unknown TNG payout reconciliation boundary', () => {
  it('keeps ambiguous provider attempts reserved until a verified terminal event exists', () => {
    expect(migration).toContain("v_provider = 'tng_direct_credit'");
    expect(migration).toContain("v_request.payout_failure_code = 'TNG_PAYOUT_RESULT_UNKNOWN'");
    expect(migration).toContain('v_request.payout_execution_claim_token IS NOT NULL');
    expect(migration).toContain("p_outcome = 'unlock'");
    expect(migration).toContain("p_outcome = 'paid' AND (NOT v_has_verified_paid OR v_request.payout_provider_event_id IS NULL)");
    expect(migration).toContain("p_outcome = 'failed' AND NOT v_has_verified_failed");
    expect(migration).toContain("RAISE EXCEPTION 'provider_finality_required'");
  });

  it('retains the service-only RPC execute boundary', () => {
    expect(migration).toMatch(/REVOKE ALL ON FUNCTION public\.reconcile_stuck_withdrawal_payout\([^;]+FROM PUBLIC, anon, authenticated;/);
    expect(migration).toMatch(/GRANT EXECUTE ON FUNCTION public\.reconcile_stuck_withdrawal_payout\([^;]+TO service_role;/);
  });
});
