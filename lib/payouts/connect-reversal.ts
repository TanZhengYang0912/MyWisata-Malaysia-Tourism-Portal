import { stripe } from '@/lib/stripe';
import type Stripe from 'stripe';
import { log } from '@/lib/log';

export type VerifiedConnectSnapshot =
  | {
      ok: true;
      transfer: Stripe.Transfer | null;
      payout: Stripe.Payout | null;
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
      if (!currencyOk || !amountOk) {
        return {
          ok: false,
          code: 'PROVIDER_MISMATCH',
          message: 'Stripe payout amount or currency does not match this withdrawal request.',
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

  return { ok: true, transfer, payout };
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
  if (!transferId || typeof stripe.transfers?.createReversal !== 'function') return true;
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
