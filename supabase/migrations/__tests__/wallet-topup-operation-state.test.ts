import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const migration = readFileSync('supabase/migrations/20261104155949_wallet_topup_operations.sql', 'utf8');

const auditFixMigration = readFileSync('supabase/migrations/20261214150000_payment_withdrawal_audit_fixes.sql', 'utf8');

describe('wallet top-up operation state transitions', () => {
  it('does not let a late session-create response reopen a terminal or paid operation', () => {
    const recorder = migration.match(/FUNCTION app_private\.record_wallet_topup_session[\s\S]*?\$\$;/)?.[0] ?? '';
    expect(recorder).toContain("IF v_operation.state = 'credited' THEN");
    expect(recorder).toContain("checkout_url=NULL");
    expect(recorder).toContain("state='checking'");
    expect(recorder).toContain("ELSIF v_operation.state IN ('creating','checking','open','paid_pending_credit') THEN");
  });

  it('prevents checking transitions from overwriting terminal states and allows credited in finish reconciliation', () => {
    const updater = auditFixMigration.match(/FUNCTION app_private\.update_wallet_topup_provider_state[\s\S]*?\$\$;/)?.[0] ?? '';
    expect(updater).toContain("ELSIF v_operation.state NOT IN ('expired','cancelled','failed') THEN");
    expect(updater).not.toContain("OR p_state='checking'");

    const finisher = auditFixMigration.match(/FUNCTION app_private\.finish_wallet_topup_reconciliation[\s\S]*?\$\$;/)?.[0] ?? '';
    expect(finisher).toContain("'credited'");
  });
});
