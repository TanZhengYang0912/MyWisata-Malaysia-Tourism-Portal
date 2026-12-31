import 'server-only';
import { createServiceClient } from '@/lib/supabase/service';
import { enqueueUserTransactionEmail } from '@/lib/email/events';
import { formatMYR } from '@/lib/i18n/format';
import { emitVendorNotification } from '@/lib/vendor-notifications/emit';
import { isAccountSetupFailure } from '@/lib/wallet/withdrawal-capabilities';

const COOLDOWN_SECONDS = 15 * 60;
const COOLDOWN_MS = COOLDOWN_SECONDS * 1000;

export type NotifyPayoutSetupResult =
  | {
    ok: true;
    data: {
      notified: true;
      channel: 'vendor_and_customer' | 'customer';
      targetUserId: string;
      sentAt: string;
    };
  }
  | {
    ok: false;
    status: number;
    code: string;
    message: string;
    retryAfterAt?: string;
  };

/**
 * Send a combined in-app notification + localized email prompting a user to finish
 * payout account setup when an approved withdrawal fails with an incomplete/disabled destination.
 */
export async function notifyUserPayoutSetup(input: {
  withdrawalId: string;
  actorId: string;
  now?: Date;
}): Promise<NotifyPayoutSetupResult> {
  const db = createServiceClient();
  const now = input.now ?? new Date();
  const nowIso = now.toISOString();

  const { data: withdrawal, error: withdrawalError } = await db
    .from('withdrawal_requests')
    .select('id, user_id, amount, status, payout_provider, payout_failure_code, payout_failure_category, payout_failure_message')
    .eq('id', input.withdrawalId)
    .maybeSingle();

  if (withdrawalError) {
    console.error('[notify-payout-setup] withdrawal lookup failed:', withdrawalError.message);
    return { ok: false, status: 500, code: 'DB_ERROR', message: 'Unable to load withdrawal details' };
  }
  if (!withdrawal) {
    return { ok: false, status: 404, code: 'NOT_FOUND', message: 'Withdrawal not found' };
  }

  const w = withdrawal as {
    id: string;
    user_id: string;
    amount: number;
    status: string;
    payout_provider: string | null;
    payout_failure_code: string | null;
    payout_failure_category: string | null;
    payout_failure_message: string | null;
  };

  if (w.status !== 'approved' || !isAccountSetupFailure({ code: w.payout_failure_code, category: w.payout_failure_category })) {
    return {
      ok: false,
      status: 409,
      code: 'INVALID_STATE',
      message: 'Payout setup alert applies only to approved withdrawals blocked by an incomplete or disabled payout destination.',
    };
  }

  const { data: claimData, error: claimError } = await db.rpc('claim_payout_setup_nudge_slot', {
    p_withdrawal_id: w.id,
    p_cooldown_seconds: COOLDOWN_SECONDS,
  });

  if (claimError) {
    console.error('[notify-payout-setup] claim slot failed:', claimError.message);
    return { ok: false, status: 500, code: 'DB_ERROR', message: 'Unable to verify reminder cooldown' };
  }

  const claim = claimData as { claimed?: boolean; reason?: string; retryAfterSeconds?: number } | null;
  if (claim?.claimed !== true) {
    const retrySeconds = typeof claim?.retryAfterSeconds === 'number' && claim.retryAfterSeconds > 0
      ? claim.retryAfterSeconds
      : COOLDOWN_SECONDS;
    return {
      ok: false,
      status: 429,
      code: 'NOTIFICATION_COOLDOWN',
      message: 'A payout setup reminder was recently sent for this withdrawal. Wait before sending another.',
      retryAfterAt: new Date(now.getTime() + retrySeconds * 1000).toISOString(),
    };
  }

  const { data: vendorRow, error: vendorError } = await db
    .from('vendors')
    .select('id')
    .eq('owner_id', w.user_id)
    .eq('status', 'approved')
    .limit(1)
    .maybeSingle();
  if (vendorError) {
    return {
      ok: false,
      status: 503,
      code: 'DB_ERROR',
      message: 'Unable to check payout notification destination. Please try again.',
    };
  }

  const vendorId = (vendorRow as { id?: string } | null)?.id ?? null;
  const walletActionPath: '/vendor/wallet' | '/customer/wallet' = vendorId ? '/vendor/wallet' : '/customer/wallet';
  const amountRm = Number(w.amount);
  const formattedAmount = formatMYR(amountRm);
  const bucketKey = Math.floor(now.getTime() / COOLDOWN_MS);
  const title = 'Complete payout account setup';
  const body = `Your approved withdrawal of ${formattedAmount} could not be transferred yet because your payout account setup is incomplete or disabled. Open your wallet page to finish setup.`;

  let customerNotified = false;
  let vendorNotified = false;
  let emailQueued = false;

  try {
    const { error: notifyError } = await db.from('notifications').upsert({
      user_id: w.user_id,
      type: 'payout_account_action_required',
      title,
      body,
      link: walletActionPath,
      category: 'wallet',
      event_key: `payout-setup-alert:in-app:${w.id}:${bucketKey}`,
      metadata: {
        withdrawal_id: w.id,
        amount: formattedAmount,
        provider: w.payout_provider ?? 'stripe_connect',
        failure_code: w.payout_failure_code ?? '',
      },
    }, { onConflict: 'event_key' });

    if (notifyError) {
      console.error('[notify-payout-setup] notification insert failed:', notifyError.message);
      return { ok: false, status: 500, code: 'NOTIFICATION_FAILED', message: 'Failed to send website notification' };
    }
    customerNotified = true;

    if (vendorId) {
      try {
        await emitVendorNotification({
          eventKey: `payout-setup-alert:vendor:${w.id}:${bucketKey}`,
          vendorId,
          audience: 'owner',
          category: 'vendor_wallet',
          type: 'payout_account_action_required',
          title,
          body,
          link: '/vendor/wallet',
          email: false,
          reference: w.id,
          metadata: {
            withdrawal_id: w.id,
            amount: formattedAmount,
          },
          serviceDb: db,
        });
        vendorNotified = true;
      } catch (vendorErr) {
        console.error('[notify-payout-setup] vendor notification failed:', vendorErr instanceof Error ? vendorErr.message : String(vendorErr));
      }
    }

    try {
      await enqueueUserTransactionEmail({
        userId: w.user_id,
        eventType: 'payout_account_action_required',
        eventKey: `payout-setup-alert:email:${w.id}:${bucketKey}`,
        reference: w.id,
        amountRm,
        occurredAt: nowIso,
        actionPath: walletActionPath,
        ...(w.payout_failure_message ? { reason: w.payout_failure_message } : {}),
      });
      emailQueued = true;
    } catch (emailErr) {
      console.error('[notify-payout-setup] email enqueue failed:', emailErr instanceof Error ? emailErr.message : String(emailErr));
    }

    return {
      ok: true,
      data: {
        notified: true,
        channel: vendorId ? 'vendor_and_customer' : 'customer',
        targetUserId: w.user_id,
        sentAt: nowIso,
      },
    };
  } finally {
    const delivered = customerNotified || vendorNotified || emailQueued;
    const { error: completeError } = await db.rpc('complete_payout_setup_nudge_slot', {
      p_withdrawal_id: w.id,
      p_actor_id: input.actorId,
      p_delivered: delivered,
      p_channels: {
        target_user_id: w.user_id,
        action_path: walletActionPath,
        failure_code: w.payout_failure_code,
        bucket_key: bucketKey,
        customer_notified: customerNotified,
        vendor_notified: vendorNotified,
        email_queued: emailQueued,
      },
    });
    if (completeError) {
      console.error('[notify-payout-setup] complete slot failed:', completeError.message);
    }
  }
}
