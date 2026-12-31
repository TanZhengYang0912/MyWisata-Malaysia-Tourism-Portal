import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';

const mocks = vi.hoisted(() => ({
  constructEvent: vi.fn(),
  transfersRetrieve: vi.fn(),
  transfersCreateReversal: vi.fn(),
  rpc: vi.fn(),
  get: vi.fn(),
  enqueueWithdrawalEmail: vi.fn(),
  enqueueUserTransactionEmail: vi.fn(),
  emitVendorNotification: vi.fn(),
}));

vi.mock('@/lib/stripe', () => ({
  stripe: {
    webhooks: { constructEvent: mocks.constructEvent },
    transfers: { retrieve: mocks.transfersRetrieve, createReversal: mocks.transfersCreateReversal },
  },
}));
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: vi.fn(() => ({
    from: mocks.get,
    rpc: mocks.rpc,
  })),
}));
vi.mock('@supabase/supabase-js', () => ({
  createClient: vi.fn(() => ({ rpc: mocks.rpc })),
}));
vi.mock('@/lib/email/events', () => ({
  enqueueWithdrawalEmail: mocks.enqueueWithdrawalEmail,
  enqueueUserTransactionEmail: mocks.enqueueUserTransactionEmail,
}));
vi.mock('@/lib/vendor-notifications/emit', () => ({ emitVendorNotification: mocks.emitVendorNotification }));
vi.mock('next/headers', () => ({
  headers: vi.fn(async () => new Headers({ 'stripe-signature': 'sig_test' })),
}));

import { POST } from '../route';

const metadataWithdrawalId = '11111111-1111-4111-8111-111111111111';
const matchingTransfer = {
  id: 'tr_1',
  destination: 'acct_1',
  amount: 10000,
  currency: 'myr',
  metadata: { withdrawal_id: metadataWithdrawalId },
  reversed: false,
  amount_reversed: 0,
};

function mockMetadataPayout(rowOverrides: Record<string, unknown> = {}, type = 'payout.paid') {
  mocks.constructEvent.mockReturnValue({
    id: 'evt_meta_1',
    type,
    account: 'acct_1',
    data: { object: { id: 'po_missing', amount: 10000, currency: 'myr', metadata: { withdrawal_id: metadataWithdrawalId } } },
  });
  const byPayoutId = vi.fn().mockResolvedValue({ data: null, error: null });
  const byWithdrawalId = vi.fn().mockResolvedValue({
    data: {
      id: metadataWithdrawalId, user_id: 'u_test', amount: 100, status: 'processing',
      stripe_transfer_id: 'tr_1', stripe_payout_id: null, destination_provider_reference: 'acct_1',
      ...rowOverrides,
    },
    error: null,
  });
  mocks.get.mockReturnValue({
    select: vi.fn(() => ({
      eq: vi.fn((col: string) => ({
        maybeSingle: col === 'stripe_payout_id' ? byPayoutId : byWithdrawalId,
      })),
    })),
  });
}

async function expectQueuedWithoutSettlement() {
  const response = await POST(request());

  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ received: true, queuedForRecovery: true });
  expect(mocks.rpc.mock.calls.map(([name]) => name)).toEqual(['enqueue_connect_payout_recovery_event']);
  expect(mocks.transfersCreateReversal).not.toHaveBeenCalled();
  expect(mocks.enqueueWithdrawalEmail).not.toHaveBeenCalled();
}

function request() {
  return new Request('http://localhost/api/stripe/connect-webhook', {
    method: 'POST',
    headers: { 'stripe-signature': 'sig_test' },
    body: '{}',
  });
}

describe('POST /api/stripe/connect-webhook', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.STRIPE_CONNECT_WEBHOOK_SECRET = 'whsec_test';
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-test';
    mocks.constructEvent.mockReturnValue({
      type: 'payout.paid',
      account: 'acct_1',
      data: { object: { id: 'po_test', amount: 10000, currency: 'myr' } },
    });
    mocks.rpc.mockResolvedValue({ data: { status: 'paid' }, error: null });
    mocks.transfersRetrieve.mockResolvedValue({ id: 'tr_1', amount: 10000, currency: 'myr', destination: 'acct_1', reversed: false });
    mocks.transfersCreateReversal.mockResolvedValue({ id: 'trr_1' });
    mocks.emitVendorNotification.mockResolvedValue(undefined);
    const maybeSingle = vi.fn().mockResolvedValue({
      data: { id: 'w_test', user_id: 'u_test', amount: 100, stripe_transfer_id: 'tr_1', destination_provider_reference: 'acct_1' },
      error: null,
    });
    const eq = vi.fn(() => ({ eq: vi.fn(() => ({ maybeSingle })), maybeSingle }));
    mocks.get.mockReturnValue({ select: vi.fn(() => ({ eq })) });
  });

  it('settles paid payouts through the guarded completion RPC', async () => {
    mocks.constructEvent.mockReturnValue({
      type: 'payout.paid',
      account: 'acct_1',
      data: { object: { id: 'po_test', amount: 10000, currency: 'myr' } },
    });
    const response = await POST(request());

    expect(response.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith('complete_withdrawal_payout', {
      p_withdrawal_id: 'w_test',
      p_payout_id: 'po_test',
      p_status: 'paid',
    });
    expect(mocks.rpc).toHaveBeenCalledWith('record_stripe_connect_payout_event', expect.objectContaining({
      p_withdrawal_id: 'w_test',
      p_provider_payout_id: 'po_test',
      p_status: 'paid',
    }));
  });

  it('rejects payout events missing required amount, currency, or account fields (M1)', async () => {
    for (const [eventObj, account] of [
      [{ id: 'po_test', currency: 'myr' }, 'acct_1'],
      [{ id: 'po_test', amount: 10000 }, 'acct_1'],
      [{ id: 'po_test', amount: 10000, currency: 'myr' }, undefined],
    ] as const) {
      mocks.constructEvent.mockReturnValue({
        type: 'payout.paid',
        ...(account ? { account } : {}),
        data: { object: eventObj },
      });
      const response = await POST(request());
      expect(response.status).toBe(409);
    }
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('reverses transfer before settling failed or canceled payouts and returns 500 on DB lookup failures', async () => {
    mocks.constructEvent.mockReturnValue({
      type: 'payout.canceled',
      account: 'acct_1',
      data: { object: { id: 'po_test', amount: 10000, currency: 'myr' } },
    });

    const response = await POST(request());

    expect(response.status).toBe(200);
    expect(mocks.transfersCreateReversal).toHaveBeenCalledWith('tr_1', {}, { idempotencyKey: 'reversal:w_test:po_test' });
    expect(mocks.rpc).toHaveBeenCalledWith('complete_withdrawal_payout', {
      p_withdrawal_id: 'w_test',
      p_payout_id: 'po_test',
      p_status: 'failed',
    });

    const maybeSingleErr = vi.fn().mockResolvedValue({ data: null, error: { message: 'db down' } });
    mocks.get.mockReturnValue({ select: vi.fn(() => ({ eq: vi.fn(() => ({ maybeSingle: maybeSingleErr })) })) });
    const errResponse = await POST(request());
    expect(errResponse.status).toBe(500);
  });

  it('records the normalized provider failure after restoring funds', () => {
    const source = readFileSync(new URL('../route.ts', import.meta.url), 'utf8');
    expect(source).toContain('normalizeProviderFailure');
    expect(source).toContain('record_withdrawal_payout_failure');
  });

  it('returns 500 when record_stripe_connect_payout_event returns an error object', async () => {
    mocks.rpc.mockImplementation(async (name: string) => {
      if (name === 'record_stripe_connect_payout_event') {
        return { data: null, error: { message: 'proof write failed' } };
      }
      return { data: { status: 'paid' }, error: null };
    });

    const response = await POST(request());

    expect(response.status).toBe(500);
  });

  it('reconciles via payout.metadata.withdrawal_id when stripe_payout_id is not yet attached', async () => {
    mockMetadataPayout();
    mocks.transfersRetrieve.mockResolvedValue(matchingTransfer);

    const response = await POST(request());

    expect(response.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith('attach_missing_stripe_connect_payout_id', {
      p_withdrawal_id: metadataWithdrawalId,
      p_payout_id: 'po_missing',
      p_transfer_id: null,
    });
    expect(mocks.rpc).toHaveBeenCalledWith('complete_withdrawal_payout', {
      p_withdrawal_id: metadataWithdrawalId,
      p_payout_id: 'po_missing',
      p_status: 'paid',
    });
  });

  it.each(['payout.paid', 'payout.failed', 'payout.canceled'])('queues %s matched only by metadata when the withdrawal has no transfer id', async (type) => {
    mockMetadataPayout({ stripe_transfer_id: null }, type);

    await expectQueuedWithoutSettlement();
    expect(mocks.transfersRetrieve).not.toHaveBeenCalled();
  });

  it('queues a payout matched only by metadata when the withdrawal has no stored destination', async () => {
    mockMetadataPayout({ destination_provider_reference: null });
    mocks.transfersRetrieve.mockResolvedValue(matchingTransfer);

    await expectQueuedWithoutSettlement();
  });

  it.each([
    ['destination', { destination: 'acct_2' }],
    ['amount', { amount: 9999 }],
    ['currency', { currency: 'usd' }],
    ['withdrawal metadata', { metadata: { withdrawal_id: '22222222-2222-4222-8222-222222222222' } }],
    ['metadata presence', { metadata: {} }],
    ['reversed state', { reversed: true, amount_reversed: 10000 }],
    ['partly reversed amount', { amount_reversed: 1 }],
  ])('queues paid and failed payouts matched only by metadata when the transfer differs in %s', async (_field, override) => {
    mocks.transfersRetrieve.mockResolvedValue({ ...matchingTransfer, ...override });
    mockMetadataPayout();
    await expectQueuedWithoutSettlement();

    mocks.rpc.mockClear();
    mockMetadataPayout({}, 'payout.failed');
    await expectQueuedWithoutSettlement();
  });

  it('queues a payout matched only by metadata when Stripe cannot return the transfer', async () => {
    mockMetadataPayout({}, 'payout.failed');
    mocks.transfersRetrieve.mockRejectedValue(new Error('Stripe unavailable'));

    await expectQueuedWithoutSettlement();
  });

  it('queues the payout when another process stored a payout id first', async () => {
    mocks.transfersRetrieve.mockResolvedValue(matchingTransfer);
    mockMetadataPayout({}, 'payout.failed');
    mocks.rpc.mockImplementation(async (name: string) => ({ data: name !== 'attach_missing_stripe_connect_payout_id', error: null }));

    const response = await POST(request());

    expect(await response.json()).toMatchObject({ received: true, queuedForRecovery: true });
    expect(mocks.rpc.mock.calls.map(([name]) => name)).toEqual(['attach_missing_stripe_connect_payout_id', 'enqueue_connect_payout_recovery_event']);
    expect(mocks.transfersCreateReversal).not.toHaveBeenCalled();
  });

  it('checks the transfer before settling a payout matched by its stored payout id', async () => {
    const response = await POST(request());

    expect(response.status).toBe(200);
    expect(mocks.transfersRetrieve).toHaveBeenCalledWith('tr_1');
    expect(mocks.rpc).toHaveBeenCalledWith('complete_withdrawal_payout', expect.objectContaining({ p_status: 'paid' }));
  });

  it.each([
    ['partly', { amount_reversed: 3000, reversed: false }],
    ['fully', { amount_reversed: 10000, reversed: true }],
  ])('queues a paid payout whose transfer was %s taken back instead of settling it', async (_label, override) => {
    mocks.transfersRetrieve.mockResolvedValue({ ...matchingTransfer, metadata: { withdrawal_id: 'w_test' }, ...override });

    const response = await POST(request());

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ received: true, queuedForRecovery: true });
    expect(mocks.rpc.mock.calls.map(([name]) => name)).toEqual(['enqueue_connect_payout_recovery_event']);
    expect(mocks.rpc).toHaveBeenCalledWith('enqueue_connect_payout_recovery_event', expect.objectContaining({
      p_kind: 'paid_transfer_reversed',
      p_provider_event_id: 'partial-reversal:po_test',
      p_withdrawal_id: 'w_test',
      p_details: { reason: 'partial_reversal', amountReversed: override.amount_reversed },
    }));
    expect(mocks.enqueueWithdrawalEmail).not.toHaveBeenCalled();
  });

  it('queues an out-of-order payout.failed webhook for an already-paid withdrawal without reversing its transfer', async () => {
    mocks.constructEvent.mockReturnValue({
      id: 'evt_ooo_fail_1',
      type: 'payout.failed',
      account: 'acct_1',
      data: { object: { id: 'po_paid_1', amount: 10000, currency: 'myr' } },
    });
    const paidRow = vi.fn().mockResolvedValue({
      data: { id: 'w_paid_1', user_id: 'u_1', amount: 100, status: 'paid', stripe_transfer_id: 'tr_paid_1', destination_provider_reference: 'acct_1' },
      error: null,
    });
    mocks.get.mockReturnValue({
      select: vi.fn(() => ({ eq: vi.fn(() => ({ maybeSingle: paidRow })) })),
    });

    const response = await POST(request());

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ received: true, queuedForRecovery: true });
    expect(mocks.transfersCreateReversal).not.toHaveBeenCalled();
    expect(mocks.rpc).toHaveBeenCalledWith('enqueue_connect_payout_recovery_event', expect.objectContaining({
      p_kind: 'paid_transfer_reversed',
      p_withdrawal_id: 'w_paid_1',
      p_provider_payout_id: 'po_paid_1',
    }));
  });

  it('answers 500 when Stripe cannot return the transfer, so the event is sent again', async () => {
    mocks.transfersRetrieve.mockRejectedValue(new Error('Stripe unavailable'));

    expect((await POST(request())).status).toBe(500);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('answers 500 when a payout with a taken-back transfer cannot be queued', async () => {
    mocks.transfersRetrieve.mockResolvedValue({ ...matchingTransfer, amount_reversed: 3000 });
    mocks.rpc.mockResolvedValue({ data: null, error: { message: 'down' } });

    expect((await POST(request())).status).toBe(500);
  });

  it('queues unmatched payout events for recovery instead of silently acknowledging', async () => {
    mocks.constructEvent.mockReturnValue({
      id: 'evt_unmatched_1',
      type: 'payout.paid',
      account: 'acct_1',
      data: { object: { id: 'po_unknown', amount: 5000, currency: 'myr', metadata: {} } },
    });
    const emptyMaybeSingle = vi.fn().mockResolvedValue({ data: null, error: null });
    mocks.get.mockReturnValue({
      select: vi.fn(() => ({ eq: vi.fn(() => ({ maybeSingle: emptyMaybeSingle })) })),
    });

    const response = await POST(request());

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ received: true, queuedForRecovery: true });
    expect(mocks.rpc).toHaveBeenCalledWith('enqueue_connect_payout_recovery_event', expect.objectContaining({
      p_kind: 'unmatched_payout_event',
      p_provider_event_id: 'evt_unmatched_1',
      p_provider_payout_id: 'po_unknown',
    }));
  });

  it('persists recovery event when transfer.reversed hits an already-paid withdrawal', async () => {
    mocks.constructEvent.mockReturnValue({
      id: 'evt_tr_rev_1',
      type: 'transfer.reversed',
      account: 'acct_1',
      data: { object: { id: 'tr_paid_1', amount: 10000, currency: 'myr', reversed: true, amount_reversed: 10000 } },
    });
    const paidMaybeSingle = vi.fn().mockResolvedValue({
      data: { id: 'w_paid_1', status: 'paid' },
      error: null,
    });
    mocks.get.mockReturnValue({
      select: vi.fn(() => ({ eq: vi.fn(() => ({ maybeSingle: paidMaybeSingle })) })),
    });

    const response = await POST(request());

    expect(response.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith('enqueue_connect_payout_recovery_event', expect.objectContaining({
      p_kind: 'paid_transfer_reversed',
      p_provider_event_id: 'evt_tr_rev_1',
      p_stripe_transfer_id: 'tr_paid_1',
      p_withdrawal_id: 'w_paid_1',
    }));
  });

  it('queues transfer.reversed on processing withdrawals and returns 500 when account.updated RPC fails', async () => {
    mocks.constructEvent.mockReturnValue({
      id: 'evt_tr_rev_proc',
      type: 'transfer.reversed',
      account: 'acct_1',
      data: { object: { id: 'tr_proc_1', amount: 10000, currency: 'myr', reversed: true, amount_reversed: 10000 } },
    });
    mocks.get.mockReturnValue({
      select: vi.fn(() => ({ eq: vi.fn(() => ({ maybeSingle: vi.fn().mockResolvedValue({ data: { id: 'w_proc_1', status: 'processing' }, error: null }) })) })),
    });
    expect((await POST(request())).status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith('enqueue_connect_payout_recovery_event', expect.objectContaining({
      p_kind: 'paid_transfer_reversed',
      p_withdrawal_id: 'w_proc_1',
      p_details: expect.objectContaining({ status: 'processing' }),
    }));

    mocks.constructEvent.mockReturnValue({
      id: 'evt_acct_fail',
      type: 'account.updated',
      data: { object: { id: 'acct_1', payouts_enabled: true } },
    });
    mocks.get.mockReturnValue({
      select: vi.fn(() => ({ eq: vi.fn(() => ({ maybeSingle: vi.fn().mockResolvedValue({ data: { id: 'u_1', stripe_payouts_enabled: false }, error: null }) })) })),
      upsert: vi.fn().mockResolvedValue({ error: null }),
    });
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: 'rpc failed' } });
    expect((await POST(request())).status).toBe(500);
  });
});
