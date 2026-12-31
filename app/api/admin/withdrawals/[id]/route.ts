import { requireStaffPermission } from '@/lib/staff-permissions/server';
import { createServiceClient } from '@/lib/supabase/service';
import { apiFail, apiOk, databaseUuidSchema } from '@/lib/validation/schemas';
import { countCurrentCycleApprovals, type WithdrawalReviewDetail } from '@/lib/wallet/withdrawal-review';
import { deriveWithdrawalAvailableActions } from '@/lib/wallet/withdrawal-capabilities';

const PAYOUT_PROVIDER_NAMES: Record<string, string> = { tng_direct_credit: "Touch 'n Go", stripe_connect: 'Stripe Connect' };

export const dynamic = 'force-dynamic';

const EMPTY_REVIEW_SOURCES: WithdrawalReviewDetail['reviewSources'] = {
  rewardSources: [],
  affiliateSources: [],
  walletTransactions: [],
  fraudFlags: [],
};

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: withdrawalId } = await params;
  if (!databaseUuidSchema.safeParse(withdrawalId).success) {
    return apiFail('VALIDATION_FAILED', 'Withdrawal id is invalid', 422);
  }
  const { db, user, response } = await requireStaffPermission('admin.withdrawal.approve');
  if (response) return response;
  const service = createServiceClient();
  const { data: isSuperAdmin, error: isSuperAdminError } = await db.rpc('is_super_admin', { uid: user.id });
  if (isSuperAdminError) {
    return apiFail('AUTHORIZATION_UNAVAILABLE', 'Unable to verify staff authorization right now', 503);
  }

  // Fetch withdrawal with safe joined fields only. Explicitly excludes KYC document paths,
  // IC/passport numbers, raw bank account details and Stripe secrets.
  const { data: row, error } = await service
    .from('withdrawal_requests')
    .select(`
      id, user_id, amount, status, requires_dual_approval, approval_cycle, destination_label,
      destination_provider, destination_masked_ref,
      payout_provider, payout_provider_event_id, payout_failure_code,
      payout_failure_message, payout_failure_category, payout_failure_at,
      payout_failure_retryable,
      payout_execution_claim_token, payout_execution_claimed_at,
      customer_reason, created_at, updated_at,
      users!inner(
        full_name, email, kyc_status, tier, verified_kyc_submission_id,
        stripe_connect_account_id,
        kyc_submissions!kyc_submissions_user_id_fkey(status, reviewed_at, document_type)
      ),
      wallets!inner(
        topup_sen, earnings_sen, pending_earnings_sen,
        reserved_earnings_sen, withdrawn_earnings_sen
      ),
      withdrawal_approvals(
        id, approver_id, action, note, actioned_at, approval_cycle,
        users!inner(full_name, email)
      ),
      withdrawal_risk_assessments(
        risk_level, snapshot, overridden_by, override_reason, assessed_at, overridden_at
      )
    `)
    .eq('id', withdrawalId)
    .order('actioned_at', { foreignTable: 'withdrawal_approvals', ascending: true })
    .order('reviewed_at', { foreignTable: 'users.kyc_submissions', ascending: false })
    .limit(1, { foreignTable: 'users.kyc_submissions' })
    .single();

  if (error || !row) return apiFail('NOT_FOUND', 'Withdrawal not found', 404);

  const { data: sourceData, error: sourceError } = await db.rpc('get_withdrawal_review_sources', {
    p_withdrawal_id: withdrawalId,
    p_limit: 100,
    p_offset: 0,
  });
  if (sourceError || !sourceData) {
    // The review-source projection is additive and may not exist yet on a
    // remote database that has not applied migration 088. It must not block
    // the approver from opening the withdrawal and using the governed action
    // endpoints. Return an explicit status so the UI does not present a failed
    // projection as a confirmed empty source history.
    console.warn('[admin/withdrawals] review sources unavailable', {
      withdrawalId,
      message: sourceError?.message ?? 'empty_response',
    });
  }

  const { data: proofData, error: proofError } = await db.rpc('get_withdrawal_settlement_proof', {
    p_withdrawal_id: withdrawalId,
  });
  if (proofError) {
    console.warn('[admin/withdrawals] settlement proof unavailable', { withdrawalId });
  }

  const r = row as Record<string, unknown>;
  const u = r.users as Record<string, unknown>;
  const w = r.wallets as Record<string, unknown>;
  const kycSubs = (u.kyc_submissions as Record<string, unknown>[] | null) ?? [];
  const latestKyc = kycSubs[0] as Record<string, unknown> | undefined;
  const verifiedSubmissionId = u.verified_kyc_submission_id as string | null;
  const verifiedSubmission = verifiedSubmissionId
    ? await service.from('kyc_submissions').select('status,legal_name_snapshot').eq('id', verifiedSubmissionId).eq('user_id', r.user_id).maybeSingle()
    : { data: null, error: null };
  if (verifiedSubmission.error) return apiFail('KYC_IDENTITY_UNAVAILABLE', 'Verified identity details could not be loaded', 503);
  const riskRelationValue = r.withdrawal_risk_assessments as Record<string, unknown> | Record<string, unknown>[] | null;
  const risk = Array.isArray(riskRelationValue) ? riskRelationValue[0] : riskRelationValue;
  const approvals = (r.withdrawal_approvals as Record<string, unknown>[] | null) ?? [];
  const approvalCycle = r.approval_cycle as number | null;

  // Mask Stripe Connect account ID — show only last 8 chars for receipt reference.
  const rawConnectId = u.stripe_connect_account_id as string | null;
  const destinationLabel = r.destination_masked_ref as string | null
    ? `${PAYOUT_PROVIDER_NAMES[String(r.destination_provider)] ?? 'Payout account'} ${String(r.destination_masked_ref)}`
    : rawConnectId
    ? `Stripe Connect ···${rawConnectId.slice(-8)}`
    : (r.destination_label as string | null) ?? 'Unknown';

  const detail: WithdrawalReviewDetail = {
    id:                  r.id as string,
    userId:              r.user_id as string,
    amountSen:           Math.round((r.amount as number) * 100),
    status:              r.status as string,
    requiresDualApproval: r.requires_dual_approval as boolean,
    approvalCycle:       approvalCycle ?? 1,
    approvalCount:       countCurrentCycleApprovals(approvals.map((approval) => ({
      approver_id: approval.approver_id,
      action: approval.action,
      approval_cycle: approval.approval_cycle,
    })), approvalCycle),
    riskLevel:           (risk?.risk_level as 'low' | 'review' | 'high') ?? 'low',
    riskOverridden:      risk?.overridden_at != null,
    customer: {
      displayName:  u.full_name as string ?? 'Unknown',
      email:        u.email as string ?? '',
      kycStatus:    u.kyc_status as string ?? 'unverified',
      kycApprovedAt: latestKyc?.reviewed_at as string | null ?? null,
      kycVerifiedName: verifiedSubmission.data?.status === 'approved' ? verifiedSubmission.data.legal_name_snapshot ?? null : null,
    },
    wallet: {
      topupSen:          (w.topup_sen as number) ?? 0,
      earningsSen:       (w.earnings_sen as number) ?? 0,
      pendingEarningsSen:(w.pending_earnings_sen as number) ?? 0,
      reservedSen:       (w.reserved_earnings_sen as number) ?? 0,
      withdrawnSen:      (w.withdrawn_earnings_sen as number) ?? 0,
    },
    destinationLabel,
    createdAt:      r.created_at as string,
    customerReason: r.customer_reason as string | null,
    approvals: approvals.map((a) => {
      const actor = a.users as Record<string, unknown> | null;
      return {
        actorId:    a.approver_id as string,
        actorLabel: actor?.full_name as string ?? 'Unknown',
        action:     a.action as string,
        approvalCycle: typeof a.approval_cycle === 'number' ? a.approval_cycle : null,
        note:       a.note as string | null,
        createdAt:  a.actioned_at as string,
      };
    }),
    riskSnapshot: (risk?.snapshot as Record<string, unknown>) ?? {},
    reviewSources: sourceData as WithdrawalReviewDetail['reviewSources'] ?? EMPTY_REVIEW_SOURCES,
    reviewSourcesStatus: sourceError || !sourceData ? 'unavailable' : 'ready',
    payoutFailure: {
      provider: r.payout_provider as string | null,
      eventId: r.payout_provider_event_id as string | null,
      code: r.payout_failure_code as string | null,
      message: r.payout_failure_message as string | null,
      category: r.payout_failure_category as string | null,
      occurredAt: r.payout_failure_at as string | null,
      retryable: r.payout_failure_retryable as boolean | null,
    },
    payoutExecution: {
      locked: Boolean(r.payout_execution_claim_token),
      claimedAt: r.payout_execution_claimed_at as string | null,
    },
    settlementProof: proofData as WithdrawalReviewDetail['settlementProof'] ?? null,
    availableActions: deriveWithdrawalAvailableActions({
      status: r.status as string,
      riskLevel: (risk?.risk_level as 'low' | 'review' | 'high') ?? 'low',
      riskOverridden: risk?.overridden_at != null,
      isSuperAdmin: isSuperAdmin === true,
      hasPayoutFailure: Boolean(r.payout_failure_code || r.payout_failure_message || r.payout_failure_category || r.payout_failure_at),
      payoutFailureRetryable: (r.payout_failure_retryable as boolean | null) ?? null,
      payoutExecutionLocked: Boolean(r.payout_execution_claim_token),
      payoutExecutionClaimedAt: (r.payout_execution_claimed_at as string | null) ?? null,
    }),
  };

  const { data: authorizationVersion, error: authorizationError } = await db.rpc('staff_withdrawal_authorization_version', {
    p_withdrawal_id: withdrawalId,
    p_expected_record: {
      amountSen: detail.amountSen, userId: detail.userId, status: detail.status,
      destinationLabel: r.destination_label ?? null, destinationProvider: r.destination_provider ?? null,
      destinationMaskedRef: r.destination_masked_ref ?? null, payoutProvider: r.payout_provider ?? null,
    },
  });
  if (authorizationError?.message?.includes('withdrawal_changed')) return apiFail('WITHDRAWAL_CHANGED', 'Withdrawal details changed; reload the page', 409);
  if (authorizationError || typeof authorizationVersion !== 'string') return apiFail('AUTHORIZATION_UNAVAILABLE', 'Unable to confirm the current withdrawal details', 503);
  detail.authorizationVersion = authorizationVersion;
  const res = apiOk(detail);
  res.headers.set('Cache-Control', 'private, no-store');
  return res;
}
