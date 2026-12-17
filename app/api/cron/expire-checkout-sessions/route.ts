import { createHash } from 'node:crypto';
import { runEventOperationalJob } from '@/lib/events/operational-job';
import { NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/service';
import { log } from '@/lib/log';
import { isToyyibPayProduction, ToyyibPayProvider } from '@/lib/payments/toyyibpay';
import { stampProviderSessionExpired } from '@/lib/payments/hold-protection';
import { isStripeLiveDeployment } from '@/lib/stripe/live-mode';

export const dynamic = 'force-dynamic';

const STRIPE_SESSION_ID_PATTERN = /^cs_(?:(?:test|live)_)?[A-Za-z0-9_-]{4,128}$/;
const TOYYIBPAY_BILL_CODE_PATTERN = /^[A-Za-z0-9]{8}$/;
const TOYYIBPAY_RECONCILE_HORIZON_MS = 24 * 60 * 60 * 1000;

async function expireDanglingStripeSessions(service: ReturnType<typeof createServiceClient>): Promise<number> {
  if (!process.env.STRIPE_SECRET_KEY || typeof service.from !== 'function') return 0;
  const { data: candidates, error } = await service
    .from('payments')
    .select('id,provider_payment_id')
    .eq('provider', 'stripe')
    .in('status', ['cancelled', 'failed'])
    .not('provider_payment_id', 'is', null)
    .is('provider_session_expired_at', null)
    .order('updated_at', { ascending: true })
    .limit(25);
  if (error || !Array.isArray(candidates) || candidates.length === 0) return 0;

  const { stripe } = await import('@/lib/stripe');
  let expiredCount = 0;
  for (const row of candidates) {
    const providerPaymentId = typeof row.provider_payment_id === 'string' ? row.provider_payment_id : '';
    if (!STRIPE_SESSION_ID_PATTERN.test(providerPaymentId)) continue;
    try {
      const session = await stripe.checkout.sessions.retrieve(providerPaymentId);
      if (Boolean(session.livemode) !== isStripeLiveDeployment()) {
        log('warn', '[cron/expire-checkout-sessions] Stripe session livemode mismatch', { paymentId: row.id });
        continue;
      }
      if (session.payment_status === 'paid' || session.status === 'complete') {
        const checkoutSessionId = session.metadata?.checkout_session_id;
        if (
          typeof checkoutSessionId === 'string'
          && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(checkoutSessionId)
          && typeof session.amount_total === 'number'
          && session.amount_total > 0
          && session.currency
        ) {
          const { error: envError } = await service.rpc('mark_checkout_payment_environment', {
            p_checkout_session_id: checkoutSessionId,
            p_provider_payment_id: session.id,
            p_is_live: session.livemode === true,
          });
          if (envError) {
            log('warn', '[cron/expire-checkout-sessions] failed to mark Stripe environment for paid session', { paymentId: row.id, error: envError.message });
            continue;
          }
          const { error: settleError } = await service.rpc('settle_provider_checkout', {
            p_checkout_session_id: checkoutSessionId,
            p_provider: 'stripe',
            p_outcome: 'succeeded',
            p_provider_payment_id: session.id,
            p_provider_event_id: `expire-recover:${session.id}`,
            p_payload_sha256: createHash('sha256').update(JSON.stringify({
              stripeSessionId: session.id,
              paymentStatus: session.payment_status,
              amountTotal: session.amount_total,
              currency: session.currency,
              checkoutSessionId,
            })).digest('hex'),
            p_amount_sen: session.amount_total,
            p_currency: session.currency.toUpperCase(),
          });
          if (settleError) {
            log('warn', '[cron/expire-checkout-sessions] failed to settle paid Stripe session', { paymentId: row.id, error: settleError.message });
            continue;
          }
        }
        const stampedAt = new Date().toISOString();
        await service
          .from('payments')
          .update({ provider_session_expired_at: stampedAt, updated_at: stampedAt })
          .eq('id', row.id);
        log('warn', '[cron/expire-checkout-sessions] cancelled/failed payment has paid Stripe session', {
          paymentId: row.id,
        });
        continue;
      }
      if (session.status === 'open') {
        await stripe.checkout.sessions.expire(providerPaymentId);
        expiredCount += 1;
      }
      if (session.status === 'open' || session.status === 'expired') {
        const stampedAt = new Date().toISOString();
        await service
          .from('payments')
          .update({ provider_session_expired_at: stampedAt, updated_at: stampedAt })
          .eq('id', row.id);
      }
    } catch (err) {
      log('warn', '[cron/expire-checkout-sessions] stripe session expiry failed', {
        paymentId: row.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return expiredCount;
}

async function expireDanglingToyyibPayBills(service: ReturnType<typeof createServiceClient>): Promise<number> {
  if (typeof service.from !== 'function') return 0;
  const provider = new ToyyibPayProvider();
  if (!provider.isConfigured()) return 0;

  const { data: candidates, error } = await service
    .from('payments')
    .select('id,order_id,provider_payment_id,amount')
    .eq('provider', 'toyyibpay')
    .eq('provider_create_status', 'created')
    .in('status', ['cancelled', 'failed'])
    .not('provider_payment_id', 'is', null)
    .is('provider_session_expired_at', null)
    .order('updated_at', { ascending: true })
    .limit(25);
  if (error || !Array.isArray(candidates) || candidates.length === 0) return 0;

  const orderIds = [...new Set(candidates.map((row) => row.order_id).filter((id): id is string => typeof id === 'string'))];
  const { data: checkouts, error: checkoutError } = await service
    .from('checkout_sessions')
    .select('id,order_id,currency,total_amount,expires_at')
    .in('order_id', orderIds);
  if (checkoutError || !Array.isArray(checkouts)) return 0;
  const checkoutsByOrder = new Map(checkouts.map((c) => [c.order_id, c]));

  let expiredCount = 0;
  for (const row of candidates) {
    const billCode = typeof row.provider_payment_id === 'string' ? row.provider_payment_id : '';
    const checkout = typeof row.order_id === 'string' ? checkoutsByOrder.get(row.order_id) : undefined;
    const expectedAmountSen = Math.round(Number(row.amount) * 100);
    const checkoutAmountSen = checkout ? Math.round(Number(checkout.total_amount) * 100) : 0;
    if (
      !TOYYIBPAY_BILL_CODE_PATTERN.test(billCode)
      || !checkout
      || checkout.currency !== 'MYR'
      || !Number.isSafeInteger(expectedAmountSen)
      || expectedAmountSen <= 0
      || checkoutAmountSen !== expectedAmountSen
    ) {
      continue;
    }

    try {
      const evidence = await provider.getPaymentEvidence(billCode);
      if (evidence) {
        if (
          evidence.externalReference !== checkout.id
          || evidence.amountSen !== expectedAmountSen
          || !/^[A-Za-z0-9_-]{1,243}$/.test(evidence.providerEventReference)
        ) {
          continue;
        }
        if (evidence.status === 'pending') {
          continue;
        }
        if (evidence.status === 'succeeded') {
          if (isToyyibPayProduction()) {
            const { error: envError } = await service.rpc('mark_checkout_payment_environment', {
              p_checkout_session_id: checkout.id,
              p_provider_payment_id: billCode,
              p_is_live: true,
            });
            if (envError) {
              log('warn', '[cron/expire-checkout-sessions] failed to mark ToyyibPay environment for paid bill', {
                paymentId: row.id,
                error: envError.message,
              });
              continue;
            }
          }
          const { error: settleError } = await service.rpc('settle_provider_checkout', {
            p_checkout_session_id: checkout.id,
            p_provider: 'toyyibpay',
            p_outcome: 'succeeded',
            p_provider_payment_id: billCode,
            p_provider_event_id: `expire-recover:${evidence.providerEventReference}:${evidence.rawStatus}`,
            p_payload_sha256: createHash('sha256').update(JSON.stringify({
              billCode,
              externalReference: evidence.externalReference,
              amountSen: evidence.amountSen,
              providerEventReference: evidence.providerEventReference,
              rawStatus: evidence.rawStatus,
            })).digest('hex'),
            p_amount_sen: evidence.amountSen,
            p_currency: 'MYR',
          });
          if (settleError) {
            log('warn', '[cron/expire-checkout-sessions] failed to settle paid ToyyibPay bill', {
              paymentId: row.id,
              error: settleError.message,
            });
            continue;
          }
          await stampProviderSessionExpired(service, row.id);
          log('warn', '[cron/expire-checkout-sessions] cancelled/failed payment has paid ToyyibPay bill', {
            paymentId: row.id,
          });
          continue;
        }
      }

      const deactivated = await provider.deactivateBill(billCode);
      if (deactivated === 'deactivated') {
        await stampProviderSessionExpired(service, row.id);
        expiredCount += 1;
      } else {
        const expiresAtMs = typeof checkout.expires_at === 'string'
          ? new Date(checkout.expires_at).getTime()
          : Number.NaN;
        if (!Number.isNaN(expiresAtMs) && Date.now() - expiresAtMs > TOYYIBPAY_RECONCILE_HORIZON_MS) {
          await stampProviderSessionExpired(service, row.id);
        } else {
          await service
            .from('payments')
            .update({ updated_at: new Date().toISOString() })
            .eq('id', row.id);
        }
      }
    } catch (err) {
      log('warn', '[cron/expire-checkout-sessions] ToyyibPay bill deactivation failed', {
        paymentId: row.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return expiredCount;
}

export async function GET(request: Request) {
  const expected = process.env.CRON_SECRET;
  if (!expected) return NextResponse.json({ error: 'cron_not_configured' }, { status: 503 });
  if (request.headers.get('authorization') !== `Bearer ${expected}`) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  const service = createServiceClient();
  try {
    const result = await runEventOperationalJob(service, 'expire_checkout_sessions', async () => {
      const { data, error } = await service.rpc('expire_checkout_sessions');
      if (error) throw new Error('checkout_expiration_failed');
      const { data: pickups, error: pickupError } = await service.rpc('refresh_overdue_event_pickups');
      if (pickupError) throw new Error('pickup_discovery_failed');
      const stripeExpired = await expireDanglingStripeSessions(service);
      const toyyibpayExpired = await expireDanglingToyyibPayBills(service);
      return {
        expired: Number(data ?? 0),
        pickupsOpened: Number(pickups?.opened ?? 0),
        pickupsClosed: Number(pickups?.closed ?? 0),
        ...(stripeExpired > 0 ? { stripeExpired } : {}),
        ...(toyyibpayExpired > 0 ? { toyyibpayExpired } : {}),
      };
    });
    return NextResponse.json(result);
  } catch (error) {
    const code = error instanceof Error && error.message === 'pickup_discovery_failed'
      ? 'pickup_discovery_failed' : 'checkout_expiration_failed';
    return NextResponse.json({ error: code }, { status: 500 });
  }
}
