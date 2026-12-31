import 'server-only';

import { stripe } from '@/lib/stripe';
import { isStripeLiveDeployment } from '@/lib/stripe/live-mode';
import { createServiceClient } from '@/lib/supabase/service';
import { resolvePaymentAppUrl } from '@/lib/payments/app-url';
import type { WalletTopUpStatus } from '@/lib/wallet/topup-types';
import { log } from '@/lib/log';

type TopUpOperationRow = {
  id: string;
  owner_user_id: string;
  amount_sen: number;
  is_live: boolean;
  state: 'creating' | 'open' | 'checking' | 'paid_pending_credit' | 'credited' | 'expired' | 'cancelled' | 'failed';
  customer_email: string | null;
  customer_name: string | null;
  stripe_customer_id: string | null;
  stripe_customer_idempotency_key: string;
  stripe_session_id: string | null;
  reconciliation_required?: boolean;
  stripe_session_idempotency_key: string;
  checkout_url: string | null;
  success_url: string;
  cancel_url: string;
  session_expires_at: string | null;
  created_at: string;
  email_state: 'not_required' | 'pending' | 'queued';
  reconcile_lease_token: string | null;
  reused?: boolean;
};

export type WalletTopUpResult = WalletTopUpStatus;

type TopUpRequestContext = { requestId?: string };

const LIVE_IDEMPOTENCY_WINDOW_MS = 23 * 60 * 60 * 1000;
const TERMINAL_TOPUP_STATES = new Set<TopUpOperationRow['state']>(['credited', 'expired', 'cancelled', 'failed']);
const STRIPE_CALL_OPTIONS = { timeout: 6_000, maxNetworkRetries: 0 } as const;

type StripeCheckoutSession = Awaited<ReturnType<typeof stripe.checkout.sessions.retrieve>>;

function matchesTopUpSession(row: TopUpOperationRow, session: StripeCheckoutSession): boolean {
  return session.metadata?.payment_kind === 'topup'
    && session.metadata?.user_id === row.owner_user_id
    && session.metadata?.topup_operation_id === row.id
    && session.amount_total === row.amount_sen
    && session.currency?.toUpperCase() === 'MYR'
    && session.livemode === row.is_live;
}

function preservedStateOnTransientError(state: TopUpOperationRow['state']): TopUpOperationRow['state'] {
  if (state === 'paid_pending_credit' || state === 'open') return state;
  return 'checking';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseOperation(value: unknown): TopUpOperationRow | null {
  const row = isRecord(value) && 'data' in value && isRecord(value.data) ? value.data : value;
  if (!isRecord(row)) return null;
  if (typeof row.id !== 'string' || typeof row.owner_user_id !== 'string'
    || typeof row.amount_sen !== 'number' || typeof row.state !== 'string') return null;
  return row as unknown as TopUpOperationRow;
}

function publicResult(row: TopUpOperationRow): WalletTopUpResult {
  if (row.state === 'open' && row.checkout_url && row.stripe_session_id) {
    return { state: 'open', operationId: row.id, amountSen: row.amount_sen, checkoutUrl: row.checkout_url };
  }
  const state = row.state === 'creating' || row.state === 'open' ? 'checking' : row.state;
  return { state, operationId: row.id, amountSen: row.amount_sen };
}

function getLiveMode(): boolean {
  return isStripeLiveDeployment();
}

async function loadOperation(ownerUserId: string, operationId: string, context?: TopUpRequestContext): Promise<TopUpOperationRow | null> {
  const startedAt = performance.now();
  const service = createServiceClient();
  const { data, error } = await service.rpc('get_wallet_topup_operation', {
    p_operation_id: operationId,
    p_owner_user_id: ownerUserId,
  });
  if (error) {
    log('error', '[wallet-topup] dependency failed', {
      stage: 'get_wallet_topup_operation', operationId, requestId: context?.requestId,
      durationMs: Math.round(performance.now() - startedAt),
      code: typeof error.code === 'string' ? error.code : 'upstream_error',
    });
    throw new Error('wallet_topup_status_unavailable');
  }
  return parseOperation(data);
}

async function updateProviderState(
  ownerUserId: string,
  operationId: string,
  state: TopUpOperationRow['state'],
): Promise<TopUpOperationRow | null> {
  const service = createServiceClient();
  const { data, error } = await service.rpc('update_wallet_topup_provider_state', {
    p_operation_id: operationId,
    p_owner_user_id: ownerUserId,
    p_state: state,
    p_session_status: null,
  });
  if (error) throw new Error('wallet_topup_status_unavailable');
  return parseOperation(data);
}

async function resumeKnownSession(row: TopUpOperationRow): Promise<WalletTopUpResult> {
  if (TERMINAL_TOPUP_STATES.has(row.state)) return publicResult(row);
  if (!row.stripe_session_id) return publicResult(row);
  let session: StripeCheckoutSession;
  try {
    session = await stripe.checkout.sessions.retrieve(row.stripe_session_id, undefined, STRIPE_CALL_OPTIONS);
  } catch {
    const fallbackState = preservedStateOnTransientError(row.state);
    if (fallbackState === 'checking') {
      await updateProviderState(row.owner_user_id, row.id, 'checking');
      return { state: 'checking', operationId: row.id, amountSen: row.amount_sen };
    }
    return publicResult(row);
  }

  if (!matchesTopUpSession(row, session)) throw new Error('wallet_topup_provider_session_mismatch');

  if (session.payment_status === 'paid') {
    const updated = await updateProviderState(row.owner_user_id, row.id, 'paid_pending_credit');
    return updated ? publicResult(updated) : { state: 'paid_pending_credit', operationId: row.id, amountSen: row.amount_sen };
  }
  if (session.status === 'expired') {
    const updated = await updateProviderState(row.owner_user_id, row.id, 'expired');
    return updated ? publicResult(updated) : { state: 'expired', operationId: row.id, amountSen: row.amount_sen };
  }
  if (session.status === 'open' && session.url) {
    if (row.state === 'checking' && row.checkout_url) {
      await updateProviderState(row.owner_user_id, row.id, 'open').catch(() => undefined);
    }
    return { state: 'open', operationId: row.id, amountSen: row.amount_sen, checkoutUrl: session.url };
  }
  const updated = await updateProviderState(row.owner_user_id, row.id, 'checking');
  return updated ? publicResult(updated) : { state: 'checking', operationId: row.id, amountSen: row.amount_sen };
}

export async function startOrResumeWalletTopUp(input: {
  ownerUserId: string;
  email: string | null;
  fullName: string | null;
  amountSen: number;
  operationId: string;
  requestId?: string;
}): Promise<WalletTopUpResult> {
  const appUrl = resolvePaymentAppUrl();
  const isLive = getLiveMode();
  const success = new URL('/customer/wallet', appUrl);
  success.searchParams.set('topup', 'success');
  success.searchParams.set('operation', input.operationId);
  const cancel = new URL('/customer/wallet', appUrl);
  cancel.searchParams.set('topup', 'cancel');
  cancel.searchParams.set('operation', input.operationId);

  const service = createServiceClient();
  const prepareStartedAt = performance.now();
  const { data, error } = await service.rpc('prepare_wallet_topup_operation', {
    p_operation_id: input.operationId,
    p_owner_user_id: input.ownerUserId,
    p_amount_sen: input.amountSen,
    p_is_live: isLive,
    p_customer_email: input.email,
    p_customer_name: input.fullName,
    p_success_url: success.toString(),
    p_cancel_url: cancel.toString(),
  });
  if (error) {
    log('error', '[wallet-topup] dependency failed', {
      stage: 'prepare_wallet_topup_operation', operationId: input.operationId,
      requestId: input.requestId, durationMs: Math.round(performance.now() - prepareStartedAt),
      code: typeof error.code === 'string' ? error.code : 'upstream_error',
    });
    if (error.message.includes('different_active_amount')) throw new Error('wallet_topup_active_amount_conflict');
    if (error.message.includes('wallet_topup_operation_payload_mismatch')) throw new Error('wallet_topup_operation_payload_mismatch');
    if (error.message.includes('wallet_topup_account_inactive')) throw new Error('wallet_topup_account_inactive');
    throw new Error('wallet_topup_prepare_unavailable');
  }
  const operation = parseOperation(data);
  if (!operation) throw new Error('wallet_topup_prepare_unavailable');
  const canCreateOrRecoverSession = (operation.state === 'creating' || operation.state === 'checking')
    && !operation.stripe_session_id;
  if (!canCreateOrRecoverSession) {
    return resumeKnownSession(operation);
  }

  const createdAt = Date.parse(operation.created_at);
  if (!Number.isFinite(createdAt) || Date.now() - createdAt > LIVE_IDEMPOTENCY_WINDOW_MS) {
    const updated = await updateProviderState(input.ownerUserId, operation.id, 'expired');
    return updated ? publicResult(updated) : { state: 'expired', operationId: operation.id, amountSen: operation.amount_sen };
  }

  let customerId = operation.stripe_customer_id;
  if (!customerId) {
    const customerStartedAt = performance.now();
    let customer: Awaited<ReturnType<typeof stripe.customers.create>>;
    try {
      customer = await stripe.customers.create({
        email: operation.customer_email ?? undefined,
        name: operation.customer_name ?? undefined,
        metadata: { supabase_user_id: input.ownerUserId },
      }, { idempotencyKey: operation.stripe_customer_idempotency_key, ...STRIPE_CALL_OPTIONS });
    } catch (error) {
      log('error', '[wallet-topup] dependency failed', {
        stage: 'stripe_customer_create', operationId: operation.id, requestId: input.requestId,
        durationMs: Math.round(performance.now() - customerStartedAt),
        code: error instanceof Error && 'type' in error ? String((error as { type: unknown }).type) : 'provider_error',
      });
      await updateProviderState(input.ownerUserId, operation.id, 'checking').catch(() => undefined);
      throw new Error('wallet_topup_provider_unavailable');
    }
    customerId = customer.id;
    const { data: recorded, error: recordError } = await service.rpc('record_wallet_topup_customer', {
      p_operation_id: operation.id,
      p_owner_user_id: input.ownerUserId,
      p_customer_id: customerId,
    });
    if (recordError || recorded !== true) {
      await updateProviderState(input.ownerUserId, operation.id, 'checking').catch(() => undefined);
      return { state: 'checking', operationId: operation.id, amountSen: operation.amount_sen };
    }
  }

  let session: Awaited<ReturnType<typeof stripe.checkout.sessions.create>>;
  const stripeStartedAt = performance.now();
  try {
    session = await stripe.checkout.sessions.create({
      customer: customerId,
      mode: 'payment',
      payment_method_types: ['card'],
      payment_intent_data: { metadata: { user_id: input.ownerUserId, payment_kind: 'topup', topup_operation_id: operation.id } },
      line_items: [{
        price_data: {
          currency: 'myr',
          unit_amount: operation.amount_sen,
          product_data: { name: 'Malaysia Tourism Wallet Top-up' },
        },
        quantity: 1,
      }],
      metadata: { user_id: input.ownerUserId, payment_kind: 'topup', topup_operation_id: operation.id },
      success_url: operation.success_url,
      cancel_url: operation.cancel_url,
    }, { idempotencyKey: operation.stripe_session_idempotency_key, timeout: 10_000, maxNetworkRetries: 0 });
  } catch (error) {
    log('error', '[wallet-topup] dependency failed', {
      stage: 'stripe_session_create', operationId: operation.id, requestId: input.requestId,
      durationMs: Math.round(performance.now() - stripeStartedAt),
      code: error instanceof Error && 'type' in error ? String((error as { type: unknown }).type) : 'provider_error',
    });
    await updateProviderState(input.ownerUserId, operation.id, 'checking').catch(() => undefined);
    throw new Error('wallet_topup_provider_unavailable');
  }

  if (!session.url || session.livemode !== operation.is_live) {
    await updateProviderState(input.ownerUserId, operation.id, 'checking').catch(() => undefined);
    return { state: 'checking', operationId: operation.id, amountSen: operation.amount_sen };
  }
  const { data: stored, error: storeError } = await service.rpc('record_wallet_topup_session', {
    p_operation_id: operation.id,
    p_owner_user_id: input.ownerUserId,
    p_session_id: session.id,
    p_checkout_url: session.url,
    p_expires_at: session.expires_at ? new Date(session.expires_at * 1000).toISOString() : null,
  });
  const storedOperation = parseOperation(stored);
  if (storeError || !storedOperation) {
    log('error', '[wallet-topup] dependency failed', {
      stage: 'record_wallet_topup_session', operationId: operation.id, requestId: input.requestId,
      durationMs: Math.round(performance.now() - stripeStartedAt),
      code: typeof storeError?.code === 'string' ? storeError.code : 'upstream_error',
    });
    await updateProviderState(input.ownerUserId, operation.id, 'checking').catch(() => undefined);
    throw new Error('wallet_topup_persistence_unavailable');
  }
  return publicResult(storedOperation);
}

export async function getWalletTopUp(ownerUserId: string, operationId: string, context?: TopUpRequestContext): Promise<WalletTopUpResult | null> {
  const row = await loadOperation(ownerUserId, operationId, context);
  if (!row) return null;
  if (TERMINAL_TOPUP_STATES.has(row.state)) return publicResult(row);
  return resumeKnownSession(row);
}

export async function getActiveWalletTopUp(ownerUserId: string, context?: TopUpRequestContext): Promise<WalletTopUpResult | null> {
  const startedAt = performance.now();
  const service = createServiceClient();
  const { data, error } = await service.rpc('get_active_wallet_topup_operation', { p_owner_user_id: ownerUserId });
  if (error) {
    log('error', '[wallet-topup] dependency failed', {
      stage: 'get_active_wallet_topup_operation', requestId: context?.requestId,
      durationMs: Math.round(performance.now() - startedAt),
      code: typeof error.code === 'string' ? error.code : 'upstream_error',
    });
    throw new Error('wallet_topup_status_unavailable');
  }
  const row = parseOperation(data);
  return row ? publicResult(row) : null;
}

export async function cancelWalletTopUp(
  ownerUserId: string,
  operationId: string,
  context?: TopUpRequestContext,
): Promise<WalletTopUpResult | null> {
  const row = await loadOperation(ownerUserId, operationId, context);
  if (!row) return null;
  if (TERMINAL_TOPUP_STATES.has(row.state)) {
    return publicResult(row);
  }
  if (!row.stripe_session_id) {
    const ageMs = Date.now() - Date.parse(row.created_at);
    // Keep rows without a recorded session id in 'checking' during the initial
    // create window so a delayed sessions.create response cannot hit a cancelled slot.
    const nextState = !Number.isFinite(ageMs) || ageMs > 15_000 ? 'cancelled' : 'checking';
    const updated = await updateProviderState(ownerUserId, operationId, nextState);
    return updated ? publicResult(updated) : null;
  }
  let expireAttempted = false;
  try {
    const session = await stripe.checkout.sessions.retrieve(row.stripe_session_id, undefined, STRIPE_CALL_OPTIONS);
    if (!matchesTopUpSession(row, session)) throw new Error('wallet_topup_provider_session_mismatch');
    if (session.payment_status === 'paid') {
      const updated = await updateProviderState(ownerUserId, operationId, 'paid_pending_credit');
      return updated ? publicResult(updated) : null;
    }
    if (session.status === 'open') {
      expireAttempted = true;
      await stripe.checkout.sessions.expire(row.stripe_session_id, undefined, STRIPE_CALL_OPTIONS);
    }
    const checked = await stripe.checkout.sessions.retrieve(row.stripe_session_id, undefined, STRIPE_CALL_OPTIONS);
    if (!matchesTopUpSession(row, checked)) throw new Error('wallet_topup_provider_session_mismatch');
    const state = checked.payment_status === 'paid' ? 'paid_pending_credit' : checked.status === 'expired' ? 'cancelled' : 'checking';
    const updated = await updateProviderState(ownerUserId, operationId, state);
    return updated ? publicResult(updated) : null;
  } catch (error) {
    if (error instanceof Error && error.message === 'wallet_topup_provider_session_mismatch') throw error;
    // Once expire() has been attempted, the previous checkout URL may already be dead.
    const fallbackState = expireAttempted ? 'checking' : preservedStateOnTransientError(row.state);
    if (fallbackState === 'checking') {
      const updated = await updateProviderState(ownerUserId, operationId, 'checking');
      return updated ? publicResult(updated) : null;
    }
    return publicResult(row);
  }
}

export async function settleReconciledWalletTopUp(row: TopUpOperationRow, session: StripeCheckoutSession) {
  if (!row.stripe_session_id || session.id !== row.stripe_session_id
    || !matchesTopUpSession(row, session)
    || session.payment_status !== 'paid') {
    throw new Error('wallet_topup_reconcile_mismatch');
  }
  const service = createServiceClient();
  const { data, error } = await service.rpc('apply_wallet_topup_payment', {
    p_operation_id: row.id,
    p_owner_user_id: row.owner_user_id,
    p_session_id: session.id,
    p_payment_intent_id: typeof session.payment_intent === 'string' ? session.payment_intent : null,
    p_amount_sen: row.amount_sen,
    p_currency: 'MYR',
    p_is_live: row.is_live,
    p_expected_is_live: getLiveMode(),
    p_payment_status: 'paid',
    p_event_id: `wallet-topup-reconcile:${session.id}`,
  });
  if (error) throw new Error('wallet_topup_reconcile_settlement_failed');
  return isRecord(data) && data.credited === true;
}

export type { TopUpOperationRow };
