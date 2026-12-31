import type { WithdrawalRiskLevel } from './withdrawal-risk';

export type WithdrawalAvailableAction =
  | 'approve'
  | 'retry-payout'
  | 'reconcile-payout'
  | 'hold'
  | 'reject'
  | 'resume'
  | 'fraud-override';

const RECONCILE_CLAIM_COOLDOWN_MS = 15 * 60_000;

export function isReconcileClaimReady(claimedAt?: string | null): boolean {
  if (!claimedAt) return false;
  const parsed = new Date(claimedAt).getTime();
  return Number.isFinite(parsed) && Date.now() - parsed >= RECONCILE_CLAIM_COOLDOWN_MS;
}

export function deriveWithdrawalAvailableActions(input: {
  status: string;
  riskLevel: WithdrawalRiskLevel;
  riskOverridden: boolean;
  isSuperAdmin: boolean;
  hasPayoutFailure?: boolean;
  payoutFailureRetryable?: boolean | null;
  payoutExecutionLocked?: boolean;
  payoutExecutionClaimedAt?: string | null;
}): WithdrawalAvailableAction[] {
  const actions: WithdrawalAvailableAction[] = [];
  if (['pending', 'pending_second_approval', 'overdue'].includes(input.status)) actions.push('approve');
  if (
    input.status === 'approved'
    && input.hasPayoutFailure === true
    && input.payoutFailureRetryable !== false
    && !input.payoutExecutionLocked
  ) {
    actions.push('retry-payout');
  }
  const canReconcileApproved = input.status === 'approved'
    && input.payoutExecutionLocked === true
    && (input.payoutExecutionClaimedAt === undefined || isReconcileClaimReady(input.payoutExecutionClaimedAt));
  if (input.isSuperAdmin && (input.status === 'processing' || canReconcileApproved)) {
    actions.push('reconcile-payout');
  }
  if (
    ['pending', 'pending_second_approval', 'approved', 'hold', 'overdue'].includes(input.status)
    && !input.payoutExecutionLocked
  ) {
    actions.push('hold', 'reject');
  }
  if (input.status === 'hold') actions.push('resume');
  if (input.isSuperAdmin && input.riskLevel === 'high' && !input.riskOverridden) {
    actions.push('fraud-override');
  }
  return actions;
}

const ACCOUNT_SETUP_FAILURE_CODES = new Set([
  'PAYOUT_ACCOUNT_MISSING',
  'PAYOUTS_DISABLED',
  'PAYOUT_DESTINATION_MISSING',
]);

export function isAccountSetupFailure(failure: {
  code?: string | null;
  category?: string | null;
}): boolean {
  return failure.category === 'invalid_destination'
    || failure.category === 'account_disabled'
    || ACCOUNT_SETUP_FAILURE_CODES.has(failure.code ?? '');
}
