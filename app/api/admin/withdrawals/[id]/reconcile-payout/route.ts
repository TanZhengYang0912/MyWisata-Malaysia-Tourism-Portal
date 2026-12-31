import { z } from 'zod';
import { requireStaffAssurance } from '@/lib/auth/staff-assurance';
import { verifyActiveGlobalRoles } from '@/lib/entitlements/admin-guard';
import { scheduleEmailDelivery } from '@/lib/email/events';
import { notifyApprovedVendorsForWithdrawal } from '@/lib/payouts/notify-vendor';
import {
  retrieveStripeConnectSnapshot,
  reverseConnectTransferForFailedPayout,
} from '@/lib/payouts/connect-reversal';
import { stripe } from '@/lib/stripe';
import { getRequestId } from '@/lib/request-id';
import { moderateWalletAction } from '@/lib/wallet/moderation-guard';
import { requestIp } from '@/lib/wallet/request-ip';
import { isReconcileClaimReady } from '@/lib/wallet/withdrawal-capabilities';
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
  payout_failure_code: string | null;
  payout_execution_claim_token: string | null;
  payout_execution_claimed_at?: string | null;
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

type ProviderEventDraft = {
  event_id: string;
  provider_payout_id: string;
  status: 'paid' | 'failed';
  failure_code: string | null;
  failure_category: string | null;
  failure_retryable: boolean;
  amount_sen: number;
  currency: string;
  provider_occurred_at: string;
  verification_method: string;
  ingestion_source: string;
  transfer_reversed: boolean;
};

type FinalityCheckResult =
  | {
      ok: true;
      providerEvent: ProviderEventDraft | null;
      needsTransferReversal: boolean;
      stripeTransferId?: string | null;
      stripePayoutId?: string | null;
    }
  | { ok: false; response: Response };

async function verifyMissingStripeTransfer(
  destinationAccountId: string,
  withdrawalId: string,
  amountSen: number,
): Promise<{ ok: true } | { ok: false; response: Response }> {
  try {
    const existingTransfers = await stripe.transfers.list({
      destination: destinationAccountId,
      limit: 100,
    });
    const matchingTransfer = existingTransfers.data.find(
      (item) => item.metadata?.withdrawal_id === withdrawalId,
    );
    const matchFullyReversed = Boolean(
      matchingTransfer
      && matchingTransfer.reversed
      && typeof matchingTransfer.amount_reversed === 'number'
      && matchingTransfer.amount_reversed >= amountSen,
    );
    if (matchingTransfer && !matchFullyReversed) {
      return {
        ok: false,
        response: apiFail(
          'PROVIDER_FINALITY_REQUIRED',
          `Found unreversed Stripe transfer "${matchingTransfer.id}" for this withdrawal; reconcile or reverse it before returning funds.`,
          409,
        ),
      };
    }
    if (!matchingTransfer && existingTransfers.has_more) {
      return {
        ok: false,
        response: apiFail(
          'PROVIDER_FINALITY_REQUIRED',
          'More than 100 Stripe transfers exist for this account; verify manually in Stripe before returning funds.',
          409,
        ),
      };
    }
    return { ok: true };
  } catch (lookupError) {
    console.error('[admin-reconcile-payout] missing transfer lookup failed:', lookupError);
    return {
      ok: false,
      response: apiFail('STRIPE_UNAVAILABLE', 'Unable to confirm whether Stripe created a transfer for this withdrawal.', 503),
    };
  }
}

async function ensureProviderFinalityBeforeStepUp(input: {
  db: ReturnType<typeof createServiceClient>;
  withdrawalId: string;
  outcome: ReconcileOutcome;
}): Promise<FinalityCheckResult> {
  const { db, withdrawalId, outcome } = input;
  const { data: rowData, error: rowError } = await db
    .from('withdrawal_requests')
    .select(
      'id, amount, status, payout_provider, stripe_transfer_id, stripe_payout_id, payout_provider_event_id, payout_failure_code, payout_execution_claim_token, payout_execution_claimed_at, destination_provider_reference',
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

  if (row.status === 'approved' && !isReconcileClaimReady(row.payout_execution_claimed_at)) {
    return {
      ok: false,
      response: apiFail(
        'INVALID_STATE',
        'A payout execution attempt started recently. Wait 15 minutes before manually reconciling this withdrawal.',
        409,
      ),
    };
  }

  if (provider === 'tng_direct_credit') {
    const verifiedTng = events.filter(
      (ev) => ev.provider === 'tng_direct_credit'
        && ev.verification_method === 'hmac_sha256'
        && Number(ev.amount_sen) === amountSen,
    );
    if (row.payout_failure_code === 'TNG_PAYOUT_RESULT_UNKNOWN' || row.payout_execution_claim_token) {
      const verifiedPaid = verifiedTng.some((ev) => ev.status === 'paid');
      const verifiedFailed = verifiedTng.some((ev) => ev.status === 'failed');
      const hasFinalityForRequestedOutcome = (outcome === 'paid' && verifiedPaid && Boolean(row.payout_provider_event_id))
        || (outcome === 'failed' && verifiedFailed);
      if (!hasFinalityForRequestedOutcome) {
        return {
          ok: false,
          response: apiFail('PROVIDER_FINALITY_REQUIRED', 'TNG returned an unknown payout result. Do not release or retry funds until a verified provider completion or failure event is available.', 409),
        };
      }
    }
    if (outcome === 'paid') {
      if (!row.payout_provider_event_id || !verifiedTng.some((ev) => ev.status === 'paid')) {
        return {
          ok: false,
          response: apiFail('PROVIDER_FINALITY_REQUIRED', 'TNG payout cannot be marked paid without a verified provider completion event.', 409),
        };
      }
      return { ok: true, providerEvent: null, needsTransferReversal: false };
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
      return { ok: true, providerEvent: null, needsTransferReversal: false };
    }
    if (row.status !== 'approved' || row.payout_provider_event_id || verifiedTng.some((ev) => ev.status === 'paid')) {
      return {
        ok: false,
        response: apiFail('INVALID_STATE', 'This TNG withdrawal cannot be unlocked after a provider payout reference exists.', 409),
      };
    }
    return { ok: true, providerEvent: null, needsTransferReversal: false };
  }

  const snapshot = await retrieveStripeConnectSnapshot({
    withdrawalId,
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
    if (row.stripe_transfer_id) {
      return {
        ok: false,
        response: apiFail(
          'INVALID_STATE',
          'Cannot unlock a withdrawal after a Stripe transfer exists; reconcile it as failed instead.',
          409,
        ),
      };
    }
    if (!row.destination_provider_reference) {
      return {
        ok: false,
        response: apiFail(
          'PROVIDER_FINALITY_REQUIRED',
          'Missing connected account reference; verify in Stripe before unlocking this withdrawal.',
          409,
        ),
      };
    }
    const transferCheck = await verifyMissingStripeTransfer(row.destination_provider_reference, withdrawalId, amountSen);
    if (!transferCheck.ok) return transferCheck;
    return { ok: true, providerEvent: null, needsTransferReversal: false };
  }

  if (outcome === 'paid') {
    if (!row.stripe_transfer_id || !row.stripe_payout_id || !transfer || hasReversal || payout?.status !== 'paid') {
      return {
        ok: false,
        response: apiFail('PROVIDER_FINALITY_REQUIRED', 'Stripe has not confirmed this payout as paid yet.', 409),
      };
    }
    return {
      ok: true,
      needsTransferReversal: false,
      providerEvent: {
        event_id: `reconcile:${payout.id}:paid`,
        provider_payout_id: payout.id,
        status: 'paid',
        failure_code: null,
        failure_category: null,
        failure_retryable: false,
        amount_sen: amountSen,
        currency: 'MYR',
        provider_occurred_at: new Date().toISOString(),
        verification_method: 'stripe_api_retrieve',
        ingestion_source: 'stripe_reconcile_api',
        transfer_reversed: false,
      },
    };
  }

  // outcome === 'failed'
  if (!row.stripe_transfer_id && !row.stripe_payout_id) {
    if (!row.destination_provider_reference) {
      return {
        ok: false,
        response: apiFail(
          'PROVIDER_FINALITY_REQUIRED',
          'Missing connected account reference; verify in Stripe before marking this withdrawal failed.',
          409,
        ),
      };
    }
    const transferCheck = await verifyMissingStripeTransfer(row.destination_provider_reference, withdrawalId, amountSen);
    if (!transferCheck.ok) return transferCheck;
    return { ok: true, providerEvent: null, needsTransferReversal: false };
  }
  let discoveredPayoutId: string | null = null;
  if (row.stripe_transfer_id && !row.stripe_payout_id && row.destination_provider_reference) {
    try {
      const existingPayouts = await stripe.payouts.list(
        { limit: 100 },
        { stripeAccount: row.destination_provider_reference },
      );
      const matchingPayout = existingPayouts.data.find(
        (item) => item.metadata?.withdrawal_id === withdrawalId,
      );
      if (matchingPayout && matchingPayout.status !== 'failed' && matchingPayout.status !== 'canceled') {
        return {
          ok: false,
          response: apiFail(
            'PROVIDER_FINALITY_REQUIRED',
            `Found Stripe payout "${matchingPayout.id}" (${matchingPayout.status}) for this withdrawal; reconcile that payout before returning funds.`,
            409,
          ),
        };
      }
      if (matchingPayout) {
        discoveredPayoutId = matchingPayout.id;
      }
      if (!matchingPayout && existingPayouts.has_more) {
        return {
          ok: false,
          response: apiFail(
            'PROVIDER_FINALITY_REQUIRED',
            'More than 100 Stripe payouts exist on this account; verify manually in Stripe before returning funds.',
            409,
          ),
        };
      }
    } catch (lookupError) {
      console.error('[admin-reconcile-payout] missing payout lookup failed:', lookupError);
      return {
        ok: false,
        response: apiFail('STRIPE_UNAVAILABLE', 'Unable to confirm whether Stripe created a payout for this transfer.', 503),
      };
    }
  }
  if (row.stripe_payout_id && payout?.status !== 'failed' && payout?.status !== 'canceled') {
    return {
      ok: false,
      response: apiFail('PROVIDER_FINALITY_REQUIRED', `Stripe payout is currently "${payout?.status ?? 'unknown'}" and cannot be marked failed yet.`, 409),
    };
  }
  const resolvedPayoutId = row.stripe_payout_id ?? discoveredPayoutId;
  const providerRef = resolvedPayoutId ?? row.stripe_transfer_id!;
  const needsTransferReversal = Boolean(row.stripe_transfer_id && !transfer?.reversed);
  return {
    ok: true,
    needsTransferReversal,
    stripeTransferId: row.stripe_transfer_id,
    stripePayoutId: resolvedPayoutId,
    providerEvent: {
      event_id: `reconcile:${providerRef}:failed:reversed`,
      provider_payout_id: providerRef,
      status: 'failed',
      failure_code: payout?.failure_code ?? 'reconciled_failed',
      failure_category: 'reconciled',
      failure_retryable: false,
      amount_sen: amountSen,
      currency: 'MYR',
      provider_occurred_at: new Date().toISOString(),
      verification_method: 'stripe_api_retrieve',
      ingestion_source: 'stripe_reconcile_api',
      transfer_reversed: Boolean(row.stripe_transfer_id),
    },
  };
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

  const sessionId = await withdrawalSessionId(authDb);
  if (!sessionId) {
    return apiFail('WITHDRAWAL_PASSKEY_REQUIRED', 'Enter your password and authenticator code again for this withdrawal', 403);
  }

  const db = createServiceClient();
  const payload = {
    outcome: parsed.data.outcome,
    note: validated.data.reason,
    reasonCategory: validated.data.reasonCategory,
  };
  const { data: proofOk, error: proofCheckError } = await db.rpc('verify_staff_withdrawal_proof', {
    p_withdrawal_id: withdrawalId,
    p_action: 'reconcile-payout',
    p_payload: payload,
    p_proof_id: parsed.data.proofId,
    p_actor_id: user.id,
    p_session_id: sessionId,
  });
  if (proofCheckError || proofOk !== true) {
    const message = proofCheckError?.message ?? 'proof_required';
    const proofFailure = withdrawalProofFailure(message);
    if (proofFailure) return proofFailure;
    if (message.includes('super_admin_required')) return apiFail('FORBIDDEN', 'Super Admin access required', 403);
    if (message.includes('withdrawal_not_authorizable')) {
      return apiFail('INVALID_STATE', 'This withdrawal cannot be reconciled in its current state. Refresh the page and try again.', 409);
    }
    console.error('[admin-reconcile-payout] proof precheck failed:', proofCheckError);
    return apiFail('AUTHORIZATION_UNAVAILABLE', 'Unable to verify reconciliation authorization', 503);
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

  const requestId = getRequestId(request);
  const finalityCheck = await ensureProviderFinalityBeforeStepUp({
    db,
    withdrawalId,
    outcome: parsed.data.outcome,
  });
  if (!finalityCheck.ok) {
    return finalityCheck.response;
  }

  let data: unknown;
  let error: { message?: string } | null = null;
  if (finalityCheck.needsTransferReversal) {
    // Consume the step-up proof and verify the locked row is still reconcilable BEFORE reversing in Stripe.
    const { error: authError } = await db.rpc('consume_reconcile_reversal_authorization', {
      p_withdrawal_id: withdrawalId,
      p_payload: payload,
      p_proof_id: parsed.data.proofId,
      p_actor_id: user.id,
      p_session_id: sessionId,
    });
    if (authError) {
      error = authError;
    } else {
      const reversed = await reverseConnectTransferForFailedPayout(
        finalityCheck.stripeTransferId ?? null,
        withdrawalId,
        finalityCheck.stripePayoutId ?? finalityCheck.stripeTransferId ?? withdrawalId,
        requestId,
      );
      if (!reversed) {
        return apiFail('TRANSFER_REVERSAL_FAILED', 'Unable to reverse the connected Stripe transfer before returning earnings.', 502);
      }
      const event = finalityCheck.providerEvent!;
      const { error: proofError } = await db.rpc('record_stripe_connect_payout_event', {
        p_withdrawal_id: withdrawalId,
        p_event_id: event.event_id,
        p_provider_payout_id: event.provider_payout_id,
        p_status: event.status,
        p_failure_code: event.failure_code,
        p_failure_category: event.failure_category,
        p_failure_retryable: event.failure_retryable,
        p_payload_sha256: null,
        p_amount_sen: event.amount_sen,
        p_currency: event.currency,
        p_provider_occurred_at: event.provider_occurred_at,
        p_verification_method: event.verification_method,
        p_ingestion_source: event.ingestion_source,
        p_transfer_reversed: event.transfer_reversed,
      });
      if (proofError) {
        console.error('[admin-reconcile-payout] post-reversal event write failed:', proofError);
        return apiFail(
          'RECONCILIATION_LOCKED',
          'Stripe transfer was reversed, but the event could not be recorded. Do not retry automatically; verify and complete reconciliation manually.',
          503,
          { retryable: false },
        );
      }
      const reconcileResult = await db.rpc('reconcile_stuck_withdrawal_payout', {
        p_withdrawal_id: withdrawalId,
        p_actor_id: user.id,
        p_outcome: parsed.data.outcome,
        p_note: validated.data.reason,
        p_ip: requestIp(request),
        p_reason_category: validated.data.reasonCategory,
      });
      data = reconcileResult.data;
      error = reconcileResult.error;
    }
  } else {
    const atomicResult = await db.rpc('atomic_reconcile_withdrawal_payout', {
      p_withdrawal_id: withdrawalId,
      p_payload: payload,
      p_proof_id: parsed.data.proofId,
      p_ip: requestIp(request),
      p_actor_id: user.id,
      p_session_id: sessionId,
      p_provider_event: finalityCheck.providerEvent,
    });
    data = atomicResult.data;
    error = atomicResult.error;
  }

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
    if (message.includes('reconcile_claim_too_recent')) {
      return apiFail(
        'INVALID_STATE',
        'A payout execution attempt started recently. Wait 15 minutes before manually reconciling this withdrawal.',
        409,
      );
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
