import { scheduleReceiptDelivery } from '@/lib/email/events';
import { isSameOriginMutation, privateCheckoutJson } from '@/lib/checkout/guest-session';
import { authorizeCheckoutSession } from '@/lib/checkout/order-access';
import { createClient } from '@/lib/supabase/server';
import { parseBody, checkoutFinalizeSchema } from '@/lib/validation/schemas';
import { getCheckoutErrorCode, getCheckoutErrorMessage } from '@/lib/checkout/errors';
import { createServiceClient } from '@/lib/supabase/service';
import { emitOrderVendorEvent } from '@/lib/vendor-notifications/order-events';
import { prepareExplicitCheckoutCancel, stampProviderSessionExpired } from '@/lib/payments/hold-protection';

export const dynamic = 'force-dynamic';

const TRANSIENT_CHECKOUT_ERROR_CODES = new Set([
  'CHECKOUT_FAILED',
  'CHECKOUT_SERVICE_UNAVAILABLE',
  'PAYMENT_SERVICE_UNAVAILABLE',
  'CHECKOUT_CONNECTION_FAILED',
]);

export async function POST(request: Request) {
  if (!isSameOriginMutation(request)) {
    return privateCheckoutJson({ error: 'Forbidden' }, { status: 403 });
  }
  const db = await createClient();
  const { data: { user }, error: authError } = await db.auth.getUser();

  const parsed = await parseBody(request, checkoutFinalizeSchema);
  if (!parsed.ok) return parsed.response;
  if (!user) {
    const access = await authorizeCheckoutSession(request, parsed.data.checkoutSessionId);
    if (authError && authError.name !== 'AuthSessionMissingError' || !access?.guestSubjectId) return privateCheckoutJson({ error: 'Unauthorized' }, { status: 401 });
    if (parsed.data.outcome === 'succeeded') return privateCheckoutJson({ error: { code: 'PROVIDER_CONFIRMATION_REQUIRED', message: 'External payments must be confirmed by the payment provider.' } }, { status: 403 });
    const service = createServiceClient();
    const cancelGuard = await prepareExplicitCheckoutCancel(
      service,
      access.order.id,
      access.session.id,
      String(access.session.payment_method ?? ''),
      typeof access.session.expires_at === 'string' ? access.session.expires_at : null,
    );
    if (cancelGuard.kind === 'processing') {
      return privateCheckoutJson({ data: null, error: { code: 'PAYMENT_STATUS_UNCERTAIN', message: 'Your payment is still processing.' } }, { status: 409 });
    }
    if (cancelGuard.kind === 'error') {
      return cancelGuard.code
        ? privateCheckoutJson({ data: null, error: { code: cancelGuard.code, message: cancelGuard.message } }, { status: cancelGuard.status })
        : privateCheckoutJson({ error: cancelGuard.message }, { status: cancelGuard.status });
    }
    const { data, error } = await service.rpc('guest_cancel_checkout', {
      p_checkout_session_id: access.session.id,
      p_guest_subject_id: access.guestSubjectId,
      p_outcome: parsed.data.outcome,
    });
    if (!error && (data as { status?: string } | null)?.status === 'paid') {
      return privateCheckoutJson({ data: null, error: { code: 'PAYMENT_STATUS_UNCERTAIN', message: 'Your payment is still processing.' } }, { status: 409 });
    }
    if (!error) {
      await stampProviderSessionExpired(service, cancelGuard.closedStripePaymentId ?? cancelGuard.closedToyyibPayPaymentId);
      return privateCheckoutJson({ data, error: null }, { status: 200 });
    }
    const guestCode = getCheckoutErrorCode(error.message);
    return privateCheckoutJson(
      { data: null, error: { code: guestCode, message: guestCode === 'CHECKOUT_FAILED' ? 'Unable to cancel checkout.' : getCheckoutErrorMessage(error.message) } },
      { status: TRANSIENT_CHECKOUT_ERROR_CODES.has(guestCode) ? 503 : 409 },
    );
  }
  const { data, error } = await db.rpc('finalize_customer_wallet_checkout', {
    p_checkout_session_id: parsed.data.checkoutSessionId,
    p_outcome: parsed.data.outcome,
  });
  if (error) {
    if ((error.message ?? '').toLowerCase().includes('provider_confirmation_required')) {
      return privateCheckoutJson({
        data: null,
        error: {
          code: 'PROVIDER_CONFIRMATION_REQUIRED',
          message: 'External payments must be confirmed by the payment provider.',
        },
      }, { status: 403 });
    }
    const code = getCheckoutErrorCode(error.message);
    return privateCheckoutJson(
      { data: null, error: { code, message: getCheckoutErrorMessage(error.message) } },
      { status: TRANSIENT_CHECKOUT_ERROR_CODES.has(code) ? 503 : 409 },
    );
  }
  const orderId = data && typeof data === 'object' && 'order_id' in data && typeof data.order_id === 'string' ? data.order_id : null;
  if (parsed.data.outcome === 'succeeded' && orderId && data?.status === 'paid') {
    scheduleReceiptDelivery();
    try {
      await emitOrderVendorEvent({
        serviceDb: createServiceClient(),
        orderId,
        eventKey: `order:paid:${orderId}`,
        type: 'vendor_order_created',
        title: 'New order received',
        body: (orderReference) => `Order ${orderReference} has been paid and is ready for fulfilment.`,
        email: true,
      });
    } catch (notificationError) {
      console.error('[vendor-notifications] checkout order event failed', notificationError);
    }
  }
  return privateCheckoutJson({ data, error: null });
}
