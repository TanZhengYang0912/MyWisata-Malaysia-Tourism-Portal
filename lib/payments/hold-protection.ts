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

export type ToyyibPayBillInspectionStatus = 'paid' | 'pending' | 'unpaid' | 'error';

/**
 * Inspects live ToyyibPay bill evidence without throwing on upstream failure.
 * Treats unconfigured credentials, mismatched references/amounts, and upstream
 * lookup failures as 'error' so callers never mistake uncertainty for 'unpaid'.
 */
export async function inspectToyyibPayBillStatus(
  billCode: string,
  checkoutSessionId: string,
  expectedAmountSen: number,
): Promise<ToyyibPayBillInspectionStatus> {
  const toyyibpay = new ToyyibPayProvider();
  if (!toyyibpay.isConfigured()) return 'error';
  try {
    const evidence = await toyyibpay.getPaymentEvidence(billCode);
    if (!evidence) return 'unpaid';
    if (
      evidence.externalReference !== checkoutSessionId
      || evidence.amountSen !== expectedAmountSen
    ) {
      return 'error';
    }
    if (evidence.status === 'succeeded') return 'paid';
    if (evidence.status === 'pending') return 'pending';
    if (evidence.status === 'failed') return 'unpaid';
    return 'error';
  } catch {
    return 'error';
  }
}

export async function checkToyyibPayBillPaid(
  billCode: string,
  checkoutSessionId: string,
  expectedAmountSen: number,
): Promise<ToyyibPayBillInspectionStatus> {
  return inspectToyyibPayBillStatus(billCode, checkoutSessionId, expectedAmountSen);
}

export type ToyyibPayCloseResult =
  | { kind: 'closed'; providerClosed: boolean }
  | { kind: 'processing' }
  | { kind: 'error'; status: number; message: string };

const EXPIRED_BILL_GRACE_MS = 2 * 60 * 1000;

/**
 * Verifies a ToyyibPay bill is unpaid, deactivates it remotely before local
 * release/cancellation, and fails closed if payment state becomes uncertain.
 * When `billExpiresAt` has already elapsed beyond the grace buffer and live
 * verification confirms `'unpaid'`, local release is permitted even if remote
 * deactivation returns `'unavailable'` (leaving `providerClosed: false` so late
 * reconciliation still watches the bill).
 */
export async function closeToyyibPayBillForRelease(
  billCode: string,
  checkoutSessionId: string,
  expectedAmountSen: number,
  billExpiresAt?: string | null,
): Promise<ToyyibPayCloseResult> {
  const billState = await inspectToyyibPayBillStatus(billCode, checkoutSessionId, expectedAmountSen);
  if (billState === 'error') {
    return { kind: 'error', status: 503, message: 'Payment status is temporarily unavailable' };
  }
  if (billState === 'paid' || billState === 'pending') {
    return { kind: 'processing' };
  }
  const toyyibpay = new ToyyibPayProvider();
  const deactivateResult = typeof toyyibpay.deactivateBill === 'function'
    ? await toyyibpay.deactivateBill(billCode)
    : 'unavailable';
  if (deactivateResult === 'deactivated') {
    return { kind: 'closed', providerClosed: true };
  }
  const latestState = await inspectToyyibPayBillStatus(billCode, checkoutSessionId, expectedAmountSen);
  if (latestState === 'paid' || latestState === 'pending') {
    return { kind: 'processing' };
  }
  const expiresMs = billExpiresAt ? new Date(billExpiresAt).getTime() : Number.NaN;
  if (
    latestState === 'unpaid'
    && !Number.isNaN(expiresMs)
    && Date.now() > expiresMs + EXPIRED_BILL_GRACE_MS
  ) {
    return { kind: 'closed', providerClosed: false };
  }
  return { kind: 'error', status: 503, message: 'The payment session could not be closed safely' };
}

/**
 * Best-effort marker recording when a provider payment session/bill was closed
 * or settled so expiry crons do not re-poll it unnecessarily.
 */
export async function stampProviderSessionExpired(
  service: SupabaseClient,
  paymentId: string | null,
): Promise<void> {
  if (!paymentId) return;
  try {
    const stampedAt = new Date().toISOString();
    const { error } = await service
      .from('payments')
      .update({ provider_session_expired_at: stampedAt, updated_at: stampedAt })
      .eq('id', paymentId);
    if (error) {
      console.warn('[hold-protection] failed to stamp provider_session_expired_at', {
        paymentId,
        error: error.message,
      });
    }
  } catch {
    // Best-effort bookkeeping so background sweeps skip already-closed sessions.
  }
}

export type ExplicitCancelGuardResult =
  | { kind: 'ok'; closedStripePaymentId: string | null; closedToyyibPayPaymentId: string | null }
  | { kind: 'processing' }
  | { kind: 'error'; status: number; code?: string; message: string };

/**
 * Prevents explicit order cancellation while a provider session is mid-creation or already paid,
 * expires open Stripe Checkout sessions, and deactivates unpaid ToyyibPay bills before
 * mutating local checkout state.
 */
export async function prepareExplicitCheckoutCancel(
  service: SupabaseClient,
  orderId: string,
  checkoutSessionId: string,
  paymentMethod: string,
  sessionExpiresAt?: string | null,
): Promise<ExplicitCancelGuardResult> {
  if (!['stripe_card', 'wallet_split', 'bank_transfer'].includes(paymentMethod)) {
    return { kind: 'ok', closedStripePaymentId: null, closedToyyibPayPaymentId: null };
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
  let closedToyyibPayPaymentId: string | null = null;
  if (cancelPayment?.provider === 'toyyibpay' && cancelPayment.provider_payment_id) {
    const expectedAmountSen = Math.round(Number(cancelPayment.amount) * 100);
    const closeResult = await closeToyyibPayBillForRelease(
      cancelPayment.provider_payment_id,
      checkoutSessionId,
      expectedAmountSen,
      sessionExpiresAt,
    );
    if (closeResult.kind === 'error') {
      return closeResult;
    }
    if (closeResult.kind === 'processing') {
      return { kind: 'processing' };
    }
    closedToyyibPayPaymentId = closeResult.providerClosed && typeof cancelPayment.id === 'string'
      ? cancelPayment.id
      : null;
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
  return { kind: 'ok', closedStripePaymentId, closedToyyibPayPaymentId };
}
