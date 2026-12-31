import { isValidCronAuth } from '@/lib/auth/cron-auth';
import { createServiceClient } from '@/lib/supabase/service';
import { apiFail, apiOk, databaseUuidSchema } from '@/lib/validation/schemas';
import {
  isPlatformTransferForWithdrawal,
  queueTakenBackPayout,
  retrieveStripeConnectSnapshot,
  reverseConnectTransferForFailedPayout,
} from '@/lib/payouts/connect-reversal';
import { normalizeProviderFailure } from '@/lib/payouts/failures';
import { enqueueWithdrawalEmail } from '@/lib/email/events';
import { notifyApprovedVendorsForWithdrawal } from '@/lib/payouts/notify-vendor';
import { log } from '@/lib/log';
import { getRequestId } from '@/lib/request-id';

export const dynamic = 'force-dynamic';

type ClaimedConnectWithdrawal = {
  id: string;
  userId: string;
  amountSen: number;
  stripeTransferId: string | null;
  stripePayoutId: string;
  stripeAccountId: string | null;
};

type ClaimedRecoveryEvent = {
  id: string;
  kind?: string | null;
  providerEventId: string;
  providerPayoutId: string | null;
  stripeTransferId: string | null;
  stripeAccountId: string | null;
  withdrawalId: string | null;
  amountSen: number | null;
  currency: string | null;
  details: { metadataWithdrawalId?: string | null; status?: string | null; amountReversed?: number | null } | null;
};

function configuredInteger(name: string, fallback: number, maximum: number): number | null {
  const raw = process.env[name];
  if (raw === undefined) return fallback;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value > 0 && value <= maximum ? value : null;
}

async function settleConnectWithdrawalByPayout(
  db: ReturnType<typeof createServiceClient>,
  candidate: ClaimedConnectWithdrawal,
  requestId: string,
): Promise<'paid' | 'failed' | 'pending' | 'error'> {
  const snapshot = await retrieveStripeConnectSnapshot({
    withdrawalId: candidate.id,
    amountSen: candidate.amountSen,
    stripeAccountId: candidate.stripeAccountId,
    stripeTransferId: candidate.stripeTransferId,
    stripePayoutId: candidate.stripePayoutId,
  });
  if (!snapshot.ok || !snapshot.payout) {
    return snapshot.ok ? 'pending' : 'error';
  }

  const payout = snapshot.payout;
  const occurredAt = typeof payout.arrival_date === 'number'
    // arrival_date is when the bank should receive it, which can be days ahead.
    ? new Date(Math.min(payout.arrival_date * 1000, Date.now())).toISOString()
    : new Date().toISOString();

  if (payout.status === 'paid' && snapshot.hasReversal) {
    const queued = await queueTakenBackPayout(db, {
      withdrawalId: candidate.id,
      payoutId: payout.id,
      amountSen: candidate.amountSen,
      stripeAccountId: candidate.stripeAccountId,
      transfer: snapshot.transfer,
    });
    return queued ? 'pending' : 'error';
  }

  if (payout.status === 'paid') {
    const { error: completeError } = await db.rpc('complete_withdrawal_payout', {
      p_withdrawal_id: candidate.id,
      p_payout_id: payout.id,
      p_status: 'paid',
    });
    if (completeError) {
      log('error', '[reconcile-connect-payouts] complete_withdrawal_payout paid failed', {
        requestId,
        withdrawalId: candidate.id,
        error: completeError.message,
      });
      return 'error';
    }
    const { error: proofError } = await db.rpc('record_stripe_connect_payout_event', {
      p_withdrawal_id: candidate.id,
      p_event_id: `cron:${payout.id}:paid`,
      p_provider_payout_id: payout.id,
      p_status: 'paid',
      p_failure_code: null,
      p_failure_category: null,
      p_failure_retryable: false,
      p_payload_sha256: null,
      p_amount_sen: candidate.amountSen,
      p_currency: 'MYR',
      p_provider_occurred_at: occurredAt,
      p_verification_method: 'stripe_api_retrieve',
      p_ingestion_source: 'stripe_connect_cron',
      p_transfer_reversed: false,
    });
    if (proofError) {
      log('error', '[reconcile-connect-payouts] record paid proof failed', {
        requestId,
        withdrawalId: candidate.id,
        error: proofError.message,
      });
      return 'error';
    }
    const notified = await notifyApprovedVendorsForWithdrawal({
      db,
      userId: candidate.userId,
      eventKeyPrefix: `vendor:payout:cron:paid:${payout.id}`,
      type: 'vendor_payout_paid',
      title: 'Vendor payout completed',
      body: 'Your approved payout has been sent to your connected account.',
      reference: 'Payout completed',
      amountRm: candidate.amountSen / 100,
      status: 'paid',
      logTag: 'reconcile-connect-payouts',
    });
    // A shop owner already gets the shop notice and its mail.
    if (notified === 0) {
      await enqueueWithdrawalEmail({
        withdrawalId: candidate.id,
        userId: candidate.userId,
        eventType: 'withdrawal_paid',
        amountRm: candidate.amountSen / 100,
      }).catch((err) => log('error', '[reconcile-connect-payouts] paid email failed', { requestId, error: String(err) }));
    }
    return 'paid';
  }

  if (payout.status !== 'failed' && payout.status !== 'canceled') {
    return 'pending';
  }

  const reversed = await reverseConnectTransferForFailedPayout(
    candidate.stripeTransferId,
    candidate.id,
    payout.id,
    requestId,
  );
  if (!reversed) return 'error';

  const { error: failCompleteError } = await db.rpc('complete_withdrawal_payout', {
    p_withdrawal_id: candidate.id,
    p_payout_id: payout.id,
    p_status: 'failed',
  });
  if (failCompleteError) {
    log('error', '[reconcile-connect-payouts] complete_withdrawal_payout failed error', {
      requestId,
      withdrawalId: candidate.id,
      error: failCompleteError.message,
    });
    return 'error';
  }

  const failure = normalizeProviderFailure({
    provider: 'stripe_connect',
    code: payout.failure_code ?? (payout.status === 'canceled' ? 'payout_canceled' : undefined),
    message: payout.failure_message ?? (payout.status === 'canceled' ? 'Stripe Connect payout was canceled.' : undefined),
  });
  const { error: failureError } = await db.rpc('record_withdrawal_payout_failure', {
    p_withdrawal_id: candidate.id,
    p_provider: 'stripe_connect',
    p_provider_event_id: payout.id,
    p_failure_code: failure.code,
    p_failure_message: failure.message,
    p_failure_category: failure.category,
    p_retryable: failure.retryable,
  });
  if (failureError) {
    log('error', '[reconcile-connect-payouts] record_withdrawal_payout_failure failed', {
      requestId,
      withdrawalId: candidate.id,
      error: failureError.message,
    });
    return 'error';
  }

  const { error: proofError } = await db.rpc('record_stripe_connect_payout_event', {
    p_withdrawal_id: candidate.id,
    p_event_id: `cron:${payout.id}:failed`,
    p_provider_payout_id: payout.id,
    p_status: 'failed',
    p_failure_code: failure.code,
    p_failure_category: failure.category,
    p_failure_retryable: failure.retryable,
    p_payload_sha256: null,
    p_amount_sen: candidate.amountSen,
    p_currency: 'MYR',
    p_provider_occurred_at: occurredAt,
    p_verification_method: 'stripe_api_retrieve',
    p_ingestion_source: 'stripe_connect_cron',
    p_transfer_reversed: Boolean(candidate.stripeTransferId),
  });
  if (proofError) {
    log('error', '[reconcile-connect-payouts] record failed proof failed', {
      requestId,
      withdrawalId: candidate.id,
      error: proofError.message,
    });
    return 'error';
  }

  const notified = await notifyApprovedVendorsForWithdrawal({
    db,
    userId: candidate.userId,
    eventKeyPrefix: `vendor:payout:cron:failed:${payout.id}`,
    type: 'vendor_payout_failed',
    title: 'Vendor payout failed',
    body: 'Your payout could not be completed. Please review your connected account.',
    reference: 'Payout failed',
    amountRm: candidate.amountSen / 100,
    status: 'failed',
    logTag: 'reconcile-connect-payouts',
  });
  // A shop owner already gets the shop notice and its mail.
  if (notified === 0) {
    await enqueueWithdrawalEmail({
      withdrawalId: candidate.id,
      userId: candidate.userId,
      eventType: 'withdrawal_failed',
      amountRm: candidate.amountSen / 100,
    }).catch((err) => log('error', '[reconcile-connect-payouts] failed email failed', { requestId, error: String(err) }));
  }
  return 'failed';
}

export async function GET(request: Request) {
  return POST(new Request(request.url, { method: 'POST', headers: request.headers }));
}

export async function POST(request: Request) {
  const requestId = getRequestId(request);
  if (!isValidCronAuth(request.headers.get('authorization'), process.env.CRON_SECRET)) {
    return apiFail('UNAUTHORIZED', 'Unauthorized', 401);
  }

  const batch = configuredInteger('CONNECT_PAYOUT_RECONCILE_BATCH_SIZE', 10, 25);
  const lease = configuredInteger('CONNECT_PAYOUT_RECONCILE_LEASE_SECONDS', 300, 1800);
  if (!batch || !lease) {
    return apiFail('RECONCILIATION_DISABLED', 'Connect payout reconciliation is not configured', 503);
  }

  const db = createServiceClient();
  const { data, error } = await db.rpc('claim_connect_payout_reconciliation', {
    p_limit: batch,
    p_lease_seconds: lease,
  });
  if (error || !data) {
    log('error', '[reconcile-connect-payouts] claim failed', { requestId, error: error?.message ?? 'empty' });
    return apiFail('RECONCILIATION_UNAVAILABLE', 'Connect payout reconciliation could not start', 503);
  }

  const payload = data as {
    withdrawals?: ClaimedConnectWithdrawal[];
    recoveryEvents?: ClaimedRecoveryEvent[];
  };
  let settledPaid = 0;
  let settledFailed = 0;
  let pending = 0;
  let failed = 0;
  let recoveryResolved = 0;
  let transferReversalsFlagged = 0;

  for (const candidate of payload.withdrawals ?? []) {
    const outcome = await settleConnectWithdrawalByPayout(db, candidate, requestId);
    if (outcome === 'paid') settledPaid += 1;
    else if (outcome === 'failed') settledFailed += 1;
    else if (outcome === 'pending') pending += 1;
    else failed += 1;
  }

  for (const recovery of payload.recoveryEvents ?? []) {
    if (recovery.kind === 'paid_transfer_reversed' || recovery.kind === 'transfer_reversed') {
      transferReversalsFlagged += 1;
      log('error', '[reconcile-connect-payouts] external transfer reversal requires manual review', {
        requestId,
        queueId: recovery.id,
        kind: recovery.kind,
        withdrawalId: recovery.withdrawalId,
        transferId: recovery.stripeTransferId,
        amountSen: recovery.amountSen,
        amountReversed: recovery.details?.amountReversed ?? null,
      });
      continue;
    }
    const hintId = recovery.withdrawalId ?? recovery.details?.metadataWithdrawalId ?? null;
    if (!recovery.providerPayoutId || typeof hintId !== 'string' || !databaseUuidSchema.safeParse(hintId).success) {
      continue;
    }
    const { data: rowData, error: rowErr } = await db
      .from('withdrawal_requests')
      .select('id, user_id, amount, status, stripe_transfer_id, stripe_payout_id, destination_provider_reference')
      .eq('id', hintId)
      .maybeSingle();
    if (rowErr || !rowData) continue;

    const row = rowData as {
      id: string;
      user_id: string;
      amount: number | string;
      status: string;
      stripe_transfer_id: string | null;
      stripe_payout_id: string | null;
      destination_provider_reference: string | null;
    };
    const rowAmountSen = Math.round(Number(row.amount) * 100);
    if (typeof recovery.amountSen === 'number' && recovery.amountSen !== rowAmountSen) continue;
    if (recovery.stripeAccountId && row.destination_provider_reference && recovery.stripeAccountId !== row.destination_provider_reference) continue;

    // A row without a stored payout id needs a confirmed transfer, whatever its status.
    if (!row.stripe_payout_id && !(await isPlatformTransferForWithdrawal({
      withdrawalId: row.id,
      amountSen: rowAmountSen,
      stripeAccountId: row.destination_provider_reference,
      stripeTransferId: row.stripe_transfer_id,
    }))) continue;

    if (!row.stripe_payout_id && ['approved', 'processing'].includes(row.status)) {
      const { data: attached, error: attachError } = await db.rpc('attach_missing_stripe_connect_payout_id', {
        p_withdrawal_id: row.id,
        p_payout_id: recovery.providerPayoutId,
        p_transfer_id: row.stripe_transfer_id,
      });
      if (attachError) {
        failed += 1;
        continue;
      }
      // False: another process stored a payout id first. The next run reads the current row.
      if (!attached) continue;
    } else if (row.stripe_payout_id && row.stripe_payout_id !== recovery.providerPayoutId) {
      continue;
    }

    const settleOutcome = await settleConnectWithdrawalByPayout(
      db,
      {
        id: row.id,
        userId: row.user_id,
        amountSen: rowAmountSen,
        stripeTransferId: row.stripe_transfer_id,
        stripePayoutId: recovery.providerPayoutId,
        stripeAccountId: row.destination_provider_reference ?? recovery.stripeAccountId,
      },
      requestId,
    );
    if (settleOutcome === 'paid' || settleOutcome === 'failed') {
      const { error: resolveError } = await db.rpc('resolve_connect_payout_recovery_event', {
        p_queue_id: recovery.id,
        p_withdrawal_id: row.id,
        p_note: `Settled as ${settleOutcome} by reconcile-connect-payouts cron`,
      });
      if (resolveError) {
        failed += 1;
      } else {
        recoveryResolved += 1;
        if (settleOutcome === 'paid') settledPaid += 1;
        else settledFailed += 1;
      }
    } else if (settleOutcome === 'error') {
      failed += 1;
    } else {
      pending += 1;
    }
  }

  return apiOk({
    settledPaid,
    settledFailed,
    pending,
    failed,
    recoveryResolved,
    ...(transferReversalsFlagged > 0 ? { transferReversalsFlagged } : {}),
  });
}
