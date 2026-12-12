import { privateCheckoutJson, isSameOriginMutation } from '@/lib/checkout/guest-session';
import { apiFail } from '@/lib/validation/schemas';
import { authorizeOrder } from '@/lib/checkout/order-access';
import { createServiceClient } from '@/lib/supabase/service';
import { stripe } from '@/lib/stripe';
import { resolveToyyibPayActionUrl } from '@/lib/payments/app-url';
import { isSimulatorCheckoutProvider } from '@/lib/payments/providers';

export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ orderId: string }> };

type CheckoutSessionRow = {
  id: string;
  user_id: string;
  order_id: string;
  payment_method: string;
  status: string;
  currency: string;
  total_amount: number | string;
  expires_at: string;
};

type PaymentRow = {
  provider: string;
  provider_payment_id: string | null;
  status: string;
  amount: number | string;
};

function unavailable(reason: 'expired' | 'processing' | 'unsupported') {
  return privateCheckoutJson({ data: { canResume: false, reason }, error: null });
}

function safeStripeCheckoutUrl(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname === 'checkout.stripe.com' && !url.username && !url.password
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

async function finalizeExpiredCheckout(service: ReturnType<typeof createServiceClient>, checkoutSessionId: string) {
  const { error } = await service.rpc('finalize_checkout', {
    p_checkout_session_id: checkoutSessionId,
    p_outcome: 'expired',
    p_provider_payment_id: null,
    p_provider_event_id: null,
  });
  return !error;
}

export async function GET(request: Request, { params }: RouteContext) {
  const { orderId } = await params;
  const access = await authorizeOrder(request, orderId);
  if (!access) return apiFail("NOT_FOUND", "Order not found", 404);
  const order = access.order;

  if (!order) return privateCheckoutJson({ error: 'Order not found' }, { status: 404 });
  if (String(order.status).toLowerCase() !== 'pending_payment') {
    return privateCheckoutJson({ error: 'This order is not waiting for payment' }, { status: 409 });
  }

  try {
    const service = createServiceClient();
    const now = new Date().toISOString();
    const { data: checkout, error: checkoutError } = await service
      .from('checkout_sessions')
      .select('id,user_id,order_id,payment_method,status,currency,total_amount,expires_at')
      .eq('order_id', orderId)
      .eq(access.userId ? 'user_id' : 'guest_subject_id', access.userId ?? access.guestSubjectId!)
      .in('status', ['requires_action', 'pending_payment'])
      .gt('expires_at', now)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (checkoutError) return privateCheckoutJson({ error: 'Payment status is temporarily unavailable' }, { status: 503 });
    if (!checkout) return unavailable('expired');

    const session = checkout as CheckoutSessionRow;
    const { data: payment, error: paymentError } = await service
      .from('payments')
      .select('provider,provider_payment_id,status,amount')
      .eq('order_id', orderId)
      .in('status', ['pending', 'requires_action'])
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (paymentError) return privateCheckoutJson({ error: 'Payment status is temporarily unavailable' }, { status: 503 });
    if (!payment) return unavailable('expired');

    const providerPayment = payment as PaymentRow;
    if (providerPayment.status !== 'requires_action' || !providerPayment.provider_payment_id) {
      return unavailable('expired');
    }

    if (providerPayment.provider === 'stripe' && ['stripe_card', 'wallet_split'].includes(session.payment_method)) {
      if (!/^cs_(?:(?:test|live)_)?[A-Za-z0-9_-]{4,128}$/.test(providerPayment.provider_payment_id)) {
        return unavailable('unsupported');
      }
      let stripeSession;
      try {
        stripeSession = await stripe.checkout.sessions.retrieve(providerPayment.provider_payment_id);
      } catch {
        return privateCheckoutJson({ error: 'Payment status is temporarily unavailable' }, { status: 503 });
      }

      if (
        (access.userId ? stripeSession.metadata?.user_id !== access.userId : stripeSession.metadata?.guest_subject_id !== access.guestSubjectId)
        || stripeSession.metadata?.order_id !== orderId
        || stripeSession.metadata?.checkout_session_id !== session.id
        || stripeSession.mode !== 'payment'
      ) {
        return unavailable('unsupported');
      }
      if (stripeSession.payment_status === 'paid') return unavailable('processing');
      const stripeUrl = stripeSession.status === 'open' && stripeSession.payment_status === 'unpaid'
        ? safeStripeCheckoutUrl(stripeSession.url)
        : null;
      if (!stripeUrl) return unavailable('expired');

      const amountSen = Math.round(Number(providerPayment.amount) * 100);
      if (
        !Number.isSafeInteger(amountSen)
        || amountSen <= 0
        || stripeSession.amount_total !== amountSen
        || stripeSession.currency?.toUpperCase() !== session.currency.toUpperCase()
      ) {
        return unavailable('unsupported');
      }

      return privateCheckoutJson({
        data: { canResume: true, provider: 'stripe', url: stripeUrl, expiresAt: session.expires_at, serverNow: new Date().toISOString() },
        error: null,
      });
    }

    if (providerPayment.provider === 'toyyibpay' && session.payment_method === 'bank_transfer') {
      try {
        const paymentAmountSen = Math.round(Number(providerPayment.amount) * 100);
        const checkoutAmountSen = Math.round(Number(session.total_amount) * 100);
        if (
          session.currency.toUpperCase() !== 'MYR'
          || !Number.isSafeInteger(paymentAmountSen)
          || paymentAmountSen <= 0
          || paymentAmountSen !== checkoutAmountSen
        ) return unavailable('unsupported');
        const url = resolveToyyibPayActionUrl(providerPayment.provider_payment_id);
        return privateCheckoutJson({
          data: { canResume: true, provider: 'toyyibpay', url, expiresAt: session.expires_at, serverNow: new Date().toISOString() },
          error: null,
        });
      } catch {
        return unavailable('unsupported');
      }
    }

    if (
      isSimulatorCheckoutProvider(providerPayment.provider)
      && process.env.NODE_ENV !== 'production'
      && process.env.PAYMENT_SIMULATOR_MODE === 'enabled'
    ) {
      return privateCheckoutJson({
        data: {
          canResume: true,
          provider: providerPayment.provider,
          url: `/customer/checkout/simulator/${session.id}`,
          expiresAt: session.expires_at,
          serverNow: new Date().toISOString(),
        },
        error: null,
      });
    }

    return unavailable('unsupported');
  } catch {
    return privateCheckoutJson({ error: 'Payment status is temporarily unavailable' }, { status: 503 });
  }
}

export async function POST(request: Request, { params }: RouteContext) {
  const explicitCancel = new URL(request.url).searchParams.get('cancel') === '1';
  if (!isSameOriginMutation(request)) return apiFail('FORBIDDEN', 'Same-origin request required', 403);
  const { orderId } = await params;
  const access = await authorizeOrder(request,orderId);
  if (!access) return apiFail("NOT_FOUND","Order not found",404);
  const order = access.order;
  if (!order) return privateCheckoutJson({ error: 'Order not found' }, { status: 404 });
  if (String(order.status).toLowerCase() !== 'pending_payment') {
    return privateCheckoutJson({ error: 'This order is not waiting for payment' }, { status: 409 });
  }

  try {
    const service = createServiceClient();
    const { data: checkout, error: checkoutError } = await service
      .from('checkout_sessions')
      .select('id,user_id,order_id,payment_method,status,currency,total_amount,expires_at')
      .eq('order_id', orderId)
      .eq(access.userId ? 'user_id' : 'guest_subject_id', access.userId ?? access.guestSubjectId!)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (checkoutError) return privateCheckoutJson({ error: 'Payment status is temporarily unavailable' }, { status: 503 });
    if (!checkout) return unavailable('unsupported');

    const session = checkout as CheckoutSessionRow;
    if (session.status === 'paid') return unavailable('processing');
    if (!['pending_payment', 'requires_action', 'expired'].includes(session.status)) return unavailable('unsupported');
    if (explicitCancel) {
      // Two-stage cancel for Stripe: block cancel while session creation is actively in-flight,
      // and expire the hosted Stripe Checkout session outside any DB lock first so a buyer
      // cannot pay an already-cancelled order in another tab.
      let closedStripePaymentId: string | null = null;
      if (['stripe_card', 'wallet_split'].includes(session.payment_method)) {
        const { data: cancelPayment, error: cancelPaymentError } = await service
          .from('payments')
          .select('id,provider,provider_payment_id,provider_create_status,provider_create_attempted_at,status')
          .eq('order_id', orderId)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (cancelPaymentError) {
          return privateCheckoutJson({ error: 'Payment status is temporarily unavailable' }, { status: 503 });
        }
        if (
          cancelPayment?.provider === 'stripe'
          && cancelPayment.provider_create_status === 'creating'
          && !cancelPayment.provider_payment_id
        ) {
          const attemptedMs = cancelPayment.provider_create_attempted_at
            ? new Date(cancelPayment.provider_create_attempted_at).getTime()
            : Number.NaN;
          if (!Number.isNaN(attemptedMs) && Date.now() - attemptedMs < 30_000) {
            return privateCheckoutJson(
              {
                data: null,
                error: {
                  code: 'PAYMENT_CREATION_IN_PROGRESS',
                  message: 'Your payment session is still being created. Please wait a moment before cancelling.',
                },
              },
              { status: 409 },
            );
          }
        }
        if (cancelPayment?.provider === 'stripe' && cancelPayment.provider_payment_id) {
          let stripeSession;
          try {
            stripeSession = await stripe.checkout.sessions.retrieve(cancelPayment.provider_payment_id);
          } catch {
            return privateCheckoutJson({ error: 'Payment status is temporarily unavailable' }, { status: 503 });
          }
          if (stripeSession.payment_status === 'paid' || stripeSession.status === 'complete') {
            return unavailable('processing');
          }
          if (stripeSession.status === 'open') {
            try {
              await stripe.checkout.sessions.expire(cancelPayment.provider_payment_id);
              closedStripePaymentId = typeof cancelPayment.id === 'string' ? cancelPayment.id : null;
            } catch {
              try {
                const latest = await stripe.checkout.sessions.retrieve(cancelPayment.provider_payment_id);
                if (latest.payment_status === 'paid' || latest.status === 'complete') {
                  return unavailable('processing');
                }
                if (latest.status !== 'expired') {
                  return privateCheckoutJson({ error: 'The payment session could not be closed safely' }, { status: 503 });
                }
                closedStripePaymentId = typeof cancelPayment.id === 'string' ? cancelPayment.id : null;
              } catch {
                return privateCheckoutJson({ error: 'The payment session could not be closed safely' }, { status: 503 });
              }
            }
          } else if (stripeSession.status === 'expired') {
            closedStripePaymentId = typeof cancelPayment.id === 'string' ? cancelPayment.id : null;
          }
        }
      }
      const { data, error } = await service.rpc('finalize_checkout', {
        p_checkout_session_id: session.id, p_outcome: 'cancelled',
        p_provider_payment_id: null, p_provider_event_id: null,
      });
      if (error || !data) return apiFail('CHECKOUT_CANCEL_FAILED', 'Checkout could not be cancelled safely', 503);
      if (data.status === 'paid') return unavailable('processing');
      if (closedStripePaymentId) {
        try {
          const stampedAt = new Date().toISOString();
          await service
            .from('payments')
            .update({ provider_session_expired_at: stampedAt, updated_at: stampedAt })
            .eq('id', closedStripePaymentId);
        } catch {
          // Best-effort bookkeeping so the cron skips already-expired Stripe sessions.
        }
      }
      return privateCheckoutJson({ data: { canReviewCart: true }, error: null });
    }
    if (!['stripe_card', 'wallet_split'].includes(session.payment_method)) return unavailable('unsupported');

    const { data: payment, error: paymentError } = await service
      .from('payments')
      .select('provider,provider_payment_id,status,amount')
      .eq('order_id', orderId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (paymentError) return privateCheckoutJson({ error: 'Payment status is temporarily unavailable' }, { status: 503 });
    if (!payment || payment.provider !== 'stripe' || !payment.provider_payment_id) return unavailable('unsupported');

    let stripeSession;
    try {
      stripeSession = await stripe.checkout.sessions.retrieve(payment.provider_payment_id);
    } catch {
      return privateCheckoutJson({ error: 'Payment status is temporarily unavailable' }, { status: 503 });
    }
    if (
      (access.userId ? stripeSession.metadata?.user_id !== access.userId : stripeSession.metadata?.guest_subject_id !== access.guestSubjectId)
      || stripeSession.metadata?.order_id !== orderId
      || stripeSession.metadata?.checkout_session_id !== session.id
      || stripeSession.mode !== 'payment'
    ) return unavailable('unsupported');
    if (stripeSession.payment_status === 'paid' || stripeSession.status === 'complete') {
      return unavailable('processing');
    }
    if (stripeSession.status === 'expired') {
      if (!await finalizeExpiredCheckout(service, session.id)) {
        return privateCheckoutJson({ error: 'The expired checkout could not be finalized safely' }, { status: 503 });
      }
      return privateCheckoutJson({ data: { canReviewCart: true }, error: null });
    }
    if (stripeSession.status !== 'open' || stripeSession.payment_status !== 'unpaid') return unavailable('unsupported');

    const checkoutIsActive = new Date(session.expires_at).getTime() > Date.now()
      && ['pending_payment', 'requires_action'].includes(session.status);
    if (checkoutIsActive) {
      return privateCheckoutJson({ data: { canReviewCart: false, reason: 'active' }, error: null });
    }

    try {
      await stripe.checkout.sessions.expire(payment.provider_payment_id);
      if (!await finalizeExpiredCheckout(service, session.id)) {
        return privateCheckoutJson({ error: 'The expired checkout could not be finalized safely' }, { status: 503 });
      }
      return privateCheckoutJson({ data: { canReviewCart: true }, error: null });
    } catch {
      // A payment can complete between retrieval and expiration. Re-read Stripe
      // before allowing a retry so the user is never encouraged to pay twice.
      try {
        const latestSession = await stripe.checkout.sessions.retrieve(payment.provider_payment_id);
        if (latestSession.payment_status === 'paid' || latestSession.status === 'complete') {
          return unavailable('processing');
        }
        if (latestSession.status === 'expired') {
          if (!await finalizeExpiredCheckout(service, session.id)) {
            return privateCheckoutJson({ error: 'The expired checkout could not be finalized safely' }, { status: 503 });
          }
          return privateCheckoutJson({ data: { canReviewCart: true }, error: null });
        }
      } catch {
        // Fall through to the stable unavailable response.
      }
      return privateCheckoutJson({ error: 'The old payment session could not be closed safely' }, { status: 503 });
    }
  } catch {
    return privateCheckoutJson({ error: 'Payment status is temporarily unavailable' }, { status: 503 });
  }
}
