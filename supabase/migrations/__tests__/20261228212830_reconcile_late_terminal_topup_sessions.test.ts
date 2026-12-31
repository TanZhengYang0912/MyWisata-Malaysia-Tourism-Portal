import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const migration = readFileSync(
  resolve(process.cwd(), 'supabase/migrations/20261228212830_reconcile_late_terminal_topup_sessions.sql'),
  'utf8',
);

describe('late terminal top-up reconciliation boundary', () => {
  it('queues a hidden late Stripe session without reopening the active-operation slot', () => {
    expect(migration).toContain('ADD COLUMN IF NOT EXISTS reconciliation_required boolean NOT NULL DEFAULT false');
    expect(migration).toContain("state IN ('cancelled', 'expired', 'failed')");
    expect(migration).toContain('checkout_url = NULL');
    expect(migration).toContain('reconciliation_required = true');
    expect(migration).toContain("OR (reconciliation_required = true AND state IN ('cancelled', 'expired', 'failed'))");
    expect(migration).toContain('FOR UPDATE SKIP LOCKED');
  });

  it('accepts a verified paid session only when it matches the persisted late-session marker', () => {
    expect(migration).toContain("v_operation.state IN ('cancelled', 'expired', 'failed')");
    expect(migration).toContain('v_operation.reconciliation_required');
    expect(migration).toContain('v_operation.stripe_session_id = p_session_id');
    expect(migration).toContain("state = 'credited'");
    expect(migration).toContain('reconciliation_required = false');
  });

  it('keeps transient provider failures queued and clears the marker only after confirmed expiry', () => {
    expect(migration).toContain("p_state = 'terminal_confirmed' THEN state");
    expect(migration).toContain("WHEN p_state = 'terminal_confirmed' THEN false");
    expect(migration).toContain("p_state IS DISTINCT FROM 'terminal_confirmed'");
  });

  it('retains a service-only boundary for private reconciliation RPCs', () => {
    expect(migration).toMatch(/REVOKE ALL ON FUNCTION app_private\.record_wallet_topup_session[\s\S]*FROM PUBLIC, anon, authenticated;/);
    expect(migration).toMatch(/GRANT EXECUTE ON FUNCTION app_private\.record_wallet_topup_session[\s\S]*TO service_role;/);
  });
});
