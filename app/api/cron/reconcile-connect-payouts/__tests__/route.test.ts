import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  payoutsRetrieve: vi.fn(),
  transfersRetrieve: vi.fn(),
  transfersCreateReversal: vi.fn(),
  from: vi.fn(),
  enqueueWithdrawalEmail: vi.fn(),
  notifyApprovedVendorsForWithdrawal: vi.fn(),
}));

vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: vi.fn(() => ({
    rpc: mocks.rpc,
    from: mocks.from,
  })),
}));
vi.mock('@/lib/stripe', () => ({
  stripe: {
    payouts: { retrieve: mocks.payoutsRetrieve },
    transfers: {
      retrieve: mocks.transfersRetrieve,
      createReversal: mocks.transfersCreateReversal,
    },
  },
}));
vi.mock('@/lib/email/events', () => ({ enqueueWithdrawalEmail: mocks.enqueueWithdrawalEmail }));
vi.mock('@/lib/payouts/notify-vendor', () => ({ notifyApprovedVendorsForWithdrawal: mocks.notifyApprovedVendorsForWithdrawal }));

import { POST } from '../route';

const wId = '11111111-1111-4111-8111-111111111111';
const matchingTransfer = {
  id: 'tr_1',
  destination: 'acct_1',
  amount: 10000,
  currency: 'myr',
  metadata: { withdrawal_id: wId },
  reversed: false,
  amount_reversed: 0,
};

function mockRecovery(rowOverrides: Record<string, unknown> = {}, payoutStatus = 'paid') {
  mocks.rpc.mockImplementation(async (name: string) => {
    if (name === 'claim_connect_payout_reconciliation') {
      return {
        data: {
          withdrawals: [],
          recoveryEvents: [{
            id: 'q-1',
            providerEventId: 'evt_q1',
            providerPayoutId: 'po_q1',
            stripeAccountId: 'acct_1',
            withdrawalId: null,
            amountSen: 10000,
            currency: 'MYR',
            details: { metadataWithdrawalId: wId },
          }],
        },
        error: null,
      };
    }
    return { data: { status: payoutStatus }, error: null };
  });
  mocks.from.mockReturnValue({
    select: vi.fn(() => ({
      eq: vi.fn(() => ({
        maybeSingle: vi.fn().mockResolvedValue({
          data: {
            id: wId,
            user_id: 'u-1',
            amount: 100,
            status: 'processing',
            stripe_transfer_id: 'tr_1',
            stripe_payout_id: null,
            destination_provider_reference: 'acct_1',
            ...rowOverrides,
          },
          error: null,
        }),
      })),
    })),
  });
  mocks.payoutsRetrieve.mockResolvedValue({ id: 'po_q1', status: payoutStatus, amount: 10000, currency: 'myr' });
}

async function expectUnresolved() {
  const res = await POST(cronRequest());

  expect(res.status).toBe(200);
  expect((await res.json()).data).toMatchObject({ settledPaid: 0, settledFailed: 0, recoveryResolved: 0 });
  expect(mocks.rpc.mock.calls.map(([name]) => name)).toEqual(['claim_connect_payout_reconciliation']);
  expect(mocks.transfersCreateReversal).not.toHaveBeenCalled();
  expect(mocks.enqueueWithdrawalEmail).not.toHaveBeenCalled();
}

function cronRequest() {
  return new Request('http://localhost/api/cron/reconcile-connect-payouts', {
    method: 'POST',
    headers: { authorization: 'Bearer test-cron-secret' },
  });
}

describe('POST /api/cron/reconcile-connect-payouts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('CRON_SECRET', 'test-cron-secret');
    mocks.enqueueWithdrawalEmail.mockResolvedValue(undefined);
    mocks.notifyApprovedVendorsForWithdrawal.mockResolvedValue(undefined);
    mocks.transfersRetrieve.mockResolvedValue({ id: 'tr_1', amount: 15000, currency: 'myr', destination: 'acct_1', reversed: false });
    mocks.transfersCreateReversal.mockResolvedValue({ id: 'trr_1' });
  });

  afterEach(() => vi.unstubAllEnvs());

  it('rejects missing or invalid CRON_SECRET', async () => {
    const res = await POST(new Request('http://localhost/api/cron/reconcile-connect-payouts', { method: 'POST' }));
    expect(res.status).toBe(401);
  });

  it('settles paid processing Connect withdrawals via Stripe API retrieve', async () => {
    mocks.rpc.mockImplementation(async (name: string) => {
      if (name === 'claim_connect_payout_reconciliation') {
        return {
          data: {
            withdrawals: [{
              id: 'w-paid-1',
              userId: 'u-1',
              amountSen: 15000,
              stripeTransferId: 'tr_1',
              stripePayoutId: 'po_1',
              stripeAccountId: 'acct_1',
            }],
            recoveryEvents: [],
          },
          error: null,
        };
      }
      return { data: { status: 'paid' }, error: null };
    });
    mocks.payoutsRetrieve.mockResolvedValue({
      id: 'po_1',
      status: 'paid',
      amount: 15000,
      currency: 'myr',
      arrival_date: 1_797_200_000,
    });

    const res = await POST(cronRequest());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data).toMatchObject({ settledPaid: 1, settledFailed: 0 });
    expect(mocks.rpc).toHaveBeenCalledWith('complete_withdrawal_payout', {
      p_withdrawal_id: 'w-paid-1',
      p_payout_id: 'po_1',
      p_status: 'paid',
    });
    expect(mocks.rpc).toHaveBeenCalledWith('record_stripe_connect_payout_event', expect.objectContaining({
      p_withdrawal_id: 'w-paid-1',
      p_verification_method: 'stripe_api_retrieve',
      p_ingestion_source: 'stripe_connect_cron',
    }));
  });

  it.each([
    ['partly', { amount_reversed: 3000, reversed: false }],
    ['fully', { amount_reversed: 15000, reversed: true }],
  ])('leaves a paid payout unsettled and queues it when its transfer was %s taken back', async (_label, override) => {
    mocks.rpc.mockImplementation(async (name: string) => (name === 'claim_connect_payout_reconciliation'
      ? {
          data: {
            withdrawals: [{
              id: 'w-paid-1', userId: 'u-1', amountSen: 15000,
              stripeTransferId: 'tr_1', stripePayoutId: 'po_1', stripeAccountId: 'acct_1',
            }],
            recoveryEvents: [],
          },
          error: null,
        }
      : { data: null, error: null }));
    mocks.payoutsRetrieve.mockResolvedValue({ id: 'po_1', status: 'paid', amount: 15000, currency: 'myr' });
    mocks.transfersRetrieve.mockResolvedValue({ id: 'tr_1', amount: 15000, currency: 'myr', destination: 'acct_1', ...override });

    const res = await POST(cronRequest());

    expect((await res.json()).data).toMatchObject({ settledPaid: 0, pending: 1 });
    expect(mocks.rpc.mock.calls.map(([name]) => name)).toEqual(['claim_connect_payout_reconciliation', 'enqueue_connect_payout_recovery_event']);
    expect(mocks.rpc).toHaveBeenCalledWith('enqueue_connect_payout_recovery_event', expect.objectContaining({
      p_provider_event_id: 'partial-reversal:po_1',
      p_provider_payout_id: 'po_1',
      p_withdrawal_id: 'w-paid-1',
      p_details: { reason: 'partial_reversal', amountReversed: override.amount_reversed },
    }));
    expect(mocks.enqueueWithdrawalEmail).not.toHaveBeenCalled();
  });

  it('attaches and resolves unmatched recovery events that match metadata.withdrawalId', async () => {
    mockRecovery();
    mocks.transfersRetrieve.mockResolvedValue(matchingTransfer);

    const res = await POST(cronRequest());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data).toMatchObject({ recoveryResolved: 1 });
    expect(mocks.rpc).toHaveBeenCalledWith('attach_missing_stripe_connect_payout_id', {
      p_withdrawal_id: wId,
      p_payout_id: 'po_q1',
      p_transfer_id: 'tr_1',
    });
    expect(mocks.rpc).toHaveBeenCalledWith('resolve_connect_payout_recovery_event', expect.objectContaining({
      p_queue_id: 'q-1',
      p_withdrawal_id: wId,
    }));
  });

  // A row past `approved` or `processing` skips the attach step, so it needs the same confirmation.
  describe.each(['approved', 'processing', 'paid', 'failed'])('recovery of a %s withdrawal without a payout id', (status) => {
    it.each(['paid', 'failed'])('stays unresolved without a transfer id when the payout is %s', async (payoutStatus) => {
      mockRecovery({ status, stripe_transfer_id: null }, payoutStatus);

      await expectUnresolved();
      expect(mocks.transfersRetrieve).not.toHaveBeenCalled();
    });

    it('stays unresolved without a stored destination', async () => {
      mockRecovery({ status, destination_provider_reference: null });
      mocks.transfersRetrieve.mockResolvedValue(matchingTransfer);

      await expectUnresolved();
    });

    it.each([
      ['destination', { destination: 'acct_2' }],
      ['amount', { amount: 9999 }],
      ['currency', { currency: 'usd' }],
      ['withdrawal metadata', { metadata: { withdrawal_id: '22222222-2222-4222-8222-222222222222' } }],
      ['metadata presence', { metadata: {} }],
      ['reversed state', { reversed: true, amount_reversed: 10000 }],
      ['partly reversed amount', { amount_reversed: 1 }],
    ])('stays unresolved when the transfer differs in %s', async (_field, override) => {
      mockRecovery({ status }, 'failed');
      mocks.transfersRetrieve.mockResolvedValue({ ...matchingTransfer, ...override });

      await expectUnresolved();
    });

    it('stays unresolved when Stripe cannot return the transfer', async () => {
      mockRecovery({ status }, 'failed');
      mocks.transfersRetrieve.mockRejectedValue(new Error('Stripe unavailable'));

      await expectUnresolved();
    });
  });

  it('leaves the event for the next run when another process stored a payout id first', async () => {
    mockRecovery({}, 'failed');
    mocks.transfersRetrieve.mockResolvedValue(matchingTransfer);
    const answer = mocks.rpc.getMockImplementation()!;
    mocks.rpc.mockImplementation(async (name: string) => (name === 'attach_missing_stripe_connect_payout_id'
      ? { data: false, error: null }
      : answer(name)));

    const res = await POST(cronRequest());

    expect((await res.json()).data).toMatchObject({ settledPaid: 0, settledFailed: 0, recoveryResolved: 0 });
    expect(mocks.rpc.mock.calls.map(([name]) => name)).toEqual(['claim_connect_payout_reconciliation', 'attach_missing_stripe_connect_payout_id']);
    expect(mocks.transfersCreateReversal).not.toHaveBeenCalled();
  });

  it('settles a recovery event whose payout id is already stored as before, using the event account', async () => {
    mockRecovery({ stripe_payout_id: 'po_q1', stripe_transfer_id: null, destination_provider_reference: null });

    const res = await POST(cronRequest());

    expect((await res.json()).data).toMatchObject({ settledPaid: 1, recoveryResolved: 1 });
    expect(mocks.transfersRetrieve).not.toHaveBeenCalled();
    expect(mocks.payoutsRetrieve).toHaveBeenCalledWith('po_q1', {}, { stripeAccount: 'acct_1' });
    expect(mocks.rpc).not.toHaveBeenCalledWith('attach_missing_stripe_connect_payout_id', expect.anything());
  });

  it('flags paid_transfer_reversed recovery events for manual review without auto-reversing or resolving', async () => {
    mocks.rpc.mockResolvedValueOnce({
      data: {
        withdrawals: [],
        recoveryEvents: [{
          id: 'q-rev-1',
          kind: 'paid_transfer_reversed',
          providerEventId: 'evt_rev_1',
          providerPayoutId: null,
          stripeTransferId: 'tr_rev_1',
          stripeAccountId: 'acct_1',
          withdrawalId: wId,
          amountSen: 10000,
          currency: 'MYR',
          details: { status: 'paid', amountReversed: 10000 },
        }],
      },
      error: null,
    });

    const res = await POST(cronRequest());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data).toMatchObject({ transferReversalsFlagged: 1, recoveryResolved: 0 });
    expect(mocks.transfersCreateReversal).not.toHaveBeenCalled();
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });
});
