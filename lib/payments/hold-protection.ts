import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { ToyyibPayProvider } from '@/lib/payments/toyyibpay';

export type ProviderCreateLeaseRow = {
  provider: string;
  provider_payment_id: string | null;
  provider_create_status?: string | null;
  provider_create_attempted_at?: string | null;
};

/**
 * Returns true while a Stripe session or ToyyibPay bill creation call is
 * actively within its 30s creation lease so callers do not cancel mid-flight.
 */
export function isProviderCreatingActive(payment: ProviderCreateLeaseRow | null | undefined): boolean {
  if (
    !payment
    || !['stripe', 'toyyibpay'].includes(payment.provider)
    || payment.provider_create_status !== 'creating'
    || payment.provider_payment_id
  ) {
    return false;
  }
  const attemptedMs = payment.provider_create_attempted_at
    ? new Date(payment.provider_create_attempted_at).getTime()
    : Number.NaN;
  return !Number.isNaN(attemptedMs) && Date.now() - attemptedMs < 30_000;
}

/**
 * Verifies live ToyyibPay bill evidence without throwing on upstream failure.
 */
export async function checkToyyibPayBillPaid(
  billCode: string,
  checkoutSessionId: string,
  expectedAmountSen: number,
): Promise<'paid' | 'unpaid' | 'error'> {
  const toyyibpay = new ToyyibPayProvider();
  if (!toyyibpay.isConfigured()) return 'unpaid';
  try {
    const evidence = await toyyibpay.getPaymentEvidence(billCode);
    if (!evidence) return 'unpaid';
    if (
      evidence.status === 'succeeded'
      && evidence.externalReference === checkoutSessionId
      && evidence.amountSen === expectedAmountSen
    ) {
      return 'paid';
    }
    return 'unpaid';
  } catch {
    return 'error';
  }
}

export type ExplicitCancelGuardResult =
  | { kind: 'ok'; closedStripePaymentId: string | null }
  | { kind: 'processing' }
  | { kind: 'error'; status: number; code?: string; message: string };

/**
 * Prevents explicit order cancellation while a provider session is mid-creation or already paid,
 * and expires open Stripe Checkout sessions before mutating local checkout state.
 */
export async function prepareExplicitCheckoutCancel(
  service: SupabaseClient,
  orderId: string,
  checkoutSessionId: string,
  paymentMethod: string,
): Promise<ExplicitCancelGuardResult> {
  if (!['stripe_card', 'wallet_split', 'bank_transfer'].includes(paymentMethod)) {
    return { kind: 'ok', closedStripePaymentId: null };
  }
  const { data: cancelPayment, error: cancelPaymentError } = await service
    .from('payments')
    .select('id,provider,provider_payment_id,provider_create_status,provider_create_attempted_at,status,amount')
    .eq('order_id', orderId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (cancelPaymentError) {
    return { kind: 'error', status: 503, message: 'Payment status is temporarily unavailable' };
  }
  if (isProviderCreatingActive(cancelPayment)) {
    return {
      kind: 'error',
      status: 409,
      code: 'PAYMENT_CREATION_IN_PROGRESS',
      message: 'Your payment session is still being created. Please wait a moment before cancelling.',
    };
  }
  if (cancelPayment?.provider === 'toyyibpay' && cancelPayment.provider_payment_id) {
    const expectedAmountSen = Math.round(Number(cancelPayment.amount) * 100);
    const billState = await checkToyyibPayBillPaid(
      cancelPayment.provider_payment_id,
      checkoutSessionId,
      expectedAmountSen,
    );
    if (billState === 'error') {
      return { kind: 'error', status: 503, message: 'Payment status is temporarily unavailable' };
    }
    if (billState === 'paid') {
      return { kind: 'processing' };
    }
  }
  let closedStripePaymentId: string | null = null;
  if (cancelPayment?.provider === 'stripe' && cancelPayment.provider_payment_id) {
    const { stripe } = await import('@/lib/stripe');
    let stripeSession;
    try {
      stripeSession = await stripe.checkout.sessions.retrieve(cancelPayment.provider_payment_id);
    } catch {
      return { kind: 'error', status: 503, message: 'Payment status is temporarily unavailable' };
    }
    if (stripeSession.payment_status === 'paid' || stripeSession.status === 'complete') {
      return { kind: 'processing' };
    }
    if (stripeSession.status === 'open') {
      try {
        await stripe.checkout.sessions.expire(cancelPayment.provider_payment_id);
        closedStripePaymentId = typeof cancelPayment.id === 'string' ? cancelPayment.id : null;
      } catch {
        try {
          const latest = await stripe.checkout.sessions.retrieve(cancelPayment.provider_payment_id);
          if (latest.payment_status === 'paid' || latest.status === 'complete') {
            return { kind: 'processing' };
          }
          if (latest.status !== 'expired') {
            return { kind: 'error', status: 503, message: 'The payment session could not be closed safely' };
          }
          closedStripePaymentId = typeof cancelPayment.id === 'string' ? cancelPayment.id : null;
        } catch {
          return { kind: 'error', status: 503, message: 'The payment session could not be closed safely' };
        }
      }
    } else if (stripeSession.status === 'expired') {
      closedStripePaymentId = typeof cancelPayment.id === 'string' ? cancelPayment.id : null;
    }
  }
  return { kind: 'ok', closedStripePaymentId };
}
