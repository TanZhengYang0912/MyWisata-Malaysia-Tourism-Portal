import { isSameOriginMutation, privateCheckoutJson } from '@/lib/checkout/guest-session';
import { authorizeCheckoutSession } from '@/lib/checkout/order-access';
import { createHash } from 'node:crypto';
import { createServiceClient } from '@/lib/supabase/service';
import { stripe } from '@/lib/stripe';
import { isStripeLiveDeployment } from '@/lib/stripe/live-mode';
import { enqueueUserTransactionEmail, scheduleReceiptDelivery } from '@/lib/email/events';
import { emitOrderVendorEvent } from '@/lib/vendor-notifications/order-events';
import { processQueuedEventRefunds } from '@/lib/refunds/process-queued-event-refunds';
import { getCheckoutErrorCode, getCheckoutErrorMessage } from '@/lib/checkout/errors';

export const dynamic = 'force-dynamic';

const STRIPE_SESSION_ID_PATTERN = /^cs_[A-Za-z0-9_]{6,255}$/;
const MAX_CONFIRM_BODY_BYTES = 4_096;

const TRANSIENT_CHECKOUT_ERROR_CODES = new Set([
  'CHECKOUT_FAILED',
  'CHECKOUT_SERVICE_UNAVAILABLE',
  'PAYMENT_SERVICE_UNAVAILABLE',
  'CHECKOUT_CONNECTION_FAILED',
]);

export async function POST(request: Request) {
  if (!isSameOriginMutation(request)) {
    return privateCheckoutJson({ error: 'Same-origin request required' }, { status: 403 });
  }
  let body: { stripeSessionId?: unknown };
  try {
    const rawBody = await request.text();
    if (Buffer.byteLength(rawBody, 'utf8') > MAX_CONFIRM_BODY_BYTES) {
      return privateCheckoutJson({ error: 'Payload too large' }, { status: 413 });
    }
    body = JSON.parse(rawBody) as { stripeSessionId?: unknown };
  } catch {
    return privateCheckoutJson({ error: 'Invalid JSON' }, { status: 400 });
  }
  const stripeSessionId = typeof body.stripeSessionId === 'string' ? body.stripeSessionId.trim() : '';
  if (!STRIPE_SESSION_ID_PATTERN.test(stripeSessionId)) {
    return privateCheckoutJson({ error: 'Invalid Stripe session' }, { status: 400 });
  }

  let session;
  try {
    session = await stripe.checkout.sessions.retrieve(stripeSessionId);
  } catch {
    return privateCheckoutJson({ error: 'Unable to verify Stripe payment session' }, { status: 502 });
  }
  const access = session.metadata?.checkout_session_id ? await authorizeCheckoutSession(request,session.metadata.checkout_session_id) : null;
  if (!access || session.metadata?.payment_kind !== 'order' || session.metadata?.order_id !== access.order.id) {
    return privateCheckoutJson({ error: 'Stripe session does not belong to this account' }, { status: 403 });
  }
  if (
    session.payment_status !== 'paid'
    || !session.amount_total
    || session.currency?.toUpperCase() !== 'MYR'
    || Boolean(session.livemode) !== isStripeLiveDeployment()
  ) {
    return privateCheckoutJson({ error: 'Stripe payment is not confirmed as paid' }, { status: 409 });
  }
  const canonicalEvent = JSON.stringify({
    stripeSessionId: session.id,
    paymentStatus: session.payment_status,
    amountTotal: session.amount_total,
    currency: session.currency,
    checkoutSessionId: session.metadata.checkout_session_id,
  });
  const service = createServiceClient();
  const { error: environmentError } = await service.rpc('mark_checkout_payment_environment', {
    p_checkout_session_id: session.metadata.checkout_session_id,
    p_provider_payment_id: session.id,
    p_is_live: session.livemode === true,
  });
  if (environmentError) return privateCheckoutJson({ error: 'Unable to record verified payment environment' }, { status: 500 });
  const { data, error } = await service.rpc('settle_provider_checkout', {
    p_checkout_session_id: session.metadata.checkout_session_id,
    p_provider: 'stripe',
    p_outcome: 'succeeded',
    p_provider_payment_id: session.id,
    p_provider_event_id: `confirm:${session.id}`,
    p_payload_sha256: createHash('sha256').update(canonicalEvent).digest('hex'),
    p_amount_sen: session.amount_total,
    p_currency: session.currency.toUpperCase(),
  });
  if (error) {
    const code = getCheckoutErrorCode(error.message);
    return privateCheckoutJson(
      { data: null, error: { code, message: getCheckoutErrorMessage(error.message) } },
      { status: TRANSIENT_CHECKOUT_ERROR_CODES.has(code) ? 503 : 409 },
    );
  }
  const orderId = data && typeof data === 'object' && 'order_id' in data && typeof data.order_id === 'string' ? data.order_id : null;
  const idempotent = Boolean(data && typeof data === 'object' && 'idempotent' in data && data.idempotent);
  if (!idempotent && orderId && data?.status === 'paid') {
    try {
      if (access.userId) {
        await enqueueUserTransactionEmail({
          userId: access.userId,
          eventType: 'checkout_succeeded',
          eventKey: `stripe-checkout:${session.id}`,
          reference: session.id,
          amountRm: session.amount_total / 100,
          orderId,
        });
      } else {
        scheduleReceiptDelivery();
      }
    } catch (emailError) {
      console.error('[stripe-confirm] checkout email enqueue failed', emailError);
    }
    try {
      await emitOrderVendorEvent({
        serviceDb: service,
        orderId,
        eventKey: `order:paid:${orderId}`,
        type: 'vendor_order_created',
        title: 'New order received',
        body: (orderReference) => `Order ${orderReference} has been paid and is ready for fulfilment.`,
        email: true,
      });
    } catch (notificationError) {
      console.error('[vendor-notifications] stripe order event failed', notificationError);
    }
  }
  if (data && typeof data === 'object' && 'status' in data && data.status === 'payment_exception') {
    let sweepFailure: string | null = null;
    try {
      const sweep = await processQueuedEventRefunds(service, 5);
      if (sweep.error) {
        sweepFailure = sweep.error;
        console.error('[stripe-confirm] immediate exception refund dispatch returned error', sweep.error);
      }
    } catch (refundSweepError) {
      sweepFailure = refundSweepError instanceof Error ? refundSweepError.message : String(refundSweepError);
      console.error('[stripe-confirm] immediate exception refund dispatch failed', refundSweepError);
    }
    if (sweepFailure) {
      const auditId = createHash('sha256')
        .update(`stripe-exception-refund-sweep:${session.id}`)
        .digest('hex')
        .slice(0, 32)
        .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
      const { error: sweepAuditError } = await service.from('audit_logs').insert({
        id: auditId,
        actor_id: null,
        action: 'payment.exception_refund_sweep_failed',
        entity_type: orderId ? 'order' : 'stripe_checkout_session',
        entity_id: orderId ?? auditId,
        after_data: {
          session_id: session.id,
          order_id: orderId,
          error: sweepFailure.slice(0, 500),
        },
        note: 'Immediate refund sweep after Stripe payment_exception failed; queued for webhook/cron retry',
      });
      if (sweepAuditError && sweepAuditError.code !== '23505') {
        console.error('[stripe-confirm] exception refund sweep alert insert failed', sweepAuditError.message);
      }
      return privateCheckoutJson({ data: { ...data, refund_sweep_pending: true }, error: null });
    }
  }
  return privateCheckoutJson({ data, error: null });
}
