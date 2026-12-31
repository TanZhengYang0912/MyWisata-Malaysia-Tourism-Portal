import { scheduleReceiptDelivery } from '@/lib/email/events';
import { emitOrderVendorEvent } from '@/lib/vendor-notifications/order-events';
import { privateCheckoutJson } from '@/lib/checkout/guest-session';
import type { CheckoutBuyer } from './subject';
import { NextResponse } from 'next/server';
import type { SupabaseClient, User } from '@supabase/supabase-js';
import { createServiceClient } from '@/lib/supabase/service';
import { stripe } from '@/lib/stripe';
import {
  createSimulatorPaymentSession,
  isSimulatorCheckoutProvider,
  resolveCheckoutProvider,
  type SimulatorCheckoutProvider,
} from '@/lib/payments/providers';
import { isPaymentSimulatorEnabled } from '@/lib/payments/simulator-config';
import { ToyyibPayProvider } from '@/lib/payments/toyyibpay';
import { resolvePaymentAppUrl, resolveToyyibPayActionUrl } from '@/lib/payments/app-url';
import { STRIPE_TOP_UP_MINIMUM_RM } from '@/lib/stripe/top-up-limits';

const STRIPE_MIN_CHARGE_SEN = STRIPE_TOP_UP_MINIMUM_RM * 100;
const TOYYIBPAY_MIN_CHARGE_SEN = 100;

// Shared by the cart checkout (app/api/checkout/prepare) and the event
// reserve-now checkout (app/api/events/checkout): both create the order and
// checkout session in SQL, then start the same payment flows here.

export type CheckoutPaymentPlan = {
  paymentMethod: string;
  walletSplit: boolean;
  walletReservation: boolean;
  isToyyibPay: boolean;
  simulatorProvider: SimulatorCheckoutProvider | null;
};

export type PreparedCheckout = Record<string, unknown> & {
  checkout_session_id: string;
  order_id: string;
  status: string;
};

/** Validates the method/provider pair and its requirements before any order is created. */
export function planCheckoutPayment(
  paymentMethod: string,
  paymentProvider: string | undefined,
  user: User | CheckoutBuyer,
): { ok: true; plan: CheckoutPaymentPlan } | { ok: false; response: NextResponse } {
  const contact = 'subject' in user ? user.contact : { email: user.email ?? '', phone: user.phone ?? null };
  if ('subject' in user && user.subject.kind === 'guest' && ['wallet', 'wallet_split'].includes(paymentMethod)) return { ok: false, response: privateCheckoutJson({ error: { code: 'GUEST_ACCOUNT_FEATURE_DENIED', message: 'Sign in to use a wallet.' } }, { status: 403 }) };
  let checkoutProvider;
  try {
    checkoutProvider = resolveCheckoutProvider(paymentMethod, paymentProvider);
  } catch {
    return {
      ok: false,
      response: privateCheckoutJson({
        data: null,
        error: {
          code: 'PAYMENT_PROVIDER_MISMATCH',
          message: 'The selected payment provider does not support this payment method.',
        },
      }, { status: 422 }),
    };
  }
  const simulatorProvider = isSimulatorCheckoutProvider(checkoutProvider) ? checkoutProvider : null;
  const isToyyibPay = checkoutProvider === 'toyyibpay';
  if (simulatorProvider && !isPaymentSimulatorEnabled()) {
    return {
      ok: false,
      response: privateCheckoutJson({
        data: null,
        error: {
          code: 'PAYMENT_SIMULATOR_UNAVAILABLE',
          message: 'This simulated payment method is unavailable in the current environment.',
        },
      }, { status: 503 }),
    };
  }
  if (isToyyibPay && !contact.email?.trim()) {
    return {
      ok: false,
      response: privateCheckoutJson({
        data: null,
        error: { code: 'TOYYIBPAY_EMAIL_REQUIRED', message: 'An email address is required for this payment method.' },
      }, { status: 422 }),
    };
  }
  if (isToyyibPay && !contact.phone?.trim()) {
    return {
      ok: false,
      response: privateCheckoutJson({
        data: null,
        error: { code: 'TOYYIBPAY_PHONE_REQUIRED', message: 'A phone number is required for this payment method.' },
      }, { status: 422 }),
    };
  }
  const walletSplit = paymentMethod === 'wallet_split';
  return {
    ok: true,
    plan: {
      paymentMethod,
      walletSplit,
      walletReservation: walletSplit || paymentMethod === 'wallet',
      isToyyibPay,
      simulatorProvider,
    },
  };
}

/** Starts payment for a prepared checkout session: wallet, ToyyibPay, simulator or Stripe. */
export async function startCheckoutPayment({ db, user, prepared, total, plan }: {
  db: SupabaseClient;
  user: User | CheckoutBuyer;
  request: Request;
  prepared: PreparedCheckout;
  total: number;
  plan: CheckoutPaymentPlan;
}): Promise<NextResponse> {
  if (!['pending_payment', 'requires_action', 'paid'].includes(prepared.status)) return privateCheckoutJson({ error: { code: 'CHECKOUT_CLOSED', message: 'This checkout has closed. Check your order before paying again.' } }, { status: 409 });
  const buyer: CheckoutBuyer = 'subject' in user ? user : { subject: { kind: 'account', userId: user.id }, contact: { email: user.email ?? '', phone: user.phone ?? null, name: typeof user.user_metadata?.full_name === 'string' ? user.user_metadata.full_name : null } };
  const { paymentMethod, walletSplit, walletReservation, isToyyibPay, simulatorProvider } = plan;
  const releasePreparedCheckout = async (checkoutSessionId: string) => {
    const { error: releaseError } = await createServiceClient().rpc('finalize_checkout', {
      p_checkout_session_id: checkoutSessionId,
      p_outcome: 'failed',
      p_provider_payment_id: null,
      p_provider_event_id: null,
    });
    if (releaseError) {
      console.error('[start-payment] finalize_checkout release failed', {
        checkoutSessionId,
        code: typeof releaseError.code === 'string' ? releaseError.code : 'upstream_error',
      });
    }
  };
  let response: Record<string, unknown> = { ...(prepared as Record<string, unknown>), total: total };
  // A retry of a paid checkout has nothing left to reserve, and the database refuses to try.
  if (walletReservation && prepared.status !== 'paid') {
    const { data: split, error: splitError } = await db.rpc('reserve_wallet_split_checkout', {
      p_checkout_session_id: prepared.checkout_session_id,
    });
    if (splitError || !split || typeof split !== 'object') {
      await releasePreparedCheckout(prepared.checkout_session_id);
      return privateCheckoutJson({ error: { code: 'WALLET_RESERVATION_FAILED', message: 'Your wallet reservation could not be completed. Please try again.' } }, { status: 409 });
    }
    const walletAmountSen = Number(split.wallet_amount_sen);
    const reservedExternalAmountSen = Number(split.external_amount_sen);
    const reservationIsValid = Number.isSafeInteger(walletAmountSen)
      && Number.isSafeInteger(reservedExternalAmountSen)
      && walletAmountSen >= 0
      && reservedExternalAmountSen >= 0
      && walletAmountSen + reservedExternalAmountSen === Math.round(total * 100)
      && split.status === 'reserved';
    if (!reservationIsValid) {
      await releasePreparedCheckout(prepared.checkout_session_id);
      return privateCheckoutJson({ error: { code: 'WALLET_RESERVATION_INVALID', message: 'The wallet reservation could not be verified. Please refresh checkout.' } }, { status: 409 });
    }
    if (!walletSplit && reservedExternalAmountSen !== 0) {
      await releasePreparedCheckout(prepared.checkout_session_id);
      return privateCheckoutJson({
        error: { code: 'WALLET_INSUFFICIENT', message: 'Your wallet balance is not enough for this order.' },
      }, { status: 409 });
    }
    if (walletSplit && reservedExternalAmountSen > 0 && reservedExternalAmountSen < STRIPE_MIN_CHARGE_SEN) {
      await releasePreparedCheckout(prepared.checkout_session_id);
      return privateCheckoutJson({
        error: {
          code: 'STRIPE_MINIMUM_AMOUNT',
          message: `The remaining card amount must be at least RM${STRIPE_TOP_UP_MINIMUM_RM.toFixed(2)}.`,
        },
      }, { status: 422 });
    }
    response = { ...response, walletAmountSen, externalAmountSen: reservedExternalAmountSen };
  }
  const externalAmountSen = walletSplit ? Number(response.externalAmountSen) : Math.round(total * 100);
  if (isToyyibPay && prepared?.status !== 'paid' && externalAmountSen > 0 && externalAmountSen < TOYYIBPAY_MIN_CHARGE_SEN) {
    await releasePreparedCheckout(String(prepared.checkout_session_id));
    return privateCheckoutJson({
      data: null,
      error: { code: 'TOYYIBPAY_MINIMUM_AMOUNT', message: 'Online banking payments must be at least RM1.00.' },
    }, { status: 422 });
  }
  if (!isToyyibPay && !simulatorProvider && (paymentMethod === 'stripe_card' || walletSplit) && prepared?.status !== 'paid' && externalAmountSen > 0 && externalAmountSen < STRIPE_MIN_CHARGE_SEN) {
    await releasePreparedCheckout(String(prepared.checkout_session_id));
    return privateCheckoutJson({
      data: null,
      error: {
        code: 'STRIPE_MINIMUM_AMOUNT',
        message: `Card payments must be at least RM${STRIPE_TOP_UP_MINIMUM_RM.toFixed(2)}.`,
      },
    }, { status: 422 });
  }
  if (isToyyibPay && prepared?.status !== 'paid') {
    const checkoutSessionId = String(prepared.checkout_session_id);
    const provider = new ToyyibPayProvider();
    if (!provider.isConfigured()) {
      await releasePreparedCheckout(checkoutSessionId);
      return privateCheckoutJson({
        data: null,
        error: { code: 'TOYYIBPAY_UNAVAILABLE', message: 'ToyyibPay is not configured.' },
      }, { status: 503 });
    }

    let appUrl: string;
    try {
      appUrl = resolvePaymentAppUrl();
    } catch {
      await releasePreparedCheckout(checkoutSessionId);
      return privateCheckoutJson({
        data: null,
        error: { code: 'PAYMENT_APP_URL_INVALID', message: 'The payment return URL is not configured safely.' },
      }, { status: 503 });
    }

    const orderId = String(prepared.order_id);
    const service = createServiceClient();
    const { data: beginData, error: beginError } = await service.rpc('begin_toyyibpay_checkout', {
      p_checkout_session_id: checkoutSessionId,
    });
    if (beginError || !beginData || typeof beginData !== 'object') {
      await releasePreparedCheckout(checkoutSessionId);
      return privateCheckoutJson({
        data: null,
        error: { code: 'TOYYIBPAY_PREPARE_FAILED', message: 'The ToyyibPay checkout could not be prepared.' },
      }, { status: 503 });
    }

    const begin = beginData as Record<string, unknown>;
    if (begin.state === 'indeterminate') {
      return privateCheckoutJson({
        data: null,
        error: {
          code: 'TOYYIBPAY_CREATE_INDETERMINATE',
          message: 'A previous ToyyibPay bill attempt requires reconciliation before retrying.',
        },
      }, { status: 409 });
    }
    if (begin.state === 'created' && typeof begin.provider_payment_id === 'string') {
      if (
        begin.checkout_session_id !== checkoutSessionId
        || begin.order_id !== orderId
        || begin.currency !== 'MYR'
        || Number(begin.amount_sen) !== externalAmountSen
      ) {
        return privateCheckoutJson({
          data: null,
          error: { code: 'TOYYIBPAY_PREPARE_CONFLICT', message: 'The provider checkout does not match this order.' },
        }, { status: 409 });
      }
      try {
        return privateCheckoutJson({
          data: { ...response, toyyibpayUrl: resolveToyyibPayActionUrl(begin.provider_payment_id) },
          error: null,
        });
      } catch {
        return privateCheckoutJson({
          data: null,
          error: { code: 'TOYYIBPAY_UNAVAILABLE', message: 'ToyyibPay is not configured.' },
        }, { status: 503 });
      }
    }

    const amountSen = Number(begin.amount_sen);
    if (
      begin.state !== 'ready'
      || begin.checkout_session_id !== checkoutSessionId
      || begin.order_id !== orderId
      || begin.currency !== 'MYR'
      || amountSen !== externalAmountSen
      || !Number.isSafeInteger(amountSen)
      || amountSen <= 0
    ) {
      return privateCheckoutJson({
        data: null,
        error: { code: 'TOYYIBPAY_PREPARE_CONFLICT', message: 'The provider checkout does not match this order.' },
      }, { status: 409 });
    }

    let billItems: Array<{ name: string; quantity: number }> | undefined;
    if (typeof service.from === 'function') {
      try {
        const { data: orderItems, error: itemsError } = await service
          .from('order_items')
          .select('title,quantity')
          .eq('order_id', orderId)
          .limit(50);
        if (!itemsError && Array.isArray(orderItems) && orderItems.length > 0) {
          billItems = orderItems.map((row) => ({
            name: typeof row.title === 'string' ? row.title : '',
            quantity: Number(row.quantity) || 0,
          }));
        }
      } catch {
        // Non-fatal: fall back to the full order ID in ToyyibPay billDescription.
      }
    }

    let providerSession;
    try {
      providerSession = await provider.createPayment({
        checkoutSessionId,
        orderId,
        amountSen,
        currency: 'MYR',
        customer: {
          name: buyer.contact.name ?? buyer.contact.email.split('@')[0],
          email: buyer.contact.email,
          phone: buyer.contact.phone!,
        },
        returnUrl: `${appUrl}/customer/orders/${orderId}`,
        callbackUrl: `${appUrl}/api/payments/toyyibpay/callback`,
        ...(billItems ? { items: billItems } : {}),
        ...(typeof prepared.expires_at === 'string' && prepared.expires_at.trim()
          ? { expiresAt: prepared.expires_at }
          : {}),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (message === 'toyyibpay_not_configured' || message === 'toyyibpay_invalid_request') {
        await releasePreparedCheckout(checkoutSessionId);
        return privateCheckoutJson({
          data: null,
          error: { code: 'TOYYIBPAY_UNAVAILABLE', message: 'ToyyibPay could not create the payment bill.' },
        }, { status: 503 });
      }
      return privateCheckoutJson({
        data: null,
        error: { code: 'TOYYIBPAY_PREPARE_FAILED', message: 'ToyyibPay could not create the payment bill.' },
      }, { status: 503 });
    }

    const persistToyyibPayAttempt = async () => service.rpc('complete_toyyibpay_checkout', {
      p_checkout_session_id: checkoutSessionId,
      p_provider_payment_id: providerSession.providerPaymentId,
    });
    const isPersisted = (data: unknown, err: unknown) =>
      !err
      && data
      && typeof data === 'object'
      && (data as Record<string, unknown>).state === 'created'
      && (data as Record<string, unknown>).provider_payment_id === providerSession.providerPaymentId;

    let { data: completeData, error: completeError } = await persistToyyibPayAttempt();
    if (!isPersisted(completeData, completeError)) {
      ({ data: completeData, error: completeError } = await persistToyyibPayAttempt());
    }
    if (!isPersisted(completeData, completeError)) {
      let deactivation: 'deactivated' | 'unavailable' = 'unavailable';
      if (typeof provider.deactivateBill === 'function') {
        deactivation = await provider.deactivateBill(providerSession.providerPaymentId).catch(() => 'unavailable' as const);
      }
      if (deactivation !== 'deactivated') {
        console.error('[start-payment] orphaned ToyyibPay bill could not be deactivated', {
          checkoutSessionId,
          orderId,
          billCode: providerSession.providerPaymentId,
        });
      }
      return privateCheckoutJson({
        data: null,
        error: {
          code: 'TOYYIBPAY_CREATE_INDETERMINATE',
          message: 'The ToyyibPay bill was created but could not be attached automatically.',
        },
      }, { status: 503 });
    }

    return privateCheckoutJson({
      data: { ...response, toyyibpayUrl: providerSession.actionUrl },
      error: null,
    });
  }
  if (simulatorProvider && prepared?.status !== 'paid') {
    const checkoutSessionId = String(prepared.checkout_session_id);
    const simulatorSession = createSimulatorPaymentSession({
      checkoutSessionId,
      provider: simulatorProvider,
      expiresAt: typeof prepared.expires_at === 'string' && prepared.expires_at.trim()
        ? prepared.expires_at
        : new Date(Date.now() + 15 * 60 * 1000).toISOString(),
      secret: process.env.PAYMENT_SIMULATOR_WEBHOOK_SECRET ?? '',
    });
    const service = createServiceClient();
    const { error: paymentUpdateError } = await service.from('payments').update({
      provider: simulatorProvider,
      provider_payment_id: simulatorSession.providerPaymentId,
      status: 'requires_action',
      updated_at: new Date().toISOString(),
    }).eq('order_id', prepared.order_id);
    const { error: sessionUpdateError } = await service.from('checkout_sessions').update({
      status: 'requires_action',
      updated_at: new Date().toISOString(),
    }).eq('id', checkoutSessionId);
    if (paymentUpdateError || sessionUpdateError) {
      await releasePreparedCheckout(checkoutSessionId);
      return privateCheckoutJson({
        data: null,
        error: {
          code: 'PAYMENT_SIMULATOR_PREPARE_FAILED',
          message: 'The simulated provider session could not be prepared.',
        },
      }, { status: 503 });
    }
    return privateCheckoutJson({
      data: { ...response, simulatorUrl: simulatorSession.actionUrl },
      error: null,
    });
  }
  if ((paymentMethod === 'stripe_card' || walletSplit) && prepared?.status !== 'paid' && externalAmountSen > 0) {
    const checkoutSessionId = String(prepared.checkout_session_id);
    let origin: string;
    try { origin = resolvePaymentAppUrl(); } catch {
      await releasePreparedCheckout(checkoutSessionId);
      return privateCheckoutJson({error:{code:'PAYMENT_APP_URL_INVALID',message:'The payment return URL is not configured safely.'}},{status:503});
    }
    const orderId = String(prepared.order_id);
    const service = createServiceClient();

    // The order number customers see everywhere else. A retry must send Stripe exactly the same text, so a
    // failed lookup stops here instead of falling back to another name.
    const { data: orderRow, error: orderRowError } = await service.from('orders').select('display_id').eq('id', orderId).maybeSingle();
    if (orderRowError) {
      return privateCheckoutJson({
        data: null,
        error: { code: 'STRIPE_PREPARE_FAILED', message: 'The payment session could not be prepared. Please try again.' },
      }, { status: 503 });
    }

    const { data: beginData, error: beginError } = await service.rpc('begin_stripe_checkout', {
      p_checkout_session_id: checkoutSessionId,
    });
    if (beginError || !beginData || typeof beginData !== 'object') {
      await releasePreparedCheckout(checkoutSessionId);
      return privateCheckoutJson({
        data: null,
        error: { code: 'STRIPE_PREPARE_FAILED', message: 'The payment session could not be prepared. Please try again.' },
      }, { status: 503 });
    }

    const begin = beginData as Record<string, unknown>;
    if (begin.state === 'indeterminate') {
      return privateCheckoutJson({
        data: null,
        error: {
          code: 'STRIPE_CREATE_INDETERMINATE',
          message: 'Your payment session is already being prepared. Please wait a moment and try again.',
        },
      }, { status: 409 });
    }

    if (begin.state === 'created' && typeof begin.provider_payment_id === 'string') {
      if (
        begin.checkout_session_id !== checkoutSessionId
        || begin.order_id !== orderId
        || begin.currency !== 'MYR'
        || Number(begin.amount_sen) !== externalAmountSen
      ) {
        return privateCheckoutJson({
          data: null,
          error: { code: 'STRIPE_PREPARE_CONFLICT', message: 'The payment session does not match this order.' },
        }, { status: 409 });
      }
      try {
        const existing = await stripe.checkout.sessions.retrieve(begin.provider_payment_id);
        if (existing.payment_status === 'paid' || existing.status === 'complete') {
          return privateCheckoutJson({
            data: null,
            error: { code: 'CHECKOUT_CLOSED', message: 'This checkout has already been paid. Check your order status.' },
          }, { status: 409 });
        }
        if (existing.status === 'open' && existing.payment_status === 'unpaid' && existing.url) {
          return privateCheckoutJson({ data: { ...response, stripeUrl: existing.url }, error: null });
        }
        return privateCheckoutJson({
          data: null,
          error: { code: 'CHECKOUT_CLOSED', message: 'This payment session is no longer active. Please refresh checkout.' },
        }, { status: 409 });
      } catch {
        return privateCheckoutJson({
          data: null,
          error: { code: 'STRIPE_PREPARE_FAILED', message: 'Unable to resume your payment session. Please try again.' },
        }, { status: 503 });
      }
    }

    const amountSen = Number(begin.amount_sen);
    if (
      begin.state !== 'ready'
      || begin.checkout_session_id !== checkoutSessionId
      || begin.order_id !== orderId
      || begin.currency !== 'MYR'
      || amountSen !== externalAmountSen
      || !Number.isSafeInteger(amountSen)
      || amountSen <= 0
    ) {
      return privateCheckoutJson({
        data: null,
        error: { code: 'STRIPE_PREPARE_CONFLICT', message: 'The payment session does not match this order.' },
      }, { status: 409 });
    }

    // Use the DB-persisted provider_expires_at so idempotent retries send the exact same
    // expires_at parameter to Stripe and never fail with 400 IdempotencyError.
    const persistedExpiry = Number(begin.provider_expires_at);
    const stripeExpiresAt = Number.isSafeInteger(persistedExpiry) && persistedExpiry > Math.floor(Date.now() / 1000)
      ? persistedExpiry
      : Math.floor(Date.now() / 1000) + 35 * 60;
    let stripeSession;
    try {
      stripeSession = await stripe.checkout.sessions.create({
        mode: 'payment',
        payment_method_types: ['card'],
        expires_at: stripeExpiresAt,
        line_items: [{
          price_data: {
            currency: 'myr',
            unit_amount: amountSen,
            product_data: { name: `MYLawatan order ${orderRow?.display_id ?? orderId.slice(0, 8)}` },
          },
          quantity: 1,
        }],
        metadata: { ...(buyer.subject.kind === 'account' ? { user_id: buyer.subject.userId } : { guest_subject_id: buyer.subject.guestSubjectId }), subject_kind: buyer.subject.kind, checkout_session_id: checkoutSessionId, order_id: orderId, payment_kind: 'order' },
        success_url: `${origin}/customer/checkout/success?stripe_session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${origin}/customer/checkout?stripe_cancelled=1`,
      }, {
        idempotencyKey: `stripe-checkout:${checkoutSessionId}`,
      });
    } catch (stripeError) {
      const errorCode = stripeError && typeof stripeError === 'object' && 'code' in stripeError ? String(stripeError.code) : '';
      const errorType = stripeError && typeof stripeError === 'object' && 'type' in stripeError ? String(stripeError.type) : '';
      const errorStatus = stripeError && typeof stripeError === 'object' && 'statusCode' in stripeError ? Number(stripeError.statusCode) : 0;
      // Narrow immediate release to explicit pre-session HTTP 400 / amount_too_small rejections.
      if (errorCode === 'amount_too_small' || (errorType === 'StripeInvalidRequestError' && errorStatus === 400)) {
        await releasePreparedCheckout(checkoutSessionId);
        return privateCheckoutJson({
          data: null,
          error: {
            code: errorCode === 'amount_too_small' ? 'STRIPE_MINIMUM_AMOUNT' : 'STRIPE_REQUEST_INVALID',
            message: errorCode === 'amount_too_small'
              ? `Card payments must be at least RM${STRIPE_TOP_UP_MINIMUM_RM.toFixed(2)}.`
              : 'Stripe rejected this payment request. Please check your order and try again.',
          },
        }, { status: 422 });
      }
      return privateCheckoutJson({
        data: null,
        error: { code: 'STRIPE_PREPARE_FAILED', message: 'Stripe could not create the payment session. Please try again.' },
      }, { status: 503 });
    }

    const { data: completeData, error: completeError } = await service.rpc('complete_stripe_checkout', {
      p_checkout_session_id: checkoutSessionId,
      p_provider_payment_id: stripeSession.id,
    });
    if (
      completeError
      || !completeData
      || typeof completeData !== 'object'
      || (completeData as Record<string, unknown>).state !== 'created'
      || (completeData as Record<string, unknown>).provider_payment_id !== stripeSession.id
    ) {
      if (completeError?.message?.includes('checkout_terminal_conflict')) {
        await stripe.checkout.sessions.expire(stripeSession.id).catch(() => {});
      } else {
        console.error('[start-payment] complete_stripe_checkout failed; session left for reconciliation', {
          checkoutSessionId,
          orderId,
          stripeSessionId: stripeSession.id,
          code: typeof completeError?.code === 'string' ? completeError.code : 'upstream_error',
        });
      }
      return privateCheckoutJson({
        data: null,
        error: {
          code: 'PAYMENT_SESSION_PERSIST_FAILED',
          message: 'The payment session could not be linked to this order. Please retry checkout.',
        },
      }, { status: 503 });
    }

    return privateCheckoutJson({ data: { ...response, stripeUrl: stripeSession.url }, error: null });
  }
  if (prepared.status === 'paid') {
    scheduleReceiptDelivery();
    // Nothing left to pay (free item or fully covered), so no later payment step will tell the shop.
    // The event key is the same as in those steps: a repeated request adds no second notice.
    await emitOrderVendorEvent({
      serviceDb: createServiceClient(),
      orderId: prepared.order_id,
      eventKey: `order:paid:${prepared.order_id}`,
      type: 'vendor_order_created',
      title: 'New order received',
      body: (orderReference) => `Order ${orderReference} has been paid and is ready for fulfilment.`,
    }).catch((notificationError) => console.error('[vendor-notifications] confirmed order event failed', notificationError));
  }
  return privateCheckoutJson({ data: response, error: null });
}
