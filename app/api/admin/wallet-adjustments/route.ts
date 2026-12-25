import { z } from 'zod';
import { requireStaffAssurance } from '@/lib/auth/staff-assurance';
import { verifyActiveGlobalRoles } from '@/lib/entitlements/admin-guard';
import { moderateWalletAction } from '@/lib/wallet/moderation-guard';
import { walletReasonSchema } from '@/lib/validation/wallet-reason-schemas';
import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/service';
import { apiFail, apiOk, databaseUuidSchema, parseBody } from '@/lib/validation/schemas';
import { enqueueUserTransactionEmail } from '@/lib/email/events';

const adjustmentSchema = z.object({
  userId: databaseUuidSchema,
  bucket: z.enum(['topup', 'earnings']),
  direction: z.enum(['credit', 'debit']),
  amountSen: z.number().int().min(1).max(100_000_000),
  reason: z.string().trim().min(10).max(500),
  reasonCategory: z.string().trim().min(1).default('other'),
  requestId: databaseUuidSchema,
}).strict();

export async function POST(request: Request) {
  const db = await createClient();
  const { data: { user }, error: authError } = await db.auth.getUser();
  if (authError || !user) return apiFail('UNAUTHORIZED', 'Sign in required', 401);

  const assuranceResponse = await requireStaffAssurance(db);
  if (assuranceResponse) return assuranceResponse;

  const roleStatus = await verifyActiveGlobalRoles(db, user.id, ['super_admin']);
  if (roleStatus === 'unavailable') return apiFail('AUTHORIZATION_UNAVAILABLE', 'Unable to verify Super Admin authority', 503);
  if (roleStatus === 'forbidden') return apiFail('FORBIDDEN', 'Super Admin access required', 403);

  const parsed = await parseBody(request, adjustmentSchema);
  if (!parsed.ok) return parsed.response;

  const validated = walletReasonSchema.safeParse({ action: 'adjustment', reason: parsed.data.reason, reasonCategory: parsed.data.reasonCategory });
  if (!validated.success) return apiFail('VALIDATION_FAILED', validated.error.issues[0]?.message ?? 'Invalid adjustment reason', 422);
  const moderation = await moderateWalletAction({ actorId: user.id, action: 'adjustment', reasonCategory: validated.data.reasonCategory, reason: validated.data.reason });
  if (!moderation.ok) return apiFail(moderation.code, moderation.message, moderation.code === 'MODERATION_UNAVAILABLE' ? 503 : moderation.code === 'RATE_LIMITED' ? 429 : 422);

  const service = createServiceClient();
  const { data, error } = await service.rpc('apply_wallet_adjustment', {
    p_user_id: parsed.data.userId,
    p_bucket: parsed.data.bucket,
    p_direction: parsed.data.direction,
    p_amount_sen: parsed.data.amountSen,
    p_reason: parsed.data.reason,
    p_request_id: parsed.data.requestId,
    p_reason_category: parsed.data.reasonCategory,
    p_actor_id: user.id,
  });
  if (error) {
    const rawMessage = error.message ?? '';
    if (rawMessage.includes('self_dealing')) return apiFail('SELF_DEALING', 'You cannot adjust your own wallet. Ask another Super Admin to do it.', 403);
    if (rawMessage.includes('super_admin_required')) return apiFail('FORBIDDEN', 'Super Admin access required', 403);
    if (rawMessage.includes('wallet_adjustment_idempotency_conflict')) {
      return apiFail('IDEMPOTENCY_CONFLICT', 'This request ID was already used for a different Wallet adjustment.', 409);
    }
    if (rawMessage.includes('insufficient_wallet_balance')) return apiFail('INSUFFICIENT_BALANCE', 'Insufficient balance in selected wallet bucket', 409);
    if (rawMessage.includes('wallet_not_found')) return apiFail('NOT_FOUND', 'Wallet not found', 404);
    if (
      rawMessage.includes('invalid_wallet_adjustment')
      || rawMessage.includes('wallet_adjustment_reason_too_short')
      || rawMessage.includes('wallet_adjustment_request_id_required')
    ) {
      return apiFail('VALIDATION_FAILED', 'Invalid wallet adjustment', 422);
    }
    console.error('[wallet-adjustment] apply_wallet_adjustment failed:', error);
    return apiFail('ADJUSTMENT_FAILED', 'Unable to apply Wallet adjustment', 500);
  }
  const adjustment = data as { transaction_id?: string; deduplicated?: boolean };
  if (!adjustment.deduplicated) {
    try {
      await enqueueUserTransactionEmail({
        userId: parsed.data.userId,
        eventType: 'wallet_adjustment',
        eventKey: `wallet_adjustment:${String(adjustment.transaction_id ?? parsed.data.userId)}`,
        reference: String(adjustment.transaction_id ?? 'wallet-adjustment'),
        amountRm: parsed.data.amountSen / 100,
        amountSign: parsed.data.direction === 'debit' ? '-' : '+',
        reason: validated.data.reason,
      });
    } catch (emailError) {
      console.error('[wallet-adjustment] email enqueue failed:', emailError);
    }
  }
  return apiOk(data);
}
