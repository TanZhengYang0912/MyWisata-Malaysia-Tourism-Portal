import { stripe } from '@/lib/stripe';
import type Stripe from 'stripe';
import { log } from '@/lib/log';
import type { SupabaseClient } from '@supabase/supabase-js';

export type VerifiedConnectSnapshot =
  | {
      ok: true;
      transfer: Stripe.Transfer | null;
      payout: Stripe.Payout | null;
      /** Any part of the transfer was taken back, so the payout must never count as paid. */
      hasReversal: boolean;
    }
  | {
      ok: false;
      code: 'STRIPE_UNAVAILABLE' | 'PROVIDER_MISMATCH';
      message: string;
      status: 409 | 503;
    };

/**
 * Fetches authoritative Transfer and Connected-Account Payout objects from Stripe and
 * validates currency/amount before allowing settlement or manual reconciliation.
 */
export async function retrieveStripeConnectSnapshot(input: {
  withdrawalId?: string;
  amountSen: number;
  stripeAccountId: string | null;
  stripeTransferId: string | null;
  stripePayoutId: string | null;
}): Promise<VerifiedConnectSnapshot> {
  let transfer: Stripe.Transfer | null = null;
  let payout: Stripe.Payout | null = null;

  try {
    if (input.stripeTransferId) {
      transfer = await stripe.transfers.retrieve(input.stripeTransferId);
      const transferAmountOk = typeof transfer.amount === 'number' && transfer.amount === input.amountSen;
      const transferCurrencyOk = typeof transfer.currency === 'string' && transfer.currency.toLowerCase() === 'myr';
      const transferDestinationOk = !input.stripeAccountId
        || (typeof transfer.destination === 'string' && transfer.destination === input.stripeAccountId);
      const transferMetadataOk = !input.withdrawalId
        || !transfer.metadata?.withdrawal_id
        || transfer.metadata.withdrawal_id === input.withdrawalId;
      if (!transferAmountOk || !transferCurrencyOk || !transferDestinationOk || !transferMetadataOk) {
        return {
          ok: false,
          code: 'PROVIDER_MISMATCH',
          message: 'Stripe transfer details do not match this withdrawal request.',
          status: 409,
        };
      }
    }
    if (input.stripePayoutId) {
      if (!input.stripeAccountId) {
        return {
          ok: false,
          code: 'PROVIDER_MISMATCH',
          message: 'Connected Stripe account reference is missing for this payout.',
          status: 409,
        };
      }
      payout = await stripe.payouts.retrieve(
        input.stripePayoutId,
        {},
        { stripeAccount: input.stripeAccountId },
      );
      const currencyOk = typeof payout.currency === 'string' && payout.currency.toLowerCase() === 'myr';
      const amountOk = typeof payout.amount === 'number' && payout.amount === input.amountSen;
      const payoutMetadataOk = !input.withdrawalId
        || !payout.metadata?.withdrawal_id
        || payout.metadata.withdrawal_id === input.withdrawalId;
      if (!currencyOk || !amountOk || !payoutMetadataOk) {
        return {
          ok: false,
          code: 'PROVIDER_MISMATCH',
          message: 'Stripe payout amount, currency, or reference does not match this withdrawal request.',
          status: 409,
        };
      }
    }
  } catch (err) {
    log('error', '[connect-reversal] Stripe snapshot retrieve failed', {
      transferId: input.stripeTransferId,
      payoutId: input.stripePayoutId,
      error: err instanceof Error ? err.message : String(err),
    });
    return {
      ok: false,
      code: 'STRIPE_UNAVAILABLE',
      message: 'Unable to verify payout status with Stripe right now. Try again shortly.',
      status: 503,
    };
  }

  const hasReversal = Boolean(transfer && (transfer.reversed || (transfer.amount_reversed ?? 0) > 0));
  return { ok: true, transfer, payout, hasReversal };
}

/**
 * Hands a payout that Stripe paid after its transfer was taken back to the recovery queue.
 * One entry per payout, whether the webhook or the job saw it first.
 */
export async function queueTakenBackPayout(
  db: Pick<SupabaseClient, 'rpc'>,
  input: { withdrawalId: string; payoutId: string; amountSen: number; stripeAccountId: string | null; transfer: Stripe.Transfer | null },
): Promise<boolean> {
  const { error } = await db.rpc('enqueue_connect_payout_recovery_event', {
    p_kind: 'paid_transfer_reversed',
    p_provider_event_id: `partial-reversal:${input.payoutId}`,
    p_provider_payout_id: input.payoutId,
    p_stripe_transfer_id: input.transfer?.id ?? null,
    p_stripe_account_id: input.stripeAccountId,
    p_withdrawal_id: input.withdrawalId,
    p_amount_sen: input.amountSen,
    p_currency: 'MYR',
    p_payload_sha256: null,
    p_details: { reason: 'partial_reversal', amountReversed: input.transfer?.amount_reversed ?? null },
  });
  log('error', '[connect-reversal] paid payout has a taken-back transfer', {
    withdrawalId: input.withdrawalId,
    payoutId: input.payoutId,
    queueError: error?.message ?? null,
  });
  return !error;
}

/**
 * Confirms that a withdrawal's recorded transfer is the platform's own, unreversed transfer to
 * the stored destination. False includes a Stripe error: callers must then leave the withdrawal
 * unsettled.
 */
export async function isPlatformTransferForWithdrawal(input: {
  withdrawalId: string;
  amountSen: number;
  stripeAccountId: string | null;
  stripeTransferId: string | null;
}): Promise<boolean> {
  const { withdrawalId, amountSen, stripeAccountId, stripeTransferId } = input;
  let confirmed = false;
  let error: string | null = null;
  if (withdrawalId && stripeAccountId && stripeTransferId) {
    try {
      const transfer = await stripe.transfers.retrieve(stripeTransferId);
      confirmed = transfer.destination === stripeAccountId
        && transfer.amount === amountSen
        && transfer.currency === 'myr'
        && transfer.metadata?.withdrawal_id === withdrawalId
        && transfer.reversed === false
        && transfer.amount_reversed === 0;
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
  }
  if (!confirmed) {
    log('error', '[connect-reversal] withdrawal transfer not confirmed', {
      withdrawalId,
      transferId: stripeTransferId,
      error,
    });
  }
  return confirmed;
}

/**
 * Safely reverses a platform-to-connected-account Stripe Transfer when a Connect payout
 * fails, is canceled, or is manually marked failed during reconciliation.
 */
export async function reverseConnectTransferForFailedPayout(
  transferId: string | null | undefined,
  withdrawalId: string,
  payoutId: string,
  requestId: string,
): Promise<boolean> {
  if (!transferId) return true;
  if (typeof stripe.transfers?.createReversal !== 'function') {
    log('error', '[connect-reversal] stripe transfers.createReversal unavailable', {
      requestId,
      withdrawalId,
      transferId,
    });
    return false;
  }
  try {
    if (typeof stripe.transfers?.retrieve === 'function') {
      const existing = await stripe.transfers.retrieve(transferId);
      if (existing?.reversed) return true;
    }
    await stripe.transfers.createReversal(
      transferId,
      {},
      { idempotencyKey: `reversal:${withdrawalId}:${payoutId}` },
    );
    return true;
  } catch (err) {
    const code = typeof err === 'object' && err !== null && 'code' in err ? String((err as { code?: unknown }).code) : '';
    if (code === 'charge_already_reversed') return true;
    log('error', '[connect-reversal] stripe transfer reversal failed', {
      requestId,
      withdrawalId,
      transferId,
      error: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}
