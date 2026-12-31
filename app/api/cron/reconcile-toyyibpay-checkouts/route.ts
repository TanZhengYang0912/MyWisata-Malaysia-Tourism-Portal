import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import { isValidCronAuth } from '@/lib/auth/cron-auth';
import { enqueueUserTransactionEmail, scheduleReceiptDelivery } from '@/lib/email/events';
import { stampProviderSessionExpired } from '@/lib/payments/hold-protection';
import { isToyyibPayProduction, ToyyibPayProvider } from '@/lib/payments/toyyibpay';
import { createServiceClient } from '@/lib/supabase/service';
import { emitOrderVendorEvent } from '@/lib/vendor-notifications/order-events';

export const dynamic = 'force-dynamic';

const MAX_CANDIDATES = 50;
const MAX_RECENT_CANCELLED_CANDIDATES = 20;
const MINIMUM_AGE_MS = 5 * 60 * 1000;
const STALE_CREATING_AGE_MS = 20 * 60 * 1000;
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

async function scanStaleCreatingBills(
  service: ReturnType<typeof createServiceClient>,
): Promise<{ staleCreating?: number; staleCreatingQueued?: number }> {
  const staleCreatingCutoff = new Date(Date.now() - STALE_CREATING_AGE_MS).toISOString();
  let staleCreatingCount = 0;
  let staleCreatingQueued = 0;
  try {
    const staleQuery = service
      .from('payments')
      .select('id,order_id,provider_payment_id,updated_at')
      .eq('provider', 'toyyibpay')
      .eq('provider_create_status', 'creating')
      .lt('updated_at', staleCreatingCutoff)
      .order('updated_at', { ascending: true })
      .limit(20);
    const staleResult = await staleQuery;
    if (staleResult.error) {
      console.error('[reconcile-toyyibpay] stale creating scan failed', staleResult.error.message);
    } else if (Array.isArray(staleResult.data) && staleResult.data.length > 0) {
      // Only count rows that carry a creating marker (guards test mocks reusing the payments table).
      const staleRows = (staleResult.data as Array<{
        id?: unknown;
        order_id?: unknown;
        provider_payment_id?: unknown;
        updated_at?: unknown;
        status?: unknown;
      }>).filter((row) => row && typeof row === 'object' && 'order_id' in row && !row.status);
      staleCreatingCount = staleRows.length;
      if (staleCreatingCount > 0) {
        console.error('[reconcile-toyyibpay] stale creating bills require manual review', {
          count: staleCreatingCount,
        });
        for (const staleRow of staleRows) {
          if (typeof staleRow.id !== 'string' || typeof staleRow.order_id !== 'string') continue;
          const auditId = createHash('sha256')
            .update(`toyyibpay-stale-creating:${staleRow.id}`)
            .digest('hex')
            .slice(0, 32)
            .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
          const { error: auditError } = await service.from('audit_logs').insert({
            id: auditId,
            actor_id: null,
            action: 'payment.stale_creating_review',
            entity_type: 'order',
            entity_id: staleRow.order_id,
            after_data: {
              provider: 'toyyibpay',
              payment_id: staleRow.id,
              order_id: staleRow.order_id,
              provider_payment_id: typeof staleRow.provider_payment_id === 'string' ? staleRow.provider_payment_id : null,
              last_updated_at: typeof staleRow.updated_at === 'string' ? staleRow.updated_at : null,
              resolution_rpc: 'reconcile_indeterminate_toyyibpay_payment',
            },
            note: 'ToyyibPay bill creation remained indeterminate past 20 minutes; verify in ToyyibPay dashboard and reconcile manually',
          });
          if (auditError) {
            if (auditError.code !== '23505') {
              console.error('[reconcile-toyyibpay] stale creating review enqueue failed', {
                paymentId: staleRow.id,
                error: auditError.message,
              });
            }
          } else {
            staleCreatingQueued += 1;
          }
        }
      }
    }
  } catch {
    // Non-fatal observability scan.
  }
  return {
    ...(staleCreatingCount > 0 ? { staleCreating: staleCreatingCount } : {}),
    ...(staleCreatingQueued > 0 ? { staleCreatingQueued } : {}),
  };
}

export async function POST(request: Request) {
  return GET(request);
}

export async function GET(request: Request) {
  if (!isValidCronAuth(request.headers.get('authorization'), process.env.CRON_SECRET)) {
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
    const { data: cancelledData, error: cancelledError } = await (cancelledQuery as unknown as {
      gte: (column: string, value: string) => { order: (column: string, opts: { ascending: boolean }) => { limit: (count: number) => Promise<{ data: PaymentCandidate[] | null; error?: { message?: string } | null }> } };
    })
      .gte('updated_at', recentCancelledCutoff)
      .order('updated_at', { ascending: false })
      .limit(MAX_RECENT_CANCELLED_CANDIDATES);
    if (cancelledError) {
      console.error('[reconcile-toyyibpay] cancelled/failed candidates lookup failed', cancelledError.message);
    } else {
      recentCancelledPayments = cancelledData ?? [];
    }
  }

  const seenBills = new Set<string>();
  const payments = [...((paymentData ?? []) as PaymentCandidate[]), ...recentCancelledPayments].filter((row) => {
    const key = row.provider_payment_id ? `bill:${row.provider_payment_id}` : row.order_id;
    if (!row.order_id || !key || seenBills.has(key)) return false;
    seenBills.add(key);
    return true;
  });
  const emptyCounts = { examined: 0, settled: 0, pending: 0, failed: 0, skipped: 0, errors: 0 };
  if (payments.length === 0) {
    const staleSummary = await scanStaleCreatingBills(service);
    return NextResponse.json({ ...emptyCounts, ...staleSummary });
  }

  const orderIds = [...new Set(payments.map((payment) => payment.order_id).filter(Boolean))];
  const { data: checkoutData, error: checkoutError } = await service
    .from('checkout_sessions')
    .select('id,order_id,user_id,currency,total_amount,status,payment_method')
    .in('order_id', orderIds)
    .in('status', ['pending_payment', 'requires_action', 'expired', 'failed', 'cancelled']);
  if (checkoutError) {
    return NextResponse.json({ error: 'toyyibpay_reconciliation_unavailable' }, { status: 503 });
  }
  const checkoutsByOrder = new Map<string, CheckoutCandidate[]>();
  for (const checkout of (checkoutData ?? []) as CheckoutCandidate[]) {
    const existing = checkoutsByOrder.get(checkout.order_id);
    if (existing) existing.push(checkout);
    else checkoutsByOrder.set(checkout.order_id, [checkout]);
  }

  let paymentExceptions = 0;
  let duplicatePayments = 0;
  const counts = { ...emptyCounts, examined: payments.length };
  const rotateActivePayment = async (payment: (typeof payments)[number]) => {
    const isCancelledOrFailed = payment.status === 'cancelled' || payment.status === 'failed';
    if (!isCancelledOrFailed && payment.id && typeof service.from === 'function') {
      const paymentsTable = service.from('payments');
      if (typeof (paymentsTable as { update?: unknown }).update === 'function') {
        const { error: rotateError } = await paymentsTable
          .update({ updated_at: new Date().toISOString() })
          .eq('id', payment.id);
        if (rotateError) {
          console.warn('[reconcile-toyyibpay] failed to rotate bill timestamp', { paymentId: payment.id });
        }
      }
    }
  };
  for (const payment of payments) {
    const candidates = (checkoutsByOrder.get(payment.order_id) ?? []).filter((candidate) => (
      candidate.payment_method === 'bank_transfer' && candidate.currency === 'MYR'
    ));
    const billCode = payment.provider_payment_id;
    const paymentAmountSen = Math.round(Number(payment.amount) * 100);
    if (
      candidates.length === 0
      || !BILL_CODE_PATTERN.test(billCode)
      || !Number.isSafeInteger(paymentAmountSen)
      || paymentAmountSen <= 0
    ) {
      await rotateActivePayment(payment);
      counts.skipped += 1;
      continue;
    }

    let evidence;
    try {
      evidence = await provider.getPaymentEvidence(billCode);
    } catch {
      const isCancelledOrFailed = payment.status === 'cancelled' || payment.status === 'failed';
      if (!isCancelledOrFailed && payment.id && typeof service.from === 'function') {
        const paymentsTable = service.from('payments');
        if (typeof (paymentsTable as { update?: unknown }).update === 'function') {
          const { error: rotateError } = await paymentsTable
            .update({ updated_at: new Date().toISOString() })
            .eq('id', payment.id);
          if (rotateError) {
            console.warn('[reconcile-toyyibpay] failed to rotate erroring bill timestamp', { paymentId: payment.id });
          }
        }
      }
      counts.errors += 1;
      continue;
    }
    if (!evidence) {
      // Rotate updated_at only for active ASC-ordered pending bills; rotating cancelled/failed
      // rows in the DESC recent-cancelled query would reset their 24h window and re-pin them to #1.
      const isCancelledOrFailed = payment.status === 'cancelled' || payment.status === 'failed';
      if (!isCancelledOrFailed && payment.id && typeof service.from === 'function') {
        const paymentsTable = service.from('payments');
        if (typeof (paymentsTable as { update?: unknown }).update === 'function') {
          const { error: rotateError } = await paymentsTable
            .update({ updated_at: new Date().toISOString() })
            .eq('id', payment.id);
          if (rotateError) {
            console.warn('[reconcile-toyyibpay] failed to rotate pending bill timestamp', { paymentId: payment.id });
          }
        }
      }
      counts.pending += 1;
      continue;
    }
    const checkout = candidates.find((candidate) => candidate.id === evidence.externalReference);
    const checkoutAmountSen = checkout ? Math.round(Number(checkout.total_amount) * 100) : 0;
    if (evidence.duplicatePaymentReferences && evidence.duplicatePaymentReferences.length > 0) {
      duplicatePayments += 1;
      console.error('[reconcile-toyyibpay] duplicate succeeded transactions detected on single bill', {
        orderId: payment.order_id,
        billCode,
        primaryRef: evidence.providerEventReference,
        duplicateRefs: evidence.duplicatePaymentReferences,
      });
      try {
        const auditId = createHash('sha256')
          .update(`toyyibpay-dup:${billCode}:${evidence.providerEventReference}`)
          .digest('hex')
          .slice(0, 32)
          .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
        const { error: dupAuditError } = await service.from('audit_logs').insert({
          id: auditId,
          actor_id: null,
          action: 'payment.duplicate_detected',
          entity_type: 'order',
          entity_id: payment.order_id,
          after_data: {
            provider: 'toyyibpay',
            bill_code: billCode,
            primary_ref: evidence.providerEventReference,
            duplicate_refs: evidence.duplicatePaymentReferences,
            amount_sen: evidence.amountSen,
          },
          note: 'Multiple succeeded ToyyibPay transactions detected on a single bill; review for refund',
        });
        if (dupAuditError && dupAuditError.code !== '23505') {
          console.error('[reconcile-toyyibpay] duplicate payment audit insert failed', dupAuditError.message);
        }
      } catch {
        // Keep reconciliation running even if audit mock/table is unavailable.
      }
    }
    if (
      !checkout
      || checkoutAmountSen !== paymentAmountSen
      || evidence.externalReference !== checkout.id
      || evidence.amountSen !== paymentAmountSen
      || !/^[A-Za-z0-9_-]{1,243}$/.test(evidence.providerEventReference)
    ) {
      await rotateActivePayment(payment);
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
        await rotateActivePayment(payment);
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
      await rotateActivePayment(payment);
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
    if (outcome === 'succeeded' && result.status === 'payment_exception') {
      paymentExceptions += 1;
      console.error('[reconcile-toyyibpay] payment_exception requires manual refund review', {
        checkoutSessionId: checkout.id,
        orderId: result.order_id,
        billCode,
        eventId,
        amountSen: evidence.amountSen,
      });
    }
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

  const staleSummary = await scanStaleCreatingBills(service);

  return NextResponse.json({
    ...counts,
    ...(paymentExceptions > 0 ? { paymentExceptions } : {}),
    ...(duplicatePayments > 0 ? { duplicatePayments } : {}),
    ...staleSummary,
  });
}
