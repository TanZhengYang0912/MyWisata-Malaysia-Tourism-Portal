import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

const mocks = vi.hoisted(() => ({
  retrieve: vi.fn(),
  refundsCreate: vi.fn(),
  refundsList: vi.fn(),
  reverseSettlement: vi.fn(),
}));
vi.mock('@/lib/stripe', () => ({ stripe: { checkout: { sessions: { retrieve: mocks.retrieve } }, refunds: { create: mocks.refundsCreate, list: mocks.refundsList } } }));
vi.mock('@/lib/vendor/settlement', () => ({ reverseOrderVendorSettlement: mocks.reverseSettlement }));

import { processRefund } from '@/lib/refunds/process-refund';
import { processQueuedEventRefunds } from '@/lib/refunds/process-queued-event-refunds';

type Payment = { method: string; provider: string; provider_payment_id: string | null };

/** A service-client stub with one refund row: updates are recorded, and applied when their filters match the row. */
function serviceStub(refund: Record<string, unknown> | null, queued: { id: string }[] = [], updateError: unknown = null) {
  const updates: Array<{ table: string; values: Record<string, unknown> }> = [];
  const rpc = vi.fn(async (name: string, _params?: unknown): Promise<{ data: unknown; error: unknown }> => (
    name === 'claim_queued_event_refunds'
      ? { data: queued, error: null }
      : { data: { status: 'processed' }, error: null }
  ));
  const from = vi.fn((table: string) => {
    const builder: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'order', 'limit']) builder[method] = vi.fn(() => builder);
    builder.maybeSingle = vi.fn(async () => ({ data: table === 'refunds' && refund ? { ...refund } : null, error: null }));
    builder.update = vi.fn((values: Record<string, unknown>) => {
      updates.push({ table, values });
      const filters: Array<[string, unknown]> = [];
      const apply = () => {
        if (updateError) return { data: null, error: updateError };
        if (!refund || !filters.every(([column, value]) => (refund[column] ?? null) === value)) return { data: null, error: null };
        Object.assign(refund, values);
        return { data: { id: refund.id }, error: null };
      };
      const chain: Record<string, unknown> = {};
      const filter = vi.fn((column: string, value: unknown) => { filters.push([column, value]); return chain; });
      Object.assign(chain, { eq: filter, is: filter, select: vi.fn(() => chain), maybeSingle: vi.fn(async () => apply()) });
      chain.then = (resolve: (value: unknown) => unknown) => Promise.resolve(apply()).then(resolve);
      return chain;
    });
    builder.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ data: queued, error: null }).then(resolve);
    return builder;
  });
  return { service: { from, rpc } as unknown as SupabaseClient, updates, rpc };
}

function refundRow(payment: Payment, status = 'pending', funding = { wallet_topup_sen: 700, wallet_earnings_sen: 600, external_amount_sen: 1500 }) {
  return {
    id: 'refund-1', order_id: 'order-1', payment_id: 'payment-1', amount: 28, status, payments: payment,
    ...funding,
  };
}

describe('processRefund', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.retrieve.mockResolvedValue({ payment_intent: 'pi_1' });
    mocks.refundsCreate.mockResolvedValue({ id: 're_1', status: 'succeeded', amount: 1500, currency: 'myr' });
    mocks.refundsList.mockResolvedValue({ data: [], has_more: false });
  });

  it('refunds only the external Stripe leg and completes wallet restoration atomically', async () => {
    const { service, updates } = serviceStub(refundRow({ method: 'stripe_card', provider: 'stripe', provider_payment_id: 'cs_1' }));

    const result = await processRefund({ service, walletDb: service, refundId: 'refund-1', actorId: null });

    expect(result.ok).toBe(true);
    expect(mocks.refundsCreate).toHaveBeenCalledWith(
      { payment_intent: 'pi_1', amount: 1500, metadata: { mylawatan_refund_id: 'refund-1' } },
      { idempotencyKey: expect.stringMatching(/^refund:refund-1:[0-9a-f-]{36}$/) },
    );
    expect(service.rpc).toHaveBeenCalledWith('record_order_refund_provider_outcome', expect.objectContaining({
      p_refund_id: 'refund-1', p_provider_refund_id: 're_1', p_outcome: 'succeeded', p_amount_sen: 1500, p_currency: 'MYR',
    }));
    expect(updates).toEqual([{ table: 'refunds', values: { provider_attempt_id: expect.any(String) } }]);
    expect(mocks.refundsList).not.toHaveBeenCalled();
    expect(mocks.reverseSettlement).not.toHaveBeenCalled();
  });

  it('keeps a Stripe refund pending until the provider confirms it', async () => {
    mocks.refundsCreate.mockResolvedValue({ id: 're_1', status: 'pending', amount: 1500, currency: 'myr' });
    const { service, updates } = serviceStub(refundRow({ method: 'stripe_card', provider: 'stripe', provider_payment_id: 'cs_1' }));
    const result = await processRefund({ service, walletDb: service, refundId: 'refund-1', actorId: 'admin-1' });
    expect(result.ok).toBe(true);
    expect(service.rpc).toHaveBeenCalledWith('record_order_refund_provider_outcome', expect.objectContaining({ p_outcome: 'pending' }));
    expect(updates).toEqual([{ table: 'refunds', values: { provider_attempt_id: expect.any(String) } }]);
  });

  it('keeps requires_action refunds non-terminal as pending', async () => {
    mocks.refundsCreate.mockResolvedValue({ id: 're_action', status: 'requires_action', amount: 1500, currency: 'myr' });
    const { service } = serviceStub(refundRow({ method: 'stripe_card', provider: 'stripe', provider_payment_id: 'cs_1' }));
    const result = await processRefund({ service, walletDb: service, refundId: 'refund-1', actorId: 'admin-1' });
    expect(result.ok).toBe(true);
    expect(service.rpc).toHaveBeenCalledWith('record_order_refund_provider_outcome', expect.objectContaining({
      p_provider_refund_id: 're_action',
      p_outcome: 'pending',
      p_provider_status: 'requires_action',
      p_failure_message: null,
    }));
  });

  it('maps canceled refunds explicitly to failed', async () => {
    mocks.refundsCreate.mockResolvedValue({ id: 're_cancel', status: 'canceled', amount: 1500, currency: 'myr' });
    const { service } = serviceStub(refundRow({ method: 'stripe_card', provider: 'stripe', provider_payment_id: 'cs_1' }));
    const result = await processRefund({ service, walletDb: service, refundId: 'refund-1', actorId: 'admin-1' });
    expect(result.ok).toBe(true);
    expect(service.rpc).toHaveBeenCalledWith('record_order_refund_provider_outcome', expect.objectContaining({
      p_provider_refund_id: 're_cancel',
      p_outcome: 'failed',
      p_provider_status: 'canceled',
      p_failure_message: 'Stripe could not complete this refund.',
    }));
  });

  it('refunds a wallet payment through process_wallet_refund on the given client', async () => {
    const { service, rpc } = serviceStub(refundRow(
      { method: 'wallet', provider: 'platform', provider_payment_id: null },
      'pending',
      { wallet_topup_sen: 1600, wallet_earnings_sen: 1200, external_amount_sen: 0 },
    ));

    const result = await processRefund({ service, walletDb: service, refundId: 'refund-1', actorId: null });

    expect(result.ok).toBe(true);
    expect(rpc).toHaveBeenCalledWith('process_wallet_refund', { p_refund_id: 'refund-1', p_note: null, p_actor_id: null });
    expect(mocks.refundsCreate).not.toHaveBeenCalled();
  });

  it('refunds a 100%-wallet wallet_split payment through process_wallet_refund even with providerRefundOnly', async () => {
    const { service, rpc } = serviceStub(refundRow(
      { method: 'wallet_split', provider: 'platform', provider_payment_id: null },
      'pending',
      { wallet_topup_sen: 1600, wallet_earnings_sen: 1200, external_amount_sen: 0 },
    ));

    const result = await processRefund({ service, walletDb: service, refundId: 'refund-1', actorId: null, providerRefundOnly: true });

    expect(result.ok).toBe(true);
    expect(rpc).toHaveBeenCalledWith('process_wallet_refund', { p_refund_id: 'refund-1', p_note: null, p_actor_id: null });
    expect(mocks.refundsCreate).not.toHaveBeenCalled();
  });

  it('never marks an automatic refund processed without a provider refund', async () => {
    const { service, updates } = serviceStub(refundRow({ method: 'bank_transfer', provider: 'toyyibpay', provider_payment_id: 'bill-1' }));

    const result = await processRefund({ service, walletDb: service, refundId: 'refund-1', actorId: null, providerRefundOnly: true });

    expect(result).toMatchObject({ ok: false, code: 'MANUAL_REFUND_REQUIRED' });
    expect(updates).toEqual([]);
  });

  it('requires a manual refund reference before recording an offline provider refund', async () => {
    const { service, updates } = serviceStub(refundRow({ method: 'bank_transfer', provider: 'toyyibpay', provider_payment_id: 'bill-1' }));
    const result = await processRefund({ service, walletDb: service, refundId: 'refund-1', actorId: 'admin-1' });
    expect(result).toMatchObject({ ok: false, code: 'MANUAL_REFUND_REFERENCE_REQUIRED' });
    expect(updates).toEqual([]);
    expect(service.rpc).not.toHaveBeenCalledWith('complete_manual_order_refund', expect.anything());
  });

  it('returns 403 FORBIDDEN when complete_manual_order_refund rejects unauthorized actors', async () => {
    const { service, rpc } = serviceStub(refundRow({ method: 'bank_transfer', provider: 'toyyibpay', provider_payment_id: 'bill-1' }));
    rpc.mockImplementation(async (name: string) => (
      name === 'complete_manual_order_refund'
        ? { data: null, error: { message: 'super_admin_required' } }
        : { data: null, error: null }
    ));

    const result = await processRefund({
      service,
      walletDb: service,
      refundId: 'refund-1',
      actorId: 'staff-1',
      manualReference: 'TXN-123456',
    });

    expect(result).toMatchObject({ ok: false, code: 'FORBIDDEN', status: 403 });
  });

  it('refuses a refund that is no longer pending', async () => {
    const { service } = serviceStub(refundRow({ method: 'stripe_card', provider: 'stripe', provider_payment_id: 'cs_1' }, 'processed'));
    const result = await processRefund({ service, walletDb: service, refundId: 'refund-1', actorId: null });
    expect(result).toMatchObject({ ok: false, code: 'INVALID_STATE' });
    expect(mocks.refundsCreate).not.toHaveBeenCalled();
  });

  it('preserves review claim when stripe.refunds.create throws after invocation', async () => {
    const { service } = serviceStub(refundRow({ method: 'stripe_card', provider: 'stripe', provider_payment_id: 'cs_1' }));
    mocks.refundsCreate.mockRejectedValueOnce(new Error('network_timeout'));
    const result = await processRefund({ service, walletDb: service, refundId: 'refund-1', actorId: 'admin-1' });
    expect(result).toMatchObject({ ok: false, status: 502, preserveReviewClaim: true });
  });

  it('preserves review claim when recording Stripe refund outcome fails', async () => {
    const { service, rpc } = serviceStub(refundRow({ method: 'stripe_card', provider: 'stripe', provider_payment_id: 'cs_1' }));
    rpc.mockImplementation(async (name: string) => (
      name === 'record_order_refund_provider_outcome'
        ? { data: null, error: { message: 'db_write_failed' } }
        : { data: null, error: null }
    ));
    const result = await processRefund({ service, walletDb: service, refundId: 'refund-1', actorId: 'admin-1' });
    expect(result).toMatchObject({ ok: false, status: 409, preserveReviewClaim: true });
  });
});

const ATTEMPT = '66666666-6666-4666-8666-666666666666';
const stripePayment: Payment = { method: 'stripe_card', provider: 'stripe', provider_payment_id: 'cs_1' };
const noWallet = { wallet_topup_sen: 0, wallet_earnings_sen: 0, external_amount_sen: 1500 };
const stripeError = (type: string, statusCode?: number, code?: string) => Object.assign(new Error('stripe'), { type, statusCode, code });
const refusal = (code = 'balance_insufficient') => stripeError('StripeInvalidRequestError', 400, code);
const ours = (status: string, id = `re_${status}`) => ({ id, status, amount: 1500, currency: 'myr', metadata: { mylawatan_refund_id: 'refund-1' } });
const byHand = (amount = 1500) => ({ id: 're_hand', status: 'succeeded', amount, currency: 'myr', metadata: {} });
const usedKeys = () => mocks.refundsCreate.mock.calls.map(([, options]) => options.idempotencyKey as string);

describe('processRefund provider attempts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mocks.retrieve.mockReset().mockResolvedValue({ payment_intent: 'pi_1' });
    mocks.refundsCreate.mockReset().mockResolvedValue({ id: 're_1', status: 'succeeded', amount: 1500, currency: 'myr' });
    mocks.refundsList.mockReset().mockResolvedValue({ data: [], has_more: false });
  });

  const approve = (service: SupabaseClient, manualReference?: string) => (
    processRefund({ service, walletDb: service, refundId: 'refund-1', actorId: 'admin-1', manualReference })
  );
  const stripeRefund = (extra: Record<string, unknown> = {}) => ({ ...refundRow(stripePayment), provider_attempt_id: null, ...extra });

  it.each([
    ['too little balance', refusal()],
    ['a card refusal', stripeError('StripeCardError', 402, 'card_declined')],
  ])('releases the refund after a definite refusal: %s', async (_name, error) => {
    const row = stripeRefund();
    const { service } = serviceStub(row);
    mocks.refundsCreate.mockRejectedValueOnce(error);

    const result = await approve(service);

    expect(result).toMatchObject({ ok: false, code: 'REFUND_REFUSED', status: 502 });
    expect(result).not.toHaveProperty('preserveReviewClaim');
    expect(mocks.refundsList).toHaveBeenCalledWith({ payment_intent: 'pi_1', limit: 100 });
    expect(row.provider_attempt_id).toBeNull();
  });

  it('counts failed and canceled refunds as no money moved', async () => {
    const row = stripeRefund();
    const { service } = serviceStub(row);
    mocks.refundsCreate.mockRejectedValueOnce(refusal());
    mocks.refundsList.mockResolvedValueOnce({ data: [{ ...byHand(), status: 'failed' }, { ...byHand(), status: 'canceled' }], has_more: false });
    expect(await approve(service)).toMatchObject({ code: 'REFUND_REFUSED' });
    expect(row.provider_attempt_id).toBeNull();
  });

  it('uses a new Stripe key after a proven refusal', async () => {
    const { service } = serviceStub(stripeRefund());
    mocks.refundsCreate.mockRejectedValueOnce(refusal());
    await approve(service);
    expect(await approve(service)).toMatchObject({ ok: true });
    expect(new Set(usedKeys()).size).toBe(2);
  });

  it('repeats an unknown attempt with its own Stripe key, after asking Stripe', async () => {
    const { service } = serviceStub(stripeRefund());
    mocks.refundsCreate.mockRejectedValueOnce(stripeError('StripeConnectionError'));
    await approve(service);
    expect(mocks.refundsList).not.toHaveBeenCalled();
    expect(await approve(service)).toMatchObject({ ok: true });
    expect(mocks.refundsList).toHaveBeenCalledTimes(1);
    expect(usedKeys()).toHaveLength(2);
    expect(new Set(usedKeys()).size).toBe(1);
  });

  it.each([
    ['timeout', stripeError('StripeConnectionError')],
    ['500', stripeError('StripeAPIError', 500)],
    ['409', stripeError('StripeAPIError', 409, 'idempotency_key_in_use')],
    ['429', stripeError('StripeRateLimitError', 429)],
    ['401', stripeError('StripeAuthenticationError', 401)],
    ['idempotency', stripeError('StripeIdempotencyError', 400)],
    ['plain error', new Error('socket hang up')],
  ])('keeps the attempt on an unknown result: %s', async (_name, error) => {
    const row = stripeRefund();
    const { service } = serviceStub(row);
    mocks.refundsCreate.mockRejectedValueOnce(error);
    expect(await approve(service)).toMatchObject({ ok: false, code: 'REFUND_RESULT_UNKNOWN', status: 502, preserveReviewClaim: true });
    expect(row.provider_attempt_id).toEqual(expect.any(String));
  });

  it.each([
    ['the list fails', refusal(), () => mocks.refundsList.mockRejectedValueOnce(stripeError('StripeInvalidRequestError', 404))],
    ['more refunds exist', refusal(), () => mocks.refundsList.mockResolvedValueOnce({ data: [], has_more: true })],
    ['part was refunded by hand', refusal(), () => mocks.refundsList.mockResolvedValueOnce({ data: [byHand(500)], has_more: false })],
    ['Stripe says already refunded but lists nothing', refusal('charge_already_refunded'), () => undefined],
    ['a full refund by hand on an order with a wallet part', refusal('charge_already_refunded'), () => mocks.refundsList.mockResolvedValueOnce({ data: [byHand()], has_more: false })],
  ])('keeps the attempt when a refusal is not proof: %s', async (_name, error, arrange) => {
    const row = stripeRefund();
    const { service, rpc } = serviceStub(row);
    mocks.refundsCreate.mockRejectedValueOnce(error);
    arrange();
    expect(await approve(service)).toMatchObject({ ok: false, code: 'REFUND_RESULT_UNKNOWN', preserveReviewClaim: true });
    expect(row.provider_attempt_id).toEqual(expect.any(String));
    expect(rpc).not.toHaveBeenCalledWith('record_order_refund_provider_outcome', expect.anything());
  });

  it.each([
    ['our refund', {}, [ours('succeeded')], 're_succeeded', 'succeeded'],
    ['our live refund before our failed one', {}, [ours('failed'), ours('succeeded')], 're_succeeded', 'succeeded'],
    ['our failed refund', {}, [ours('failed')], 're_failed', 'failed'],
    ['a full refund made by hand', noWallet, [byHand()], 're_hand', 'succeeded'],
  ])('records what Stripe already holds: %s', async (_name, funding, data, id, outcome) => {
    for (const continued of [true, false]) {
      vi.clearAllMocks();
      const { service, rpc } = serviceStub(stripeRefund({ ...funding, provider_attempt_id: continued ? ATTEMPT : null }));
      mocks.refundsList.mockResolvedValueOnce({ data, has_more: false });
      if (!continued) mocks.refundsCreate.mockRejectedValueOnce(refusal('charge_already_refunded'));

      expect(await approve(service)).toMatchObject({ ok: true });
      expect(mocks.refundsCreate).toHaveBeenCalledTimes(continued ? 0 : 1);
      expect(rpc).toHaveBeenCalledWith('record_order_refund_provider_outcome', expect.objectContaining({
        p_provider_refund_id: id, p_outcome: outcome, p_amount_sen: 1500,
      }));
    }
  });

  it('never reads a failure before sending as a refusal', async () => {
    const row = stripeRefund();
    mocks.retrieve.mockRejectedValue(stripeError('StripeInvalidRequestError', 404, 'resource_missing'));
    const fresh = await approve(serviceStub(row).service);
    expect(fresh).toMatchObject({ ok: false, code: 'REFUND_FAILED' });
    expect(fresh).not.toHaveProperty('preserveReviewClaim');
    expect(row.provider_attempt_id).toBeNull();

    const open = stripeRefund({ provider_attempt_id: ATTEMPT });
    expect(await approve(serviceStub(open).service)).toMatchObject({ code: 'REFUND_RESULT_UNKNOWN', preserveReviewClaim: true });
    expect(open.provider_attempt_id).toBe(ATTEMPT);
    expect(mocks.refundsCreate).not.toHaveBeenCalled();
  });

  it('sends nothing when the refund was rejected in the meantime', async () => {
    const row = stripeRefund();
    const { service } = serviceStub(row);
    mocks.retrieve.mockImplementationOnce(async () => { row.status = 'rejected'; return { payment_intent: 'pi_1' }; });
    expect(await approve(service)).toMatchObject({ ok: false, code: 'INVALID_STATE', status: 409 });
    expect(mocks.refundsCreate).not.toHaveBeenCalled();
  });

  it('sends nothing when the attempt cannot be written', async () => {
    const { service } = serviceStub(stripeRefund(), [], { message: 'connection lost' });
    expect(await approve(service)).toMatchObject({ ok: false, code: 'DB_ERROR', status: 503 });
    expect(mocks.refundsCreate).not.toHaveBeenCalled();
  });

  it('joins an attempt that another caller opened', async () => {
    const row: Record<string, unknown> = stripeRefund();
    const { service } = serviceStub(row);
    mocks.retrieve.mockImplementationOnce(async () => { row.provider_attempt_id = ATTEMPT; return { payment_intent: 'pi_1' }; });
    expect(await approve(service)).toMatchObject({ ok: true });
    expect(mocks.refundsList).toHaveBeenCalledTimes(1);
    expect(usedKeys()).toEqual([`refund:refund-1:${ATTEMPT}`]);
  });

  it('keeps the attempt when the outcome cannot be saved', async () => {
    const row = stripeRefund();
    const { service, rpc } = serviceStub(row);
    rpc.mockImplementation(async (name: string) => (
      name === 'record_order_refund_provider_outcome' ? { data: null, error: { message: 'db_write_failed' } } : { data: null, error: null }
    ));
    expect(await approve(service)).toMatchObject({ ok: false, preserveReviewClaim: true });
    expect(row.provider_attempt_id).toEqual(expect.any(String));
  });
});

describe('processRefund manual refunds', () => {
  const manualRefund = () => ({ ...refundRow({ method: 'bank_transfer', provider: 'toyyibpay', provider_payment_id: 'bill-1' }), provider_attempt_id: null, manual_reference: null });
  const failing = (rpc: ReturnType<typeof serviceStub>['rpc'], failed: string) => rpc.mockImplementation(async (name: string) => (
    name === failed ? { data: null, error: { message: 'db_write_failed' } } : { data: null, error: null }
  ));
  const approve = (service: SupabaseClient, manualReference?: string) => (
    processRefund({ service, walletDb: service, refundId: 'refund-1', actorId: 'admin-1', manualReference })
  );
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  it('keeps the entered reference and the claim when saving fails', async () => {
    const row = manualRefund();
    const { service, rpc } = serviceStub(row);
    failing(rpc, 'complete_manual_order_refund');
    expect(await approve(service, ' TXN-123456 ')).toMatchObject({ ok: false, code: 'REFUND_FAILED', preserveReviewClaim: true });
    expect(row).toMatchObject({ provider_attempt_id: expect.any(String), manual_reference: 'TXN-123456' });
  });

  it('can save again after a failure', async () => {
    const row = manualRefund();
    const { service, rpc } = serviceStub(row);
    failing(rpc, 'complete_manual_order_refund');
    await approve(service, 'TXN-123456');
    failing(rpc, 'nothing');
    expect(await approve(service, 'TXN-123456')).toMatchObject({ ok: true });
  });

  it('keeps the claim when a check fails after the transfer was made', async () => {
    const { service, rpc } = serviceStub(manualRefund());
    failing(rpc, 'snapshot_order_refund_funding');
    expect(await approve(service, 'TXN-123456')).toMatchObject({ code: 'REFUND_FUNDING_INVALID', preserveReviewClaim: true });
    expect(await approve(service)).not.toHaveProperty('preserveReviewClaim');
  });

  it('writes no attempt without a reference', async () => {
    const row = manualRefund();
    const result = await approve(serviceStub(row).service);
    expect(result).toMatchObject({ code: 'MANUAL_REFUND_REFERENCE_REQUIRED' });
    expect(result).not.toHaveProperty('preserveReviewClaim');
    expect(row.provider_attempt_id).toBeNull();
  });
});

describe('processQueuedEventRefunds', () => {
  beforeEach(() => vi.clearAllMocks());

  it('hands a refund that cannot be automated to the admin queue instead of retrying it', async () => {
    const { service, updates } = serviceStub(
      refundRow({ method: 'bank_transfer', provider: 'toyyibpay', provider_payment_id: 'bill-1' }),
      [{ id: 'refund-1' }],
    );

    const result = await processQueuedEventRefunds(service);

    expect(result).toMatchObject({ processed: 0, handedToAdmin: 1 });
    expect(updates).toEqual([{ table: 'refunds', values: expect.objectContaining({ auto_process: false, provider_failure_code: 'MANUAL_REFUND_REQUIRED' }) }]);
  });
});

it('does not count an accepted provider request as completed reimbursement', async () => {
  const { service, rpc } = serviceStub(refundRow({ method: 'stripe_card', provider: 'stripe', provider_payment_id: 'cs_1' }), [{ id: 'refund-1' }]);
  rpc.mockImplementation(async (name: string) => (
    name === 'claim_queued_event_refunds'
      ? { data: [{ id: 'refund-1' }], error: null }
      : { data: { status: 'approved' }, error: null }
  ));
  mocks.retrieve.mockResolvedValue({ payment_intent: 'pi_1' });
  mocks.refundsCreate.mockResolvedValue({ id: 're_1', status: 'pending', amount: 1500, currency: 'myr' });
  const result = await processQueuedEventRefunds(service);
  expect(result.processed).toBe(0);
  expect(result).toMatchObject({ awaitingProvider: 1 });
});
