import { z } from 'zod';
import { withdrawalProofFailure } from '@/lib/wallet/withdrawal-authorization';
import { executeApprovedWithdrawalPayout } from '@/lib/payouts/execute-approved-withdrawal';
import { scheduleTngMockCallbackAcceleration } from '@/lib/payouts/tng-mock-callbacks';
import { scheduleEmailDelivery } from '@/lib/email/events';
import { requireStaffPermission } from '@/lib/staff-permissions/server';
import { moderateWalletAction } from '@/lib/wallet/moderation-guard';
import { requestIp } from '@/lib/wallet/request-ip';
import { walletReasonSchema } from '@/lib/validation/wallet-reason-schemas';
import { apiFail, apiOk, parseBody, databaseUuidSchema } from '@/lib/validation/schemas';
import { notifyApprovedVendorsForWithdrawal } from '@/lib/payouts/notify-vendor';

export const dynamic = 'force-dynamic';

const approveSchema = z.object({
  proofId: databaseUuidSchema,
  note: z.string().trim().min(10).max(500),
  reasonCategory: z.string().trim().min(1),
}).strict();

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: withdrawalId } = await params;
  const { db, user: authUser, response } = await requireStaffPermission('admin.withdrawal.approve');
  if (response) return response;
  if (!authUser) return apiFail('UNAUTHORIZED', 'Sign in required', 401);
  if (!databaseUuidSchema.safeParse(withdrawalId).success) {
    return apiFail('VALIDATION_FAILED', 'Withdrawal id is invalid', 422);
  }

  const parsed = await parseBody(request, approveSchema);
  if (!parsed.ok) return parsed.response;
  const { note, reasonCategory } = parsed.data;

  const validated = walletReasonSchema.safeParse({ action: 'approve', reason: note, reasonCategory });
  if (!validated.success) {
    return apiFail('VALIDATION_FAILED', validated.error.issues[0]?.message ?? 'Invalid approval reason', 422);
  }

  const moderation = await moderateWalletAction({
    actorId: authUser.id,
    withdrawalId,
    action: 'approve',
    reasonCategory: validated.data.reasonCategory,
    reason: validated.data.reason,
  });
  if (!moderation.ok) {
    return apiFail(
      moderation.code,
      moderation.message,
      moderation.code === 'MODERATION_UNAVAILABLE' ? 503 : moderation.code === 'RATE_LIMITED' ? 429 : 422,
    );
  }

  const { data: approvalResult, error: approvalError } = await db.rpc('authorize_staff_withdrawal_action', {
    p_withdrawal_id: withdrawalId,
    p_action: 'approve',
    p_proof_id: parsed.data.proofId,
    p_payload: { note: validated.data.reason, reasonCategory: validated.data.reasonCategory },
    p_ip: requestIp(request),
  });

  if (approvalError) {
    const message = approvalError.message ?? '';
    const proofFailure = withdrawalProofFailure(message);
    if (proofFailure) return proofFailure;
    if (message.includes('approver_required') || message.includes('withdrawal_permission_required')) return apiFail('FORBIDDEN', 'Withdrawal approval permission required', 403);
    if (message.includes('self_dealing')) return apiFail('SELF_DEALING', 'You cannot approve your own withdrawal. Ask another Approver or Super Admin to process it.', 403);
    if (message.includes('withdrawal_not_found')) return apiFail('NOT_FOUND', 'Withdrawal not found', 404);
    if (message.includes('withdrawal_not_approvable') || message.includes('withdrawal_not_authorizable')) return apiFail('INVALID_STATE', 'This withdrawal is no longer awaiting approval. Refresh the page to review its latest status.', 409);
    if (message.includes('already_approved_by_this_actor')) return apiFail('DUPLICATE_APPROVAL', 'You have already approved this withdrawal. Ask another Approver or Super Admin to provide the required second approval.', 409);
    if (message.includes('high_risk_override_required')) return apiFail('HIGH_RISK_OVERRIDE_REQUIRED', 'A Super Admin must record a risk override before this withdrawal can be approved', 409);
    if (message.includes('note_length_invalid')) return apiFail('VALIDATION_FAILED', 'Note must be 10–500 characters', 422);
    console.error('[admin-approve] approve_wallet_withdrawal:', approvalError);
    return apiFail('APPROVAL_FAILED', 'The approval could not be recorded. No payout was started; refresh the page and try again, or ask a Super Admin for help.', 500);
  }

  const result = approvalResult as {
    status: string;
    ready: boolean;
    approval_count: number;
    required_approvals: number;
    user_id: string;
    amount_rm: number;
  };

  if (!result.ready) {
    return apiOk({
      status: result.status,
      approval_count: result.approval_count,
      required_approvals: result.required_approvals,
      message: 'First approval recorded — waiting for second approver.',
    });
  }

  const execution = await executeApprovedWithdrawalPayout({
    withdrawalId,
    userId: result.user_id,
    amountRm: result.amount_rm,
  });
  if (!execution.ok) return execution.response;
  await notifyApprovedVendorsForWithdrawal({
    userId: result.user_id, eventKeyPrefix: `vendor_payout_approved:${withdrawalId}`, type: 'vendor_payout_approved', status: 'approved',
    title: 'Withdrawal approved — payout in progress', body: 'Your withdrawal has been approved and will be transferred to your selected payout destination shortly.',
    reference: withdrawalId, amountRm: Number(result.amount_rm), logTag: 'withdrawal-approve', email: false,
  });
  scheduleEmailDelivery();
  const { callbackJobId, callbackAvailableAt, ...publicResult } = execution.data;
  if (callbackJobId && callbackAvailableAt) {
    scheduleTngMockCallbackAcceleration(callbackJobId, callbackAvailableAt);
  }
  return apiOk(publicResult);
}
