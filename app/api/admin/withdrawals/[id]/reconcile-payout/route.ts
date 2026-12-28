import { z } from 'zod';
import { requireStaffAssurance } from '@/lib/auth/staff-assurance';
import { verifyActiveGlobalRoles } from '@/lib/entitlements/admin-guard';
import { scheduleEmailDelivery } from '@/lib/email/events';
import { notifyApprovedVendorsForWithdrawal } from '@/lib/payouts/notify-vendor';
import {
  retrieveStripeConnectSnapshot,
  reverseConnectTransferForFailedPayout,
} from '@/lib/payouts/connect-reversal';
import { getRequestId } from '@/lib/request-id';
import { moderateWalletAction } from '@/lib/wallet/moderation-guard';
import { requestIp } from '@/lib/wallet/request-ip';
import { withdrawalProofFailure, withdrawalSessionId } from '@/lib/wallet/withdrawal-authorization';
import { walletReasonSchema } from '@/lib/validation/wallet-reason-schemas';
import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/service';
import { apiFail, apiOk, databaseUuidSchema, parseBody } from '@/lib/validation/schemas';

export const dynamic = 'force-dynamic';

type ReconcileOutcome = 'unlock' | 'paid' | 'failed';

type ReconcileWithdrawalRow = {
  id: string;
  amount: number | string;
  status: string;
  payout_provider: string | null;
  stripe_transfer_id: string | null;
  stripe_payout_id: string | null;
  payout_provider_event_id: string | null;
  destination_provider_reference: string | null;
};

type ProviderEventRow = {
  provider: string;
  status: string;
  amount_sen: number | string;
  verification_method: string;
  transfer_reversed?: boolean | null;
};

const reconcileSchema = z.object({
  proofId: databaseUuidSchema,
  outcome: z.enum(['unlock', 'paid', 'failed']),
  note: z.string().trim().min(10).max(500),
  reasonCategory: z.string().trim().min(1),
}).strict();

async function ensureProviderFinalityBeforeStepUp(input: {
  db: ReturnType<typeof createServiceClient>;
  withdrawalId: string;
  outcome: ReconcileOutcome;
  requestId: string;
}): Promise<{ ok: true } | { ok: false; response: Response }> {
  const { db, withdrawalId, outcome, requestId } = input;
  const { data: rowData, error: rowError } = await db
    .from('withdrawal_requests')
    .select(
      'id, amount, status, payout_provider, stripe_transfer_id, stripe_payout_id, payout_provider_event_id, destination_provider_reference',
    )
    .eq('id', withdrawalId)
    .maybeSingle();
  if (rowError) {
    console.error('[admin-reconcile-payout] withdrawal lookup failed:', rowError);
    return { ok: false, response: apiFail('RECONCILIATION_UNAVAILABLE', 'Unable to verify withdrawal state', 503) };
  }
  const row = rowData as ReconcileWithdrawalRow | null;
  if (!row) {
    return { ok: false, response: apiFail('NOT_FOUND', 'Withdrawal not found', 404) };
  }

  const { data: eventRows, error: eventError } = await db
    .from('payout_provider_events')
    .select('provider, status, amount_sen, verification_method, transfer_reversed')
    .eq('withdrawal_id', withdrawalId);
  if (eventError) {
    console.error('[admin-reconcile-payout] provider events lookup failed:', eventError);
    return { ok: false, response: apiFail('RECONCILIATION_UNAVAILABLE', 'Unable to verify provider events', 503) };
  }

  const events = (eventRows ?? []) as ProviderEventRow[];
  const amountSen = Math.round(Number(row.amount) * 100);
  const provider = row.payout_provider ?? 'stripe_connect';

  if (provider === 'tng_direct_credit') {
    const verifiedTng = events.filter(
      (ev) => ev.provider === 'tng_direct_credit'
        && ev.verification_method === 'hmac_sha256'
        && Number(ev.amount_sen) === amountSen,
    );
    if (outcome === 'paid') {
      if (!row.payout_provider_event_id || !verifiedTng.some((ev) => ev.status === 'paid')) {
        return {
          ok: false,
          response: apiFail('PROVIDER_FINALITY_REQUIRED', 'TNG payout cannot be marked paid without a verified provider completion event.', 409),
        };
      }
      return { ok: true };
    }
    if (outcome === 'failed') {
      const noSubmission = !row.payout_provider_event_id && !verifiedTng.some((ev) => ev.status === 'paid');
      const verifiedFailure = verifiedTng.some((ev) => ev.status === 'failed');
      if (!noSubmission && !verifiedFailure) {
        return {
          ok: false,
          response: apiFail('PROVIDER_FINALITY_REQUIRED', 'TNG payout cannot be returned without a verified provider failure event.', 409),
        };
      }
      return { ok: true };
    }
    if (row.status !== 'approved' || row.payout_provider_event_id || verifiedTng.some((ev) => ev.status === 'paid')) {
      return {
        ok: false,
        response: apiFail('INVALID_STATE', 'This TNG withdrawal cannot be unlocked after a provider payout reference exists.', 409),
      };
    }
    return { ok: true };
  }

  const snapshot = await retrieveStripeConnectSnapshot({
    amountSen,
    stripeAccountId: row.destination_provider_reference,
    stripeTransferId: row.stripe_transfer_id,
    stripePayoutId: row.stripe_payout_id,
  });
  if (!snapshot.ok) {
    return { ok: false, response: apiFail(snapshot.code, snapshot.message, snapshot.status) };
  }

  const { transfer, payout, hasReversal } = snapshot;

  if (outcome === 'unlock') {
    if (row.status !== 'approved' || row.stripe_payout_id) {
      return {
        ok: false,
        response: apiFail('INVALID_STATE', 'Cannot unlock a withdrawal after a Stripe payout has been created.', 409),
      };
    }
    if (row.stripe_transfer_id && !transfer?.reversed) {
      return {
        ok: false,
        response: apiFail('INVALID_STATE', 'Cannot unlock while an un-reversed Stripe transfer exists.', 409),
      };
    }
    if (row.stripe_transfer_id && transfer?.reversed) {
      const { error: proofError } = await db.rpc('record_stripe_connect_payout_event', {
        p_withdrawal_id: withdrawalId,
        p_event_id: `reconcile:${row.stripe_transfer_id}:unlock:reversed`,
        p_provider_payout_id: row.stripe_transfer_id,
        p_status: 'failed',
        p_failure_code: 'transfer_reversed_before_payout',
        p_failure_category: 'reconciled',
        p_failure_retryable: true,
        p_payload_sha256: null,
        p_amount_sen: amountSen,
        p_currency: 'MYR',
        p_provider_occurred_at: new Date().toISOString(),
        p_verification_method: 'stripe_api_retrieve',
        p_ingestion_source: 'stripe_reconcile_api',
        p_transfer_reversed: true,
      });
      if (proofError) {
        console.error('[admin-reconcile-payout] record unlock reversal proof failed:', proofError);
        return { ok: false, response: apiFail('RECONCILIATION_PROOF_FAILED', 'Unable to record Stripe reversal proof', 503) };
      }
    }
    return { ok: true };
  }

  if (outcome === 'paid') {
    if (!row.stripe_transfer_id || !row.stripe_payout_id || !transfer || hasReversal || payout?.status !== 'paid') {
      return {
        ok: false,
        response: apiFail('PROVIDER_FINALITY_REQUIRED', 'Stripe has not confirmed this payout as paid yet.', 409),
      };
    }
    const { error: proofError } = await db.rpc('record_stripe_connect_payout_event', {
      p_withdrawal_id: withdrawalId,
      p_event_id: `reconcile:${payout.id}:paid`,
      p_provider_payout_id: payout.id,
      p_status: 'paid',
      p_failure_code: null,
      p_failure_category: null,
      p_failure_retryable: false,
      p_payload_sha256: null,
      p_amount_sen: amountSen,
      p_currency: 'MYR',
      p_provider_occurred_at: new Date().toISOString(),
      p_verification_method: 'stripe_api_retrieve',
      p_ingestion_source: 'stripe_reconcile_api',
      p_transfer_reversed: false,
    });
    if (proofError) {
      console.error('[admin-reconcile-payout] record paid proof failed:', proofError);
      return { ok: false, response: apiFail('RECONCILIATION_PROOF_FAILED', 'Unable to record Stripe payout completion proof', 503) };
    }
    return { ok: true };
  }

  // outcome === 'failed'
  if (!row.stripe_transfer_id && !row.stripe_payout_id) {
    return { ok: true };
  }
  if (row.stripe_payout_id && payout?.status !== 'failed' && payout?.status !== 'canceled') {
    return {
      ok: false,
      response: apiFail('PROVIDER_FINALITY_REQUIRED', `Stripe payout is currently "${payout?.status ?? 'unknown'}" and cannot be marked failed yet.`, 409),
    };
  }
  if (row.stripe_transfer_id && !transfer?.reversed) {
    const reversed = await reverseConnectTransferForFailedPayout(
      row.stripe_transfer_id,
      withdrawalId,
      row.stripe_payout_id ?? row.stripe_transfer_id,
      requestId,
    );
    if (!reversed) {
      return {
        ok: false,
        response: apiFail('TRANSFER_REVERSAL_FAILED', 'Unable to reverse the connected Stripe transfer before returning earnings.', 502),
      };
    }
  }
  const providerRef = row.stripe_payout_id ?? row.stripe_transfer_id!;
  const { error: proofError } = await db.rpc('record_stripe_connect_payout_event', {
    p_withdrawal_id: withdrawalId,
    p_event_id: `reconcile:${providerRef}:failed:reversed`,
    p_provider_payout_id: providerRef,
    p_status: 'failed',
    p_failure_code: payout?.failure_code ?? 'reconciled_failed',
    p_failure_category: 'reconciled',
    p_failure_retryable: false,
    p_payload_sha256: null,
    p_amount_sen: amountSen,
    p_currency: 'MYR',
    p_provider_occurred_at: new Date().toISOString(),
    p_verification_method: 'stripe_api_retrieve',
    p_ingestion_source: 'stripe_reconcile_api',
    p_transfer_reversed: Boolean(row.stripe_transfer_id),
  });
  if (proofError) {
    console.error('[admin-reconcile-payout] record failed proof failed:', proofError);
    return { ok: false, response: apiFail('RECONCILIATION_PROOF_FAILED', 'Unable to record Stripe failure proof', 503) };
  }
  return { ok: true };
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: withdrawalId } = await params;
  if (!databaseUuidSchema.safeParse(withdrawalId).success) {
    return apiFail('VALIDATION_FAILED', 'Withdrawal id is invalid', 422);
  }

  const authDb = await createClient();
  const { data: { user } } = await authDb.auth.getUser();
  if (!user) return apiFail('UNAUTHORIZED', 'Sign in required', 401);
  const assuranceResponse = await requireStaffAssurance(authDb);
  if (assuranceResponse) return assuranceResponse;

  const roleStatus = await verifyActiveGlobalRoles(authDb, user.id, ['super_admin']);
  if (roleStatus === 'unavailable') return apiFail('AUTHORIZATION_UNAVAILABLE', 'Unable to verify Super Admin authority', 503);
  if (roleStatus === 'forbidden') return apiFail('FORBIDDEN', 'Super Admin access required', 403);

  const parsed = await parseBody(request, reconcileSchema);
  if (!parsed.ok) return parsed.response;

  const validated = walletReasonSchema.safeParse({
    action: 'approve',
    reason: parsed.data.note,
    reasonCategory: parsed.data.reasonCategory,
  });
  if (!validated.success) {
    return apiFail('VALIDATION_FAILED', validated.error.issues[0]?.message ?? 'Invalid reconciliation note', 422);
  }

  const moderation = await moderateWalletAction({
    actorId: user.id,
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

  const sessionId = await withdrawalSessionId(authDb);
  if (!sessionId) {
    return apiFail('WITHDRAWAL_PASSKEY_REQUIRED', 'Enter your password and authenticator code again for this withdrawal', 403);
  }

  const db = createServiceClient();
  const requestId = getRequestId(request);
  const finalityCheck = await ensureProviderFinalityBeforeStepUp({
    db,
    withdrawalId,
    outcome: parsed.data.outcome,
    requestId,
  });
  if (!finalityCheck.ok) {
    return finalityCheck.response;
  }

  const { data, error } = await db.rpc('authorize_staff_withdrawal_action', {
    p_withdrawal_id: withdrawalId,
    p_action: 'reconcile-payout',
    p_proof_id: parsed.data.proofId,
    p_payload: {
      outcome: parsed.data.outcome,
      note: validated.data.reason,
      reasonCategory: validated.data.reasonCategory,
    },
    p_actor_id: user.id,
    p_session_id: sessionId,
    p_ip: requestIp(request),
  });

  if (error) {
    const message = error.message ?? '';
    const proofFailure = withdrawalProofFailure(message);
    if (proofFailure) return proofFailure;
    if (message.includes('super_admin_required')) return apiFail('FORBIDDEN', 'Super Admin access required', 403);
    if (message.includes('self_dealing')) return apiFail('SELF_DEALING', 'You cannot reconcile your own withdrawal', 403);
    if (message.includes('withdrawal_not_found')) return apiFail('NOT_FOUND', 'Withdrawal not found', 404);
    if (message.includes('provider_finality_required')) {
      return apiFail('PROVIDER_FINALITY_REQUIRED', 'Cannot reconcile this withdrawal without verifiable provider finality.', 409);
    }
    if (message.includes('withdrawal_not_authorizable') || message.includes('withdrawal_not_reconcilable') || message.includes('withdrawal_not_unlockable')) {
      return apiFail('INVALID_STATE', 'This withdrawal cannot be reconciled in its current state. Refresh the page and try again.', 409);
    }
    console.error('[admin-reconcile-payout] failed:', error);
    return apiFail('RECONCILIATION_FAILED', 'Unable to reconcile payout safely', 500);
  }

  const result = data as { request_id: string; status: string; outcome: 'unlock' | 'paid' | 'failed'; user_id: string; amount_rm: number };
  if (result.outcome === 'paid' || result.outcome === 'failed') {
    scheduleEmailDelivery();
    await notifyApprovedVendorsForWithdrawal({
      db,
      userId: result.user_id,
      eventKeyPrefix: `vendor:payout:reconcile:${withdrawalId}:${result.outcome}`,
      type: result.outcome === 'paid' ? 'vendor_payout_paid' : 'vendor_payout_failed',
      title: result.outcome === 'paid' ? 'Vendor payout completed' : 'Vendor payout failed',
      body: result.outcome === 'paid'
        ? 'Your approved payout has been reconciled as completed.'
        : 'Your payout could not be completed and funds have been returned to your earnings balance.',
      reference: result.outcome === 'paid' ? 'Payout completed' : 'Payout failed',
      amountRm: Number(result.amount_rm),
      status: result.outcome,
      logTag: 'admin-reconcile-payout',
    });
  }

  return apiOk(result);
}
