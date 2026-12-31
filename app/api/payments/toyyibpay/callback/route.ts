import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import { enqueueUserTransactionEmail, scheduleReceiptDelivery } from '@/lib/email/events';
import { resolveToyyibPayEnvironment } from '@/lib/payments/app-url';
import { verifyToyyibPayCallback } from '@/lib/payments/toyyibpay';
import { createServiceClient } from '@/lib/supabase/service';
import { emitOrderVendorEvent } from '@/lib/vendor-notifications/order-events';
import { readBoundedText, RequestBodyError } from '@/lib/validation/request-body';
import { toSen } from '@/lib/wallet/amounts';

export const dynamic = 'force-dynamic';
const MAX_CALLBACK_BODY_BYTES = 16_384;

type SettlementResult = {
  checkout_session_id: string;
  order_id: string;
  user_id: string | null;
  status: string;
  idempotent: boolean;
};

function singleFormField(form: URLSearchParams, name: string, maxLength: number): string | null {
  const values = form.getAll(name);
  if (values.length !== 1) return null;
  const value = values[0]?.trim() ?? '';
  return value && value.length <= maxLength ? value : null;
}

export async function POST(request: Request) {
  let rawBody: string;
  try {
    rawBody = await readBoundedText(request, MAX_CALLBACK_BODY_BYTES);
  } catch (err) {
    if (err instanceof RequestBodyError && err.code === 'too_large') {
      return NextResponse.json({ error: 'Callback payload too large' }, { status: 413 });
    }
    return NextResponse.json({ error: 'Invalid ToyyibPay callback' }, { status: 400 });
  }
  const form = new URLSearchParams(rawBody);
  const refno = singleFormField(form, 'refno', 253);
  const status = singleFormField(form, 'status', 1);
  const billcode = singleFormField(form, 'billcode', 8);
  const checkoutSessionId = singleFormField(form, 'order_id', 36);
  const amount = singleFormField(form, 'amount', 32);
  const receivedHash = singleFormField(form, 'hash', 32);
  const amountSen = amount ? toSen(amount) : null;

  if (
    !refno
    || !/^[A-Za-z0-9_-]{1,253}$/.test(refno)
    || !status
    || !['1', '2', '3'].includes(status)
    || !billcode
    || !/^[A-Za-z0-9]{8}$/.test(billcode)
    || !checkoutSessionId
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(checkoutSessionId)
    || amountSen === null
    || !receivedHash
  ) {
    return NextResponse.json({ error: 'Invalid ToyyibPay callback' }, { status: 400 });
  }

  const secret = (process.env.TOYYIBPAY_USER_SECRET_KEY ?? '').trim();
  if (!verifyToyyibPayCallback({
    userSecretKey: secret,
    status,
    orderId: checkoutSessionId,
    refno,
    receivedHash,
  })) {
    return NextResponse.json({ error: 'Invalid ToyyibPay callback' }, { status: 400 });
  }
  const env = resolveToyyibPayEnvironment();
  if (!env) {
    return NextResponse.json({ error: 'ToyyibPay environment unavailable' }, { status: 503 });
  }

  const service = createServiceClient();
  const { data: checkout, error: checkoutError } = await service
    .from('checkout_sessions')
    .select('id,order_id,user_id,currency,total_amount,status,payment_method')
    .eq('id', checkoutSessionId)
    .maybeSingle();
  if (checkoutError) {
    return NextResponse.json({ error: 'Unable to verify checkout' }, { status: 503 });
  }
  if (!checkout) return NextResponse.json({ error: 'Checkout not found' }, { status: 404 });

  const { data: payment, error: paymentError } = await service
    .from('payments')
    .select('provider,provider_payment_id,amount')
    .eq('order_id', checkout.order_id)
    .eq('provider', 'toyyibpay')
    .eq('provider_payment_id', billcode)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (paymentError) {
    return NextResponse.json({ error: 'Unable to verify payment' }, { status: 503 });
  }
  if (!payment) return NextResponse.json({ error: 'Payment not found' }, { status: 404 });

  const expectedAmountSen = Math.round(Number(payment.amount) * 100);
  const expectedCheckoutAmountSen = Math.round(Number(checkout.total_amount) * 100);
  if (
    checkout.payment_method !== 'bank_transfer'
    || checkout.currency !== 'MYR'
    || payment.provider !== 'toyyibpay'
    || payment.provider_payment_id !== billcode
    || !Number.isSafeInteger(expectedAmountSen)
    || !Number.isSafeInteger(expectedCheckoutAmountSen)
    || expectedAmountSen !== amountSen
    || expectedCheckoutAmountSen !== amountSen
  ) {
    return NextResponse.json({ error: 'ToyyibPay evidence does not match checkout' }, { status: 409 });
  }

  const outcome = status === '1' ? 'succeeded' : status === '2' ? 'pending' : 'failed';
  if (outcome === 'succeeded' && env.isProduction) {
    const { error: envError } = await service.rpc('mark_checkout_payment_environment', {
      p_checkout_session_id: checkoutSessionId,
      p_provider_payment_id: billcode,
      p_is_live: true,
    });
    if (envError) {
      return NextResponse.json({ error: 'Unable to record verified payment environment' }, { status: 500 });
    }
  }
  const { data, error } = await service.rpc('settle_provider_checkout', {
    p_checkout_session_id: checkoutSessionId,
    p_provider: 'toyyibpay',
    p_outcome: outcome,
    p_provider_payment_id: billcode,
    p_provider_event_id: `${refno}:${status}`,
    p_payload_sha256: createHash('sha256').update(rawBody).digest('hex'),
    p_amount_sen: amountSen,
    p_currency: 'MYR',
  });
  if (error || !data) {
    const msg = error?.message?.toLowerCase() ?? '';
    const conflict = msg.includes('mismatch') || msg.includes('not_found') || msg.includes('conflict');
    return NextResponse.json({ error: 'Unable to settle ToyyibPay callback' }, { status: conflict ? 409 : 503 });
  }

  const result = data as SettlementResult;
  if (outcome === 'succeeded' && result.status === 'payment_exception') {
    console.error('[toyyibpay-callback] payment_exception requires manual refund review', {
      checkoutSessionId,
      orderId: result.order_id,
      billcode,
      refno,
      amountSen,
    });
  }
  if (outcome === 'succeeded' && !result.idempotent && result.status === 'paid') {
    try {
      if (result.user_id) {
        await enqueueUserTransactionEmail({
          userId: result.user_id,
          eventType: 'checkout_succeeded',
          eventKey: `toyyibpay-checkout:${refno}:${status}`,
          reference: billcode,
          amountRm: amountSen / 100,
          orderId: result.order_id,
        });
      } else {
        scheduleReceiptDelivery();
      }
    } catch (emailError) {
      console.error('[toyyibpay-callback] checkout email enqueue failed', emailError);
    }
    try {
      await emitOrderVendorEvent({
        serviceDb: service,
        orderId: result.order_id,
        eventKey: `order:paid:${result.order_id}`,
        type: 'vendor_order_created',
        title: 'New order received',
        body: (orderReference) => `Order ${orderReference} has been paid and is ready for fulfilment.`,
        email: true,
      });
    } catch (notificationError) {
      console.error('[toyyibpay-callback] vendor order event failed', notificationError);
    }
  }

  return NextResponse.json({ received: true, status: result.status, idempotent: Boolean(result.idempotent) });
}
