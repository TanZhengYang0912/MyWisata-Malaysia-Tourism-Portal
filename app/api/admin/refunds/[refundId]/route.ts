import { createServiceClient } from '@/lib/supabase/service';
import { apiFail, apiOk, databaseUuidSchema } from '@/lib/validation/schemas';
import { z } from 'zod';
import { notifyOrderRefund } from '@/lib/vendor-notifications/order-refund';
import { processRefund } from '@/lib/refunds/process-refund';
import { findCollectedLines } from '@/lib/admin/refund-collection';
import { requireStaffPermission } from '@/lib/staff-permissions/server';
import { requireAccessControlSuperAdmin } from '@/lib/entitlements/admin-guard';

const schema = z.object({
  evidenceVersion: z.string().length(32).optional(),
  action: z.enum(['approve', 'reject', 'take_over']),
  note: z.string().trim().max(500).optional(),
  manualReference: z.string().trim().min(5).max(255).optional(),
}).strict();
interface Props { params: Promise<{ refundId: string }> }

export async function POST(request: Request, { params }: Props) {
  const { db, user, response } = await requireStaffPermission('admin.refunds.manage');
  if (response) return response;
  const { refundId } = await params;
  if (!databaseUuidSchema.safeParse(refundId).success) {
    return apiFail('VALIDATION_FAILED', 'Invalid refund ID', 422);
  }
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return apiFail('VALIDATION_FAILED', 'action is required', 422);
  if (parsed.data.action === 'take_over') {
    const { response: superAdminResponse } = await requireAccessControlSuperAdmin();
    if (superAdminResponse) return superAdminResponse;
    const note = parsed.data.note ?? '';
    if (note.length < 10) return apiFail('VALIDATION_FAILED', 'Reason for taking over (at least 10 characters)', 422);
    const { error } = await createServiceClient().rpc('take_over_refund_review', { p_refund: refundId, p_actor: user.id, p_note: note });
    if (error) {
      if (error.message?.includes('self_dealing')) return apiFail('SELF_DEALING', 'You cannot approve your own refund. Ask another authorised admin to process it.', 403);
      if (error.message?.includes('super_admin_required')) return apiFail('FORBIDDEN', 'Super Admin access required', 403);
      if (error.message?.includes('refund_not_locked') || error.message?.includes('refund_not_pending')) {
        return apiFail('REVIEW_CONFLICT', 'This refund can no longer be taken over.', 409);
      }
      return apiFail('DB_ERROR', 'Unable to take over this refund', 503);
    }
    return apiOk({ refundId, status: 'pending' });
  }
  const service = createServiceClient();
  const { data: refund, error: refundError } = await service.from('refunds').select('id,status,order_id,orders(display_id)').eq('id', refundId).maybeSingle();
  if (refundError) return apiFail('DB_ERROR', 'Unable to load refund request', 503);
  if (!refund) return apiFail('NOT_FOUND', 'Refund request not found', 404);
  if (refund.status !== 'pending') return apiFail('INVALID_STATE', 'Refund is already processed', 409);
  const order = Array.isArray(refund.orders) ? refund.orders[0] : refund.orders;
  // The decision is already saved; a failed notice must not turn it into an error.
  const tellShops = (stage: 'approved' | 'rejected') => notifyOrderRefund(service, {
    orderId: refund.order_id, refundId, orderReference: order?.display_id, stage,
  }).catch((notificationError) => console.error('[vendor-notifications] refund decision failed', notificationError));
  if (parsed.data.action === 'reject') {
    const { error } = await service.rpc('reject_order_refund_review', { p_refund: refundId, p_actor: user.id, p_note: parsed.data.note ?? null });
    if (error) {
      if (error.message?.includes('super_admin_required')) return apiFail('FORBIDDEN', 'Super Admin access required', 403);
      return apiFail('REVIEW_CONFLICT', 'This refund is already being processed or requires reimbursement.', 409);
    }
    await tellShops('rejected');
    return apiOk({ refundId, status: 'rejected' });
  }
  // Goods already handed over are refunded only with a recorded reason. A pending
  // request blocks collection, so this cannot change after the check.
  const collected = await findCollectedLines(service, [refund.order_id]);
  if (collected.error) return apiFail('DB_ERROR', 'Unable to load collection records', 500);
  if (collected.lines.size > 0 && (parsed.data.note ?? '').length < 5) {
    return apiFail('COLLECTED_REFUND_NOTE_REQUIRED', 'Explain why collected goods should be refunded.', 422);
  }
  const { error: reviewError } = await service.rpc('claim_event_refund_review', {
    p_refund: refundId, p_actor: user.id, p_version: parsed.data.evidenceVersion ?? null, p_note: parsed.data.note ?? null,
  });
  if (reviewError) {
    if (reviewError.message?.includes('self_dealing')) return apiFail('SELF_DEALING', 'You cannot approve your own refund. Ask another authorised admin to process it.', 403);
    if (reviewError.message?.includes('super_admin_required')) return apiFail('FORBIDDEN', 'Super Admin access required', 403);
    if (reviewError.message?.includes('refund_review_claimed')) return apiFail('REVIEW_CONFLICT', 'Another admin is handling this refund.', 409);
    return apiFail('REVIEW_CONFLICT', 'Pickup evidence changed or a review explanation is required. Refresh the request.', 409);
  }
  const result = await processRefund({ service, walletDb: db, refundId, actorId: user.id, note: parsed.data.note ?? null, manualReference: parsed.data.manualReference ?? null });
  if (!result.ok) {
    const { error: handoffError } = await service.from('refunds').update({ auto_process: false, provider_failure_code: result.code,
      provider_failure_message: 'Refund requires operator attention', updated_at: new Date().toISOString() }).eq('id', refundId).eq('status', 'pending');
    if (handoffError) {
      console.error('[admin/refunds] failed to mark refund for operator attention', { refundId, error: handoffError.message });
    }
    if (!result.preserveReviewClaim) {
      try {
        const { error: releaseError } = await service.rpc('release_event_refund_review_claim', { p_refund: refundId, p_actor: user.id });
        if (releaseError) {
          console.error('[admin/refunds] failed to release refund review claim', { refundId, error: releaseError.message });
        }
      } catch {
        // Best-effort claim release; operators can refresh the review state.
      }
    }
    return apiFail(result.code, result.message, result.status);
  }
  await tellShops('approved');
  return apiOk(result.data);
}
