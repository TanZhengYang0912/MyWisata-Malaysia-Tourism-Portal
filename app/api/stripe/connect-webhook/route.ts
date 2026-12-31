import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import { headers } from 'next/headers';
import { stripe } from '@/lib/stripe';
import { isStripeLiveDeployment } from '@/lib/stripe/live-mode';
import type Stripe from 'stripe';
import { createServiceClient } from '@/lib/supabase/service';
import { enqueueUserTransactionEmail, enqueueWithdrawalEmail } from '@/lib/email/events';
import { emitVendorNotification } from '@/lib/vendor-notifications/emit';
import { notifyApprovedVendorsForWithdrawal } from '@/lib/payouts/notify-vendor';
import {
  isPlatformTransferForWithdrawal,
  queueTakenBackPayout,
  retrieveStripeConnectSnapshot,
  reverseConnectTransferForFailedPayout,
} from '@/lib/payouts/connect-reversal';
import { normalizeProviderFailure } from '@/lib/payouts/failures';
import { log } from '@/lib/log';
import { getRequestId } from '@/lib/request-id';
import { readBoundedText, RequestBodyError } from '@/lib/validation/request-body';
import { databaseUuidSchema } from '@/lib/validation/schemas';

export const dynamic = 'force-dynamic';

type ConnectWithdrawalRow = {
  id: string;
  user_id: string;
  amount: number | string;
  status?: string | null;
  stripe_transfer_id?: string | null;
  stripe_payout_id?: string | null;
  destination_provider_reference?: string | null;
};

type ResolveConnectWithdrawalResult =
  | { status: 'found'; row: ConnectWithdrawalRow }
  | { status: 'queued' }
  | { status: 'error'; response: NextResponse };

async function resolveConnectWithdrawalForPayout(
  db: ReturnType<typeof createServiceClient>,
  event: Stripe.Event,
  payout: Stripe.Payout,
  payloadSha256: string,
  requestId: string,
): Promise<ResolveConnectWithdrawalResult> {
  const { data: byPayout, error: lookupError } = await db
    .from('withdrawal_requests')
    .select('id, user_id, amount, status, stripe_transfer_id, stripe_payout_id, destination_provider_reference')
    .eq('stripe_payout_id', payout.id)
    .maybeSingle();

  if (lookupError) {
    log('error', '[connect-webhook] withdrawal lookup failed', { requestId, error: lookupError.message });
    return { status: 'error', response: NextResponse.json({ error: 'Withdrawal lookup unavailable', requestId }, { status: 500 }) };
  }

  if (byPayout) {
    return { status: 'found', row: byPayout as ConnectWithdrawalRow };
  }

  const metadataWithdrawalId = payout.metadata?.withdrawal_id;
  if (typeof metadataWithdrawalId === 'string' && databaseUuidSchema.safeParse(metadataWithdrawalId).success) {
    const { data: byMetadata, error: metaLookupError } = await db
      .from('withdrawal_requests')
      .select('id, user_id, amount, status, stripe_transfer_id, stripe_payout_id, destination_provider_reference')
      .eq('id', metadataWithdrawalId)
      .maybeSingle();

    if (metaLookupError) {
      log('error', '[connect-webhook] metadata withdrawal lookup failed', { requestId, withdrawalId: metadataWithdrawalId, error: metaLookupError.message });
      return { status: 'error', response: NextResponse.json({ error: 'Withdrawal lookup unavailable', requestId }, { status: 500 }) };
    }

    const metaRow = byMetadata as ConnectWithdrawalRow | null;
    if (
      metaRow
      && !metaRow.stripe_payout_id
      && ['approved', 'processing'].includes(metaRow.status ?? '')
      && validateConnectPayoutMatch(event, payout, metaRow)
      && await isPlatformTransferForWithdrawal({
        withdrawalId: metaRow.id,
        amountSen: Math.round(Number(metaRow.amount) * 100),
        stripeAccountId: metaRow.destination_provider_reference ?? null,
        stripeTransferId: metaRow.stripe_transfer_id ?? null,
      })
    ) {
      const { data: attached, error: attachError } = await db.rpc('attach_missing_stripe_connect_payout_id', {
        p_withdrawal_id: metaRow.id,
        p_payout_id: payout.id,
        p_transfer_id: null,
      });
      if (attachError) {
        log('error', '[connect-webhook] attach missing payout id failed', { requestId, withdrawalId: metaRow.id, payoutId: payout.id, error: attachError.message });
        return { status: 'error', response: NextResponse.json({ error: 'Failed to attach payout identifier', requestId }, { status: 500 }) };
      }
      // False: another process stored a payout id first. Queue it instead of settling on a stale row.
      if (attached) return { status: 'found', row: { ...metaRow, stripe_payout_id: payout.id } };
    }
  }

  const { error: queueError } = await db.rpc('enqueue_connect_payout_recovery_event', {
    p_kind: 'unmatched_payout_event',
    p_provider_event_id: event.id ?? payout.id,
    p_provider_payout_id: payout.id,
    p_stripe_transfer_id: null,
    p_stripe_account_id: event.account ?? null,
    p_withdrawal_id: null,
    p_amount_sen: typeof payout.amount === 'number' ? payout.amount : null,
    p_currency: typeof payout.currency === 'string' ? payout.currency.toUpperCase() : null,
    p_payload_sha256: payloadSha256,
    p_details: {
      eventType: event.type,
      metadataWithdrawalId: typeof metadataWithdrawalId === 'string' ? metadataWithdrawalId : null,
    },
  });
  if (queueError) {
    log('error', '[connect-webhook] unmatched payout queue failed', { requestId, payoutId: payout.id, error: queueError.message });
    return { status: 'error', response: NextResponse.json({ error: 'Failed to queue unmatched payout event', requestId }, { status: 500 }) };
  }
  return { status: 'queued' };
}

async function approvedVendorIds(db: ReturnType<typeof createServiceClient>, ownerId: string, requestId: string): Promise<string[]> {
  try {
    const { data, error } = await db.from('vendors').select('id').eq('owner_id', ownerId).eq('status', 'approved');
    if (error) {
      log('error', '[connect-webhook] vendor lookup failed', { requestId, error: error.message });
      return [];
    }
    return (data ?? []).map((vendor: { id: string }) => vendor.id);
  } catch (error) {
    log('error', '[connect-webhook] vendor lookup failed', { requestId, error: error instanceof Error ? error.message : String(error) });
    return [];
  }
}

function validateConnectPayoutMatch(event: Stripe.Event, payout: Stripe.Payout, withdrawal: ConnectWithdrawalRow): boolean {
  const expectedAmountSen = Math.round(Number(withdrawal.amount) * 100);
  if (typeof payout.amount !== 'number' || payout.amount !== expectedAmountSen) return false;
  if (typeof payout.currency !== 'string' || payout.currency.toLowerCase() !== 'myr') return false;
  if (withdrawal.destination_provider_reference && event.account !== withdrawal.destination_provider_reference) {
    return false;
  }
  return true;
}

const MAX_CONNECT_WEBHOOK_BYTES = 1_048_576;

export async function POST(req: Request) {
  const requestId = getRequestId(req);
  let body: string;
  try {
    body = await readBoundedText(req, MAX_CONNECT_WEBHOOK_BYTES);
  } catch (err) {
    if (err instanceof RequestBodyError && err.code === 'too_large') {
      return NextResponse.json({ error: 'Webhook payload too large' }, { status: 413 });
    }
    return NextResponse.json({ error: 'Invalid webhook payload' }, { status: 400 });
  }
  const headersList = await headers();
  const sig    = headersList.get('stripe-signature');
  const secret = process.env.STRIPE_CONNECT_WEBHOOK_SECRET;

  if (!sig || !secret) {
    return NextResponse.json(
      { error: 'Missing stripe-signature or STRIPE_CONNECT_WEBHOOK_SECRET' },
      { status: 400 },
    );
  }

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(body, sig, secret);
  } catch (err) {
    return NextResponse.json(
      { error: `Webhook signature failed: ${(err as Error).message}` },
      { status: 400 },
    );
  }

  if (Boolean(event.livemode) !== isStripeLiveDeployment()) {
    log('error', '[connect-webhook] livemode mismatch', { requestId, eventId: event.id, eventType: event.type });
    return NextResponse.json({ error: 'Connect webhook livemode mismatch', requestId }, { status: 409 });
  }

  const db = createServiceClient();
  const payloadSha256 = createHash('sha256').update(body).digest('hex');

  if (event.type === 'payout.paid') {
    const payout = event.data.object as Stripe.Payout;
    const resolved = await resolveConnectWithdrawalForPayout(db, event, payout, payloadSha256, requestId);
    if (resolved.status === 'error') return resolved.response;
    if (resolved.status === 'queued') return NextResponse.json({ received: true, queuedForRecovery: true });
    const row = resolved.row;
    if (!validateConnectPayoutMatch(event, payout, row)) {
      log('error', '[connect-webhook] payout.paid mismatch', { requestId, withdrawalId: row.id, payoutId: payout.id });
      return NextResponse.json({ error: 'Payout details mismatch', requestId }, { status: 409 });
    }
    // The signed event proves the payout; only the transfer can have changed since. A withdrawal
    // that is already paid is covered by `transfer.reversed` below.
    if (row.status !== 'paid') {
      const amountSen = Math.round(Number(row.amount) * 100);
      const stripeAccountId = row.destination_provider_reference ?? event.account ?? null;
      const snapshot = await retrieveStripeConnectSnapshot({
        withdrawalId: row.id,
        amountSen,
        stripeAccountId,
        stripeTransferId: row.stripe_transfer_id ?? null,
        stripePayoutId: null,
      });
      if (!snapshot.ok) {
        return NextResponse.json({ error: 'Unable to verify the transfer', requestId }, { status: 500 });
      }
      if (snapshot.hasReversal) {
        const queued = await queueTakenBackPayout(db, {
          withdrawalId: row.id, payoutId: payout.id, amountSen, stripeAccountId, transfer: snapshot.transfer,
        });
        return queued
          ? NextResponse.json({ received: true, queuedForRecovery: true })
          : NextResponse.json({ error: 'Failed to queue the payout for review', requestId }, { status: 500 });
      }
    }
    const { error } = await db.rpc('complete_withdrawal_payout', {
      p_withdrawal_id: row.id,
      p_payout_id: payout.id,
      p_status: 'paid',
    });
    if (error) {
      log('error', '[connect-webhook] complete_withdrawal_payout paid', { requestId, error: error.message });
      return NextResponse.json({ error: 'Failed to complete withdrawal', requestId }, { status: 500 });
    }
    const occurredAt = typeof event.created === 'number'
      ? new Date(event.created * 1000).toISOString()
      : new Date().toISOString();
    const { error: proofError } = await db.rpc('record_stripe_connect_payout_event', {
      p_withdrawal_id: row.id,
      p_event_id: event.id ?? payout.id,
      p_provider_payout_id: payout.id,
      p_status: 'paid',
      p_failure_code: null,
      p_failure_category: null,
      p_failure_retryable: false,
      p_payload_sha256: payloadSha256,
      p_amount_sen: Math.round(Number(row.amount) * 100),
      p_currency: 'MYR',
      p_provider_occurred_at: occurredAt,
    });
    if (proofError) {
      log('error', '[connect-webhook] record_stripe_connect_payout_event paid failed', {
        requestId,
        withdrawalId: row.id,
        error: proofError.message,
      });
      return NextResponse.json({ error: 'Failed to record payout settlement proof', requestId }, { status: 500 });
    }
    const notifiedVendors = await notifyApprovedVendorsForWithdrawal({
      db,
      userId: row.user_id,
      eventKeyPrefix: `vendor:payout:paid:${payout.id}`,
      type: 'vendor_payout_paid',
      title: 'Vendor payout completed',
      body: 'Your approved payout has been sent to your connected account.',
      reference: 'Payout completed',
      amountRm: Number(row.amount),
      status: 'paid',
      logTag: 'connect-webhook',
    });
    if (notifiedVendors === 0) {
      try {
        await enqueueWithdrawalEmail({
          withdrawalId: row.id,
          userId: row.user_id,
          eventType: 'withdrawal_paid',
          amountRm: Number(row.amount),
        });
      } catch (emailError) {
        log('error', '[connect-webhook] paid email enqueue failed', { requestId, error: emailError instanceof Error ? emailError.message : String(emailError) });
      }
    }
  }

  if (event.type === 'payout.failed' || event.type === 'payout.canceled') {
    const payout = event.data.object as Stripe.Payout;
    const resolved = await resolveConnectWithdrawalForPayout(db, event, payout, payloadSha256, requestId);
    if (resolved.status === 'error') return resolved.response;
    if (resolved.status === 'queued') return NextResponse.json({ received: true, queuedForRecovery: true });
    const row = resolved.row;
    if (!validateConnectPayoutMatch(event, payout, row)) {
      log('error', '[connect-webhook] payout.failed mismatch', { requestId, withdrawalId: row.id, payoutId: payout.id });
      return NextResponse.json({ error: 'Payout details mismatch', requestId }, { status: 409 });
    }
    if (row.status === 'paid') {
      log('error', '[connect-webhook] out-of-order payout failure for already-paid withdrawal', {
        requestId,
        withdrawalId: row.id,
        payoutId: payout.id,
        eventType: event.type,
      });
      const { error: queueError } = await db.rpc('enqueue_connect_payout_recovery_event', {
        p_kind: 'paid_transfer_reversed',
        p_provider_event_id: event.id ?? `out-of-order:${payout.id}`,
        p_provider_payout_id: payout.id,
        p_stripe_transfer_id: row.stripe_transfer_id ?? null,
        p_stripe_account_id: row.destination_provider_reference ?? event.account ?? null,
        p_withdrawal_id: row.id,
        p_amount_sen: Math.round(Number(row.amount) * 100),
        p_currency: 'MYR',
        p_payload_sha256: payloadSha256,
        p_details: { reason: 'out_of_order_payout_failure_after_paid', eventType: event.type },
      });
      if (queueError) {
        return NextResponse.json({ error: 'Failed to queue out-of-order payout failure', requestId }, { status: 500 });
      }
      return NextResponse.json({ received: true, queuedForRecovery: true });
    }
    const reversed = await reverseConnectTransferForFailedPayout(row.stripe_transfer_id, row.id, payout.id, requestId);
    if (!reversed) {
      return NextResponse.json({ error: 'Unable to reverse connected transfer safely', requestId }, { status: 500 });
    }
    const { error } = await db.rpc('complete_withdrawal_payout', {
      p_withdrawal_id: row.id,
      p_payout_id: payout.id,
      p_status: 'failed',
    });
    if (error) {
      log('error', '[connect-webhook] complete_withdrawal_payout failed', { requestId, error: error.message });
      return NextResponse.json({ error: 'Failed to handle payout failure', requestId }, { status: 500 });
    }
    const failure = normalizeProviderFailure({
      provider: 'stripe_connect',
      code: payout.failure_code ?? (event.type === 'payout.canceled' ? 'payout_canceled' : undefined),
      message: payout.failure_message ?? (event.type === 'payout.canceled' ? 'Stripe Connect payout was canceled.' : undefined),
    });
    const { error: failureRecordError } = await db.rpc('record_withdrawal_payout_failure', {
      p_withdrawal_id: row.id,
      p_provider: 'stripe_connect',
      p_provider_event_id: payout.id,
      p_failure_code: failure.code,
      p_failure_message: failure.message,
      p_failure_category: failure.category,
      p_retryable: failure.retryable,
    });
    if (failureRecordError) {
      log('error', '[connect-webhook] record_withdrawal_payout_failure', { requestId, error: failureRecordError.message });
      return NextResponse.json({ error: 'Failed to record payout failure details', requestId }, { status: 500 });
    }
    const occurredAt = typeof event.created === 'number'
      ? new Date(event.created * 1000).toISOString()
      : new Date().toISOString();
    const { error: proofError } = await db.rpc('record_stripe_connect_payout_event', {
      p_withdrawal_id: row.id,
      p_event_id: event.id ?? payout.id,
      p_provider_payout_id: payout.id,
      p_status: 'failed',
      p_failure_code: failure.code,
      p_failure_category: failure.category,
      p_failure_retryable: failure.retryable,
      p_payload_sha256: payloadSha256,
      p_amount_sen: Math.round(Number(row.amount) * 100),
      p_currency: 'MYR',
      p_provider_occurred_at: occurredAt,
      p_transfer_reversed: Boolean(row.stripe_transfer_id),
    });
    if (proofError) {
      log('error', '[connect-webhook] record_stripe_connect_payout_event failed error', {
        requestId,
        withdrawalId: row.id,
        error: proofError.message,
      });
      return NextResponse.json({ error: 'Failed to record payout settlement proof', requestId }, { status: 500 });
    }
    const notifiedVendors = await notifyApprovedVendorsForWithdrawal({
      db,
      userId: row.user_id,
      eventKeyPrefix: `vendor:payout:failed:${payout.id}`,
      type: 'vendor_payout_failed',
      title: 'Vendor payout failed',
      body: 'Your payout could not be completed. Please review your connected account.',
      reference: 'Payout failed',
      amountRm: Number(row.amount),
      status: 'failed',
      logTag: 'connect-webhook',
    });
    if (notifiedVendors === 0) {
      try {
        await enqueueWithdrawalEmail({
          withdrawalId: row.id,
          userId: row.user_id,
          eventType: 'withdrawal_failed',
          amountRm: Number(row.amount),
        });
      } catch (emailError) {
        log('error', '[connect-webhook] failed email enqueue failed', { requestId, error: emailError instanceof Error ? emailError.message : String(emailError) });
      }
    }
  }

  if (event.type === 'transfer.reversed') {
    const transfer = event.data.object as Stripe.Transfer;
    const { data: withdrawal, error: transferLookupError } = await db.from('withdrawal_requests')
      .select('id, status')
      .eq('stripe_transfer_id', transfer.id)
      .maybeSingle();
    if (transferLookupError) {
      log('error', '[connect-webhook] transfer lookup failed', { requestId, error: transferLookupError.message });
      return NextResponse.json({ error: 'Transfer lookup unavailable', requestId }, { status: 500 });
    }
    if (withdrawal && ['approved', 'processing', 'paid'].includes(withdrawal.status ?? '')) {
      // DB queue CHECK allows only ('unmatched_payout_event', 'paid_transfer_reversed'); preserve exact status in details.
      const recoveryKind = 'paid_transfer_reversed';
      log('error', '[connect-webhook] withdrawal transfer was reversed externally', {
        requestId,
        withdrawalId: withdrawal.id,
        transferId: transfer.id,
        status: withdrawal.status,
      });
      const { error: reversalQueueError } = await db.rpc('enqueue_connect_payout_recovery_event', {
        p_kind: recoveryKind,
        p_provider_event_id: event.id ?? transfer.id,
        p_provider_payout_id: null,
        p_stripe_transfer_id: transfer.id,
        p_stripe_account_id: event.account ?? null,
        p_withdrawal_id: withdrawal.id,
        p_amount_sen: typeof transfer.amount === 'number' ? transfer.amount : null,
        p_currency: typeof transfer.currency === 'string' ? transfer.currency.toUpperCase() : null,
        p_payload_sha256: payloadSha256,
        p_details: {
          status: withdrawal.status,
          reversed: transfer.reversed,
          amountReversed: transfer.amount_reversed ?? null,
        },
      });
      if (reversalQueueError) {
        log('error', '[connect-webhook] enqueue transfer reversal failed', { requestId, withdrawalId: withdrawal.id, error: reversalQueueError.message });
        return NextResponse.json({ error: 'Failed to queue transfer reversal', requestId }, { status: 500 });
      }
    }
  }

  if (event.type === 'account.updated') {
    const account = event.data.object as Stripe.Account;
    const { data: userRow, error: userLookupError } = await db.from('users')
      .select('id,stripe_payouts_enabled')
      .eq('stripe_connect_account_id', account.id)
      .maybeSingle();
    if (userLookupError) {
      log('error', '[connect-webhook] account lookup failed', { requestId, error: userLookupError.message });
      return NextResponse.json({ error: 'Account lookup unavailable', requestId }, { status: 500 });
    }
    const previousPayoutsEnabled = userRow && typeof userRow.stripe_payouts_enabled === 'boolean'
      ? userRow.stripe_payouts_enabled
      : null;
    const payoutsEnabled = account.payouts_enabled ?? false;
    // Persist the idempotent user notification before flipping stripe_payouts_enabled
    // so a transient notification DB error triggers a Stripe retry without losing the alert.
    if (userRow && previousPayoutsEnabled !== payoutsEnabled) {
      const eventType = payoutsEnabled ? 'payout_account_connected' : 'payout_account_disconnected';
      const title = payoutsEnabled ? 'Payout account connected' : 'Payout account needs attention';
      const bodyText = payoutsEnabled
        ? 'Your payout account is connected and eligible to receive approved withdrawals.'
        : 'Your payout account is no longer eligible to receive payouts. Please review your Stripe account status.';
      const { error: noticeError } = await db.from('notifications').upsert({
        user_id: userRow.id,
        type: eventType,
        title,
        body: bodyText,
        link: '/customer/wallet',
        event_key: `payout-account:${account.id}:${event.id}`,
        category: 'wallet',
        metadata: { payout_account_status: payoutsEnabled ? 'connected' : 'disconnected' },
      }, { onConflict: 'event_key' });
      if (noticeError) {
        log('error', '[connect-webhook] payout account notification failed', { requestId, error: noticeError.message });
        return NextResponse.json({ error: 'Failed to persist payout account notification', requestId }, { status: 500 });
      }
    }
    const { error } = await db.rpc('update_connect_status', {
      p_connect_account_id: account.id,
      p_payouts_enabled: payoutsEnabled,
    });
    if (error) {
      log('error', '[connect-webhook] update_connect_status', { requestId, error: error.message });
      return NextResponse.json({ error: 'Failed to update connect account status', requestId }, { status: 500 });
    } else if (userRow && previousPayoutsEnabled !== payoutsEnabled) {
      const eventType = payoutsEnabled ? 'payout_account_connected' : 'payout_account_disconnected';
      const title = payoutsEnabled ? 'Payout account connected' : 'Payout account needs attention';
      const bodyText = payoutsEnabled
        ? 'Your payout account is connected and eligible to receive approved withdrawals.'
        : 'Your payout account is no longer eligible to receive payouts. Please review your Stripe account status.';
      const vendorIds = await approvedVendorIds(db, userRow.id, requestId);
      const vendorResults = await Promise.allSettled(vendorIds.map((vendorId) => emitVendorNotification({
        eventKey: `vendor:payout-account:${account.id}:${event.id}:${vendorId}`,
        vendorId,
        audience: 'owner',
        category: 'vendor_wallet',
        type: eventType,
        title,
        body: bodyText,
        link: '/vendor/wallet',
        email: true,
        reference: null,
        metadata: { status: payoutsEnabled ? 'connected' : 'disconnected' },
        serviceDb: db,
      })));
      let vendorNotified = 0;
      for (const outcome of vendorResults) {
        if (outcome.status === 'fulfilled') {
          vendorNotified += 1;
        } else {
          log('error', '[vendor-notifications] payout account event failed', {
            requestId,
            error: outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason),
          });
        }
      }
      if (vendorNotified === 0) {
        try {
          await enqueueUserTransactionEmail({
            userId: userRow.id,
            eventType,
            eventKey: `payout-account-email:${account.id}:${event.id}`,
            reference: 'Payout account status',
            amountRm: 0,
            occurredAt: new Date(event.created * 1000).toISOString(),
          });
        } catch (emailError) {
          log('error', '[connect-webhook] payout account email enqueue failed', { requestId, error: emailError instanceof Error ? emailError.message : String(emailError) });
        }
      }
    }
  }

  return NextResponse.json({ received: true });
}
