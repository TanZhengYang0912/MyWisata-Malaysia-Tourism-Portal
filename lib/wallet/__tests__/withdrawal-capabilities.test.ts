import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const path = 'lib/wallet/withdrawal-capabilities.ts';
const capabilityModule = existsSync(path) ? await import('@/lib/wallet/withdrawal-capabilities') : null;
const deriveWithdrawalAvailableActions = capabilityModule?.deriveWithdrawalAvailableActions;

describe('deriveWithdrawalAvailableActions', () => {
  it('returns the governed review actions for a pending request', () => {
    expect(deriveWithdrawalAvailableActions).toBeTypeOf('function');
    if (!deriveWithdrawalAvailableActions) return;
    expect(deriveWithdrawalAvailableActions({ status: 'pending', riskLevel: 'low', riskOverridden: false, isSuperAdmin: false })).toEqual(['approve', 'hold', 'reject']);
  });

  it('allows resume plus governed hold/reject actions for held requests', () => {
    expect(deriveWithdrawalAvailableActions).toBeTypeOf('function');
    if (!deriveWithdrawalAvailableActions) return;
    expect(deriveWithdrawalAvailableActions({ status: 'hold', riskLevel: 'review', riskOverridden: false, isSuperAdmin: false })).toEqual(['hold', 'reject', 'resume']);
  });

  it('keeps fraud override exclusive to an unresolved high-risk Super Admin review', () => {
    expect(deriveWithdrawalAvailableActions).toBeTypeOf('function');
    if (!deriveWithdrawalAvailableActions) return;
    expect(deriveWithdrawalAvailableActions({ status: 'pending', riskLevel: 'high', riskOverridden: false, isSuperAdmin: true })).toContain('fraud-override');
    expect(deriveWithdrawalAvailableActions({ status: 'pending', riskLevel: 'high', riskOverridden: false, isSuperAdmin: false })).not.toContain('fraud-override');
    expect(deriveWithdrawalAvailableActions({ status: 'paid', riskLevel: 'high', riskOverridden: false, isSuperAdmin: true })).toEqual(['fraud-override']);
  });

  it('includes retry-payout only when approved with retryable failure and no active execution lock', () => {
    expect(deriveWithdrawalAvailableActions).toBeTypeOf('function');
    if (!deriveWithdrawalAvailableActions) return;
    expect(deriveWithdrawalAvailableActions({
      status: 'approved',
      riskLevel: 'low',
      riskOverridden: false,
      isSuperAdmin: false,
      hasPayoutFailure: true,
      payoutFailureRetryable: true,
      payoutExecutionLocked: false,
    })).toEqual(['retry-payout', 'hold', 'reject']);

    expect(deriveWithdrawalAvailableActions({
      status: 'approved',
      riskLevel: 'low',
      riskOverridden: false,
      isSuperAdmin: false,
      hasPayoutFailure: true,
      payoutFailureRetryable: false,
      payoutExecutionLocked: false,
    })).toEqual(['hold', 'reject']);

    expect(deriveWithdrawalAvailableActions({
      status: 'approved',
      riskLevel: 'low',
      riskOverridden: false,
      isSuperAdmin: false,
      hasPayoutFailure: true,
      payoutFailureRetryable: true,
      payoutExecutionLocked: true,
    })).toEqual([]);

    expect(deriveWithdrawalAvailableActions({
      status: 'approved',
      riskLevel: 'low',
      riskOverridden: false,
      isSuperAdmin: true,
      hasPayoutFailure: true,
      payoutFailureRetryable: true,
      payoutExecutionLocked: true,
      payoutExecutionClaimedAt: new Date(Date.now() - 20 * 60_000).toISOString(),
    })).toEqual(['reconcile-payout']);

    expect(deriveWithdrawalAvailableActions({
      status: 'approved',
      riskLevel: 'low',
      riskOverridden: false,
      isSuperAdmin: true,
      hasPayoutFailure: true,
      payoutFailureRetryable: true,
      payoutExecutionLocked: true,
      payoutExecutionClaimedAt: new Date(Date.now() - 2 * 60_000).toISOString(),
    })).toEqual([]);
  });
});
