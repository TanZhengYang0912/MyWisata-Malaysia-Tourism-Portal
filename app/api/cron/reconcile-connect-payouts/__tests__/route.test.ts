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
    mocks.transfersRetrieve.mockResolvedValue({ id: 'tr_1', reversed: false });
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

  it('attaches and resolves unmatched recovery events that match metadata.withdrawalId', async () => {
    const wId = '11111111-1111-4111-8111-111111111111';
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
      return { data: { status: 'paid' }, error: null };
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
            },
            error: null,
          }),
        })),
      })),
    });
    mocks.payoutsRetrieve.mockResolvedValue({
      id: 'po_q1',
      status: 'paid',
      amount: 10000,
      currency: 'myr',
    });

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
});
