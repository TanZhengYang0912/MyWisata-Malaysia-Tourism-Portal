import { isValidCronAuth } from '@/lib/auth/cron-auth';
import { createServiceClient } from '@/lib/supabase/service';
import { apiFail, apiOk } from '@/lib/validation/schemas';
import { stripe } from '@/lib/stripe';
import { enqueueUserTransactionEmail } from '@/lib/email/events';
import { getPaymentEmailType } from '@/lib/email/payment';
import { settleReconciledWalletTopUp, type TopUpOperationRow } from '@/lib/wallet/topup-operations';
import type Stripe from 'stripe';

function configuredInteger(name: string, fallback: number, maximum: number): number | null {
  const raw = process.env[name];
  if (raw === undefined) return fallback;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value > 0 && value <= maximum ? value : null;
}

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  return POST(new Request(request.url, { method: 'POST', headers: request.headers }));
}

export async function POST(request: Request) {
  if (!isValidCronAuth(request.headers.get('authorization'), process.env.CRON_SECRET)) {
    return apiFail('UNAUTHORIZED', 'Unauthorized', 401);
  }
  const batch = configuredInteger('WALLET_TOPUP_RECONCILE_BATCH_SIZE', 5, 100);
  const lease = configuredInteger('WALLET_TOPUP_RECONCILE_LEASE_SECONDS', 300, 1800);
  if (!batch || !lease) return apiFail('RECONCILIATION_DISABLED', 'Top-up reconciliation is not configured', 503);

  const service = createServiceClient();
  const { data, error } = await service.rpc('claim_wallet_topup_reconciliation', {
    p_limit: batch,
    p_lease_seconds: lease,
  });
  if (error || !Array.isArray(data)) return apiFail('RECONCILIATION_UNAVAILABLE', 'Top-up reconciliation could not start', 503);

  let reconciled = 0;
  let failed = 0;
  for (const candidate of data as TopUpOperationRow[]) {
    let nextState: string | null = null;
    const hasPendingTerminalReconciliation = candidate.reconciliation_required === true
      && ['cancelled', 'expired', 'failed'].includes(candidate.state);
    try {
      if (candidate.email_state === 'pending' && candidate.state === 'credited') {
        const paymentEmail = getPaymentEmailType('topup');
        await enqueueUserTransactionEmail({
          userId: candidate.owner_user_id,
          eventType: paymentEmail.eventType,
          eventKey: `${paymentEmail.keyPrefix}:${candidate.stripe_session_id}`,
          reference: candidate.stripe_session_id ?? candidate.id,
          amountRm: candidate.amount_sen / 100,
        });
        const { error: markError } = await service.rpc('mark_wallet_topup_email_queued', {
          p_operation_id: candidate.id,
          p_owner_user_id: candidate.owner_user_id,
        });
        if (markError) {
          console.error('wallet_topup_email_mark_failed', {
            operationId: candidate.id,
            code: typeof markError.code === 'string' ? markError.code : 'upstream_error',
          });
          throw new Error('wallet_topup_email_mark_failed');
        }
      } else if (candidate.stripe_session_id) {
        const session = await stripe.checkout.sessions.retrieve(
          candidate.stripe_session_id,
          undefined,
          { timeout: 6_000, maxNetworkRetries: 0 },
        );
        if (matchesOperation(candidate, session) && session.payment_status === 'paid') {
          await settleReconciledWalletTopUp(candidate, session);
          nextState = 'credited';
          const paymentEmail = getPaymentEmailType('topup');
          await enqueueUserTransactionEmail({
            userId: candidate.owner_user_id,
            eventType: paymentEmail.eventType,
            eventKey: `${paymentEmail.keyPrefix}:${session.id}`,
            reference: session.id,
            amountRm: candidate.amount_sen / 100,
          });
          const { error: markError } = await service.rpc('mark_wallet_topup_email_queued', {
            p_operation_id: candidate.id,
            p_owner_user_id: candidate.owner_user_id,
          });
          let emailMarkFailed = false;
          if (markError) {
            console.error('wallet_topup_email_mark_failed', {
              operationId: candidate.id,
              code: typeof markError.code === 'string' ? markError.code : 'upstream_error',
            });
            emailMarkFailed = true;
            failed++;
          }
          if (!emailMarkFailed) reconciled++;
          continue;
        } else if (matchesOperation(candidate, session) && session.status === 'expired') {
          nextState = hasPendingTerminalReconciliation ? 'terminal_confirmed' : 'expired';
        } else if (matchesOperation(candidate, session) && session.status === 'open') {
          // A late session never gets its checkout URL restored. Keep checking
          // it until Stripe confirms expiry so a still-open URL cannot be paid
          // after the local operation was cancelled.
          nextState = hasPendingTerminalReconciliation ? null : 'open';
        } else {
          nextState = hasPendingTerminalReconciliation ? null : 'checking';
        }
      } else {
        // Expire stale operations without a Stripe session after Stripe's idempotency window.
        const createdAt = Date.parse(candidate.created_at);
        if (!hasPendingTerminalReconciliation) {
          nextState = !Number.isFinite(createdAt) || Date.now() - createdAt > 23 * 60 * 60 * 1000
            ? 'expired'
            : 'checking';
        }
      }
      reconciled++;
    } catch (error) {
      console.error('wallet_topup_reconciliation_item_failed', {
        operationId: candidate.id,
        error: error instanceof Error ? error.message : 'unknown_error',
      });
      failed++;
      nextState = hasPendingTerminalReconciliation ? null : 'checking';
    } finally {
      const { error: finishError } = await service.rpc('finish_wallet_topup_reconciliation', {
        p_operation_id: candidate.id,
        p_lease_token: candidate.reconcile_lease_token,
        p_state: nextState,
      });
      if (finishError) {
        console.error('wallet_topup_reconciliation_finish_failed', {
          operationId: candidate.id,
          code: typeof finishError.code === 'string' ? finishError.code : 'upstream_error',
        });
      }
    }
  }

  if (failed) console.error('wallet_topup_reconciliation_partial_failure', { failed, reconciled });
  return apiOk({ claimed: data.length, reconciled, failed });
}

function matchesOperation(row: TopUpOperationRow, session: Stripe.Checkout.Session): boolean {
  return session.metadata?.payment_kind === 'topup'
    && session.metadata?.user_id === row.owner_user_id
    && session.metadata?.topup_operation_id === row.id
    && session.amount_total === row.amount_sen
    && session.currency?.toUpperCase() === 'MYR'
    && session.livemode === row.is_live;
}
