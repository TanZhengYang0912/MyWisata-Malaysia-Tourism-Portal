import { z } from 'zod';
import { requireStaffAssurance } from '@/lib/auth/staff-assurance';
import { withdrawalProofFailure } from '@/lib/wallet/withdrawal-authorization';
import { createClient } from '@/lib/supabase/server';
import { moderateWalletAction } from '@/lib/wallet/moderation-guard';
import { walletReasonSchema } from '@/lib/validation/wallet-reason-schemas';
import { requestIp } from '@/lib/wallet/request-ip';
import { apiFail, apiOk, parseBody, databaseUuidSchema } from '@/lib/validation/schemas';

export const dynamic = 'force-dynamic';

const overrideSchema = z.object({
  proofId: databaseUuidSchema,
  reason: z.string().trim().min(10).max(500),
  reasonCategory: z.string().trim().min(1).default('other'),
}).strict();

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: withdrawalId } = await params;
  if (!databaseUuidSchema.safeParse(withdrawalId).success) {
    return apiFail('VALIDATION_FAILED', 'Withdrawal id is invalid', 422);
  }
  const db = await createClient();
  const { data: { user }, error: authError } = await db.auth.getUser();
  if (authError || !user) return apiFail('UNAUTHORIZED', 'Sign in required', 401);
  const assuranceResponse = await requireStaffAssurance(db);
  if (assuranceResponse) return assuranceResponse;

  const parsed = await parseBody(request, overrideSchema);
  if (!parsed.ok) return parsed.response;

  const validated = walletReasonSchema.safeParse({ action: 'fraud_override', reason: parsed.data.reason, reasonCategory: parsed.data.reasonCategory });
  if (!validated.success) return apiFail('VALIDATION_FAILED', validated.error.issues[0]?.message ?? 'Invalid override reason', 422);
  const moderation = await moderateWalletAction({ actorId: user.id, withdrawalId, action: 'fraud_override', reasonCategory: validated.data.reasonCategory, reason: validated.data.reason });
  if (!moderation.ok) return apiFail(moderation.code, moderation.message, moderation.code === 'MODERATION_UNAVAILABLE' ? 503 : moderation.code === 'RATE_LIMITED' ? 429 : 422);

  const { data, error } = await db.rpc('authorize_staff_withdrawal_action', {
    p_withdrawal_id: withdrawalId,
    p_action: 'fraud-override',
    p_proof_id: parsed.data.proofId,
    p_payload: { reason: validated.data.reason, reasonCategory: validated.data.reasonCategory },
    p_ip:            requestIp(request),
  });

  if (error) {
    const msg = error.message ?? '';
    const proofFailure = withdrawalProofFailure(msg);
    if (proofFailure) return proofFailure;
    if (msg.includes('super_admin_required')) return apiFail('FORBIDDEN', 'Super Admin access required', 403);
    if (msg.includes('self_dealing'))         return apiFail('SELF_DEALING', 'You cannot override risk on your own withdrawal', 403);
    if (msg.includes('withdrawal_not_found')) return apiFail('NOT_FOUND', 'Withdrawal not found', 404);
    if (msg.includes('risk_not_assessed'))    return apiFail('RISK_NOT_ASSESSED', 'Risk has not been assessed for this withdrawal', 409);
    if (msg.includes('risk_not_high'))        return apiFail('RISK_NOT_HIGH', 'Risk is not high — override is only applicable to high-risk requests', 409);
    if (msg.includes('withdrawal_not_overridable') || msg.includes('withdrawal_not_authorizable')) return apiFail('INVALID_STATE', 'Withdrawal is in a terminal or non-reviewable state', 409);
    console.error('[fraud-override] override_withdrawal_risk:', error);
    return apiFail('OVERRIDE_FAILED', 'Override failed', 500);
  }

  return apiOk(data as { request_id: string; risk_level: string; overridden_at: string });
}
