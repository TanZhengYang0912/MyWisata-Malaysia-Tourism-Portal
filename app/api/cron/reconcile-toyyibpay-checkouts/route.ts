import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import { enqueueUserTransactionEmail, scheduleReceiptDelivery } from '@/lib/email/events';
import { stampProviderSessionExpired } from '@/lib/payments/hold-protection';
import { isToyyibPayProduction, ToyyibPayProvider } from '@/lib/payments/toyyibpay';
import { createServiceClient } from '@/lib/supabase/service';
import { emitOrderVendorEvent } from '@/lib/vendor-notifications/order-events';

export const dynamic = 'force-dynamic';

const MAX_CANDIDATES = 50;
const MAX_RECENT_CANCELLED_CANDIDATES = 20;
const MINIMUM_AGE_MS = 5 * 60 * 1000;
const RECENT_CANCELLED_WINDOW_MS = 24 * 60 * 60 * 1000;
const BILL_CODE_PATTERN = /^[A-Za-z0-9]{8}$/;

type PaymentCandidate = {
  id?: string;
  order_id: string;
  provider_payment_id: string;
  amount: number | string;
  status?: string;
};

type CheckoutCandidate = {
  id: string;
  order_id: string;
  user_id: string | null;
  currency: string;
  total_amount: number | string;
  status: string;
  payment_method: string;
};

type SettlementResult = {
  order_id: string;
  user_id: string | null;
  status: string;
  idempotent: boolean;
};

export async function GET(request: Request) {
  const expected = process.env.CRON_SECRET;
  if (!expected || request.headers.get('authorization') !== `Bearer ${expected}`) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  const provider = new ToyyibPayProvider();
  if (!provider.isConfigured()) {
    return NextResponse.json({ error: 'toyyibpay_reconciliation_unavailable' }, { status: 503 });
  }

  const service = createServiceClient();
  const cutoff = new Date(Date.now() - MINIMUM_AGE_MS).toISOString();
  const recentCancelledCutoff = new Date(Date.now() - RECENT_CANCELLED_WINDOW_MS).toISOString();
  const { data: paymentData, error: paymentError } = await service
    .from('payments')
    .select('id,order_id,provider_payment_id,amount,status,updated_at,provider_create_status')
    .eq('provider', 'toyyibpay')
    .eq('provider_create_status', 'created')
    .in('status', ['pending', 'requires_action'])
    .not('provider_payment_id', 'is', null)
    .lt('updated_at', cutoff)
    .order('updated_at', { ascending: true })
    .limit(MAX_CANDIDATES);
  if (paymentError) {
    return NextResponse.json({ error: 'toyyibpay_reconciliation_unavailable' }, { status: 503 });
  }

  let recentCancelledPayments: PaymentCandidate[] = [];
  let cancelledQuery = service
    .from('payments')
    .select('id,order_id,provider_payment_id,amount,status,updated_at,provider_create_status')
    .eq('provider', 'toyyibpay')
    .eq('provider_create_status', 'created')
    .in('status', ['cancelled', 'failed'])
    .not('provider_payment_id', 'is', null)
    .lt('updated_at', cutoff);
  if (typeof (cancelledQuery as { is?: unknown }).is === 'function') {
    cancelledQuery = (cancelledQuery as unknown as { is: (col: string, val: null) => typeof cancelledQuery }).is(
      'provider_session_expired_at',
      null,
    );
  }
  if (typeof (cancelledQuery as { gte?: unknown }).gte === 'function') {
    const { data: cancelledData } = await (cancelledQuery as unknown as {
      gte: (column: string, value: string) => { order: (column: string, opts: { ascending: boolean }) => { limit: (count: number) => Promise<{ data: PaymentCandidate[] | null }> } };
    })
      .gte('updated_at', recentCancelledCutoff)
      .order('updated_at', { ascending: false })
      .limit(MAX_RECENT_CANCELLED_CANDIDATES);
    recentCancelledPayments = cancelledData ?? [];
  }

  const seenOrders = new Set<string>();
  const payments = [...((paymentData ?? []) as PaymentCandidate[]), ...recentCancelledPayments].filter((row) => {
    if (!row.order_id || seenOrders.has(row.order_id)) return false;
    seenOrders.add(row.order_id);
    return true;
  });
  const emptyCounts = { examined: 0, settled: 0, pending: 0, failed: 0, skipped: 0, errors: 0 };
  if (payments.length === 0) return NextResponse.json(emptyCounts);

  const orderIds = [...new Set(payments.map((payment) => payment.order_id).filter(Boolean))];
  const { data: checkoutData, error: checkoutError } = await service
    .from('checkout_sessions')
    .select('id,order_id,user_id,currency,total_amount,status,payment_method')
    .in('order_id', orderIds)
    .in('status', ['pending_payment', 'requires_action', 'expired', 'failed', 'cancelled']);
  if (checkoutError) {
    return NextResponse.json({ error: 'toyyibpay_reconciliation_unavailable' }, { status: 503 });
  }
  const checkoutsByOrder = new Map(
    ((checkoutData ?? []) as CheckoutCandidate[]).map((checkout) => [checkout.order_id, checkout]),
  );

  const counts = { ...emptyCounts, examined: payments.length };
  for (const payment of payments) {
    const checkout = checkoutsByOrder.get(payment.order_id);
    const billCode = payment.provider_payment_id;
    const paymentAmountSen = Math.round(Number(payment.amount) * 100);
    const checkoutAmountSen = checkout ? Math.round(Number(checkout.total_amount) * 100) : 0;
    if (
      !checkout
      || checkout.payment_method !== 'bank_transfer'
      || checkout.currency !== 'MYR'
      || !BILL_CODE_PATTERN.test(billCode)
      || !Number.isSafeInteger(paymentAmountSen)
      || paymentAmountSen <= 0
      || checkoutAmountSen !== paymentAmountSen
    ) {
      counts.skipped += 1;
      continue;
    }

    let evidence;
    try {
      evidence = await provider.getPaymentEvidence(billCode);
    } catch {
      counts.errors += 1;
      continue;
    }
    if (!evidence) {
      counts.pending += 1;
      continue;
    }
    if (
      evidence.externalReference !== checkout.id
      || evidence.amountSen !== paymentAmountSen
      || !/^[A-Za-z0-9_-]{1,243}$/.test(evidence.providerEventReference)
    ) {
      counts.skipped += 1;
      continue;
    }

    const outcome = evidence.status === 'succeeded'
      ? 'succeeded'
      : evidence.status === 'pending'
        ? 'pending'
        : 'failed';
    const eventId = `reconcile:${evidence.providerEventReference}:${evidence.rawStatus}`;
    const evidenceHash = createHash('sha256').update(JSON.stringify({
      billCode,
      externalReference: evidence.externalReference,
      amountSen: evidence.amountSen,
      providerEventReference: evidence.providerEventReference,
      rawStatus: evidence.rawStatus,
    })).digest('hex');
    if (outcome === 'succeeded' && isToyyibPayProduction()) {
      const { error: envError } = await service.rpc('mark_checkout_payment_environment', {
        p_checkout_session_id: checkout.id,
        p_provider_payment_id: billCode,
        p_is_live: true,
      });
      if (envError) {
        counts.errors += 1;
        continue;
      }
    }
    const { data, error } = await service.rpc('settle_provider_checkout', {
      p_checkout_session_id: checkout.id,
      p_provider: 'toyyibpay',
      p_outcome: outcome,
      p_provider_payment_id: billCode,
      p_provider_event_id: eventId,
      p_payload_sha256: evidenceHash,
      p_amount_sen: evidence.amountSen,
      p_currency: 'MYR',
    });
    if (error || !data) {
      counts.errors += 1;
      continue;
    }

    if (outcome === 'succeeded') counts.settled += 1;
    else if (outcome === 'pending') counts.pending += 1;
    else counts.failed += 1;

    if (
      outcome === 'succeeded'
      && (payment.status === 'cancelled' || payment.status === 'failed')
      && payment.id
      && typeof service.from === 'function'
    ) {
      await stampProviderSessionExpired(service, payment.id);
    }

    const result = data as SettlementResult;
    if (outcome === 'succeeded' && !result.idempotent && result.status === 'paid') {
      try {
        if (result.user_id) {
          await enqueueUserTransactionEmail({
            userId: result.user_id,
            eventType: 'checkout_succeeded',
            eventKey: `toyyibpay-checkout:${eventId}`,
            reference: billCode,
            amountRm: evidence.amountSen / 100,
            orderId: result.order_id,
          });
        } else {
          scheduleReceiptDelivery();
        }
      } catch (emailError) {
        console.error('[reconcile-toyyibpay] checkout email enqueue failed', emailError);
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
        console.error('[reconcile-toyyibpay] vendor order event failed', notificationError);
      }
    }
  }

  return NextResponse.json(counts);
}
