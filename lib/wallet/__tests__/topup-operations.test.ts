import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  customersCreate: vi.fn(),
  sessionsCreate: vi.fn(),
  sessionsRetrieve: vi.fn(),
  sessionsExpire: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/stripe', () => ({
  stripe: {
    customers: { create: mocks.customersCreate },
    checkout: {
      sessions: {
        create: mocks.sessionsCreate,
        retrieve: mocks.sessionsRetrieve,
        expire: mocks.sessionsExpire,
      },
    },
  },
}));
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: () => ({ rpc: mocks.rpc }),
}));

import { startOrResumeWalletTopUp } from '@/lib/wallet/topup-operations';

const checkoutUrl = 'https://checkout.stripe.test/cs_test_wallet_topup';

function makeOperation(overrides: Record<string, unknown> = {}) {
  return {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    owner_user_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    amount_sen: 5000,
    is_live: false,
    state: 'checking',
    customer_email: 'customer@example.test',
    customer_name: 'Test Customer',
    stripe_customer_id: 'cus_test_wallet_topup',
    stripe_customer_idempotency_key: 'wallet-topup-customer:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    stripe_session_id: null,
    stripe_session_idempotency_key: 'wallet-topup-session:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    checkout_url: null,
    success_url: 'http://localhost:3000/customer/wallet?topup=success',
    cancel_url: 'http://localhost:3000/customer/wallet?topup=cancel',
    session_expires_at: null,
    created_at: new Date(Date.now() - 60_000).toISOString(),
    email_state: 'not_required',
    reconcile_lease_token: null,
    ...overrides,
  };
}

function makeStripeSession(overrides: Record<string, unknown> = {}) {
  return {
    id: 'cs_test_wallet_topup',
    url: checkoutUrl,
    livemode: false,
    expires_at: Math.floor(Date.now() / 1000) + 1800,
    status: 'open',
    payment_status: 'unpaid',
    amount_total: 5000,
    currency: 'myr',
    metadata: {
      payment_kind: 'topup',
      user_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      topup_operation_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    },
    ...overrides,
  };
}

describe('wallet top-up operation recovery', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.APP_URL = 'http://localhost:3000';
    process.env.STRIPE_SECRET_KEY = 'sk_test_fixture';

    mocks.rpc.mockImplementation(async (name: string) => {
      if (name === 'prepare_wallet_topup_operation') {
        return { data: makeOperation(), error: null };
      }
      if (name === 'record_wallet_topup_session') {
        return {
          data: makeOperation({
            state: 'open',
            stripe_session_id: 'cs_test_wallet_topup',
            checkout_url: checkoutUrl,
          }),
          error: null,
        };
      }
      if (name === 'update_wallet_topup_provider_state') {
        return { data: makeOperation(), error: null };
      }
      throw new Error(`Unexpected RPC: ${name}`);
    });

    mocks.sessionsCreate.mockResolvedValue(makeStripeSession());
    mocks.sessionsRetrieve.mockResolvedValue(makeStripeSession());
  });

  it('retries an unresolved checking operation with the persisted idempotency key', async () => {
    const result = await startOrResumeWalletTopUp({
      ownerUserId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      email: 'customer@example.test',
      fullName: 'Test Customer',
      amountSen: 5000,
      operationId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    });

    expect(mocks.sessionsCreate).toHaveBeenCalledOnce();
    expect(mocks.sessionsCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({
          payment_kind: 'topup',
          user_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
          topup_operation_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        }),
      }),
      {
        idempotencyKey: 'wallet-topup-session:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        timeout: 10_000,
        maxNetworkRetries: 0,
      },
    );
    expect(mocks.rpc).toHaveBeenCalledWith('record_wallet_topup_session', expect.objectContaining({
      p_operation_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      p_session_id: 'cs_test_wallet_topup',
      p_checkout_url: checkoutUrl,
    }));
    expect(result).toEqual({
      state: 'open',
      operationId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      amountSen: 5000,
      checkoutUrl,
    });
  });

  it('does not expose a late Stripe checkout URL after cancellation won the create race', async () => {
    mocks.rpc.mockImplementation(async (name: string) => {
      if (name === 'prepare_wallet_topup_operation') return { data: makeOperation({ state: 'checking' }), error: null };
      if (name === 'record_wallet_topup_session') {
        return {
          data: makeOperation({
            state: 'cancelled',
            stripe_session_id: 'cs_test_wallet_topup',
            checkout_url: null,
            reconciliation_required: true,
          }),
          error: null,
        };
      }
      throw new Error(`Unexpected RPC: ${name}`);
    });

    const result = await startOrResumeWalletTopUp({
      ownerUserId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      email: 'customer@example.test',
      fullName: 'Test Customer',
      amountSen: 5000,
      operationId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    });

    expect(result).toEqual({
      state: 'cancelled',
      operationId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      amountSen: 5000,
    });
    expect(result).not.toHaveProperty('checkoutUrl');
  });

  it('retrieves a known Stripe session instead of creating another one', async () => {
    mocks.rpc.mockImplementation(async (name: string) => {
      if (name === 'prepare_wallet_topup_operation') {
        return { data: makeOperation({ state: 'checking', stripe_session_id: 'cs_test_wallet_topup' }), error: null };
      }
      if (name === 'update_wallet_topup_provider_state') {
        return { data: makeOperation({ state: 'checking', stripe_session_id: 'cs_test_wallet_topup' }), error: null };
      }
      throw new Error(`Unexpected RPC: ${name}`);
    });

    const result = await startOrResumeWalletTopUp({
      ownerUserId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      email: 'customer@example.test',
      fullName: 'Test Customer',
      amountSen: 5000,
      operationId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    });

    expect(mocks.sessionsRetrieve).toHaveBeenCalledWith(
      'cs_test_wallet_topup',
      undefined,
      { timeout: 6_000, maxNetworkRetries: 0 },
    );
    expect(mocks.sessionsCreate).not.toHaveBeenCalled();
    expect(result).toEqual({
      state: 'open',
      operationId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      amountSen: 5000,
      checkoutUrl,
    });
  });

  it('does not mint a new Stripe session after the idempotency safety window', async () => {
    const staleOperation = makeOperation({
      created_at: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
    });
    const expiredOperation = makeOperation({
      created_at: staleOperation.created_at,
      state: 'expired',
    });
    mocks.rpc.mockImplementation(async (name: string) => {
      if (name === 'prepare_wallet_topup_operation') return { data: staleOperation, error: null };
      if (name === 'update_wallet_topup_provider_state') return { data: expiredOperation, error: null };
      throw new Error(`Unexpected RPC: ${name}`);
    });

    const result = await startOrResumeWalletTopUp({
      ownerUserId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      email: 'customer@example.test',
      fullName: 'Test Customer',
      amountSen: 5000,
      operationId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    });

    expect(mocks.sessionsCreate).not.toHaveBeenCalled();
    expect(mocks.rpc).toHaveBeenCalledWith('update_wallet_topup_provider_state', expect.objectContaining({
      p_operation_id: staleOperation.id,
      p_state: 'expired',
    }));
    expect(result).toEqual({
      state: 'expired',
      operationId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      amountSen: 5000,
    });
  });

  it('cancels a pre-session checking operation cleanly without stranding it', async () => {
    const { cancelWalletTopUp, getWalletTopUp } = await import('../topup-operations');
    const pendingOp = makeOperation({
      state: 'checking',
      stripe_session_id: null,
      created_at: new Date(Date.now() - 30_000).toISOString(),
    });
    const cancelledOp = { ...pendingOp, state: 'cancelled' };
    const creditedOp = makeOperation({
      id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      state: 'credited',
      amount_sen: 5000,
    });
    const paidOp = makeOperation({
      id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      state: 'paid_pending_credit',
      stripe_session_id: 'cs_test_wallet_topup',
    });

    mocks.rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => {
      if (name === 'get_wallet_topup_operation') {
        return { data: args.p_operation_id === paidOp.id ? paidOp : pendingOp, error: null };
      }
      if (name === 'update_wallet_topup_provider_state') {
        if (args.p_state === 'cancelled') return { data: cancelledOp, error: null };
        if (args.p_state === 'paid_pending_credit') return { data: creditedOp, error: null };
      }
      throw new Error(`Unexpected RPC: ${name}`);
    });

    const cancelResult = await cancelWalletTopUp(
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      pendingOp.id,
    );
    expect(cancelResult).toEqual({
      state: 'cancelled',
      operationId: pendingOp.id,
      amountSen: 5000,
    });

    mocks.sessionsRetrieve.mockResolvedValue(makeStripeSession({
      payment_status: 'paid',
      status: 'complete',
      payment_intent: 'pi_test_1',
      metadata: {
        payment_kind: 'topup',
        user_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        topup_operation_id: paidOp.id,
      },
    }));
    const creditedResult = await getWalletTopUp(
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      paidOp.id,
    );
    expect(creditedResult?.state).toBe('credited');
  });

  it('keeps a brand-new pre-session operation in checking when cancelled within the create window', async () => {
    const { cancelWalletTopUp } = await import('../topup-operations');
    const freshOp = makeOperation({
      state: 'checking',
      stripe_session_id: null,
      created_at: new Date(Date.now() - 2_000).toISOString(),
    });

    mocks.rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => {
      if (name === 'get_wallet_topup_operation') return { data: freshOp, error: null };
      if (name === 'update_wallet_topup_provider_state') {
        return { data: { ...freshOp, state: args.p_state }, error: null };
      }
      throw new Error(`Unexpected RPC: ${name}`);
    });

    const result = await cancelWalletTopUp('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', freshOp.id);
    expect(mocks.rpc).toHaveBeenCalledWith('update_wallet_topup_provider_state', expect.objectContaining({
      p_operation_id: freshOp.id,
      p_state: 'checking',
    }));
    expect(result).toEqual({
      state: 'checking',
      operationId: freshOp.id,
      amountSen: 5000,
    });
  });

  it('preserves paid_pending_credit on transient Stripe retrieve errors', async () => {
    const { getWalletTopUp } = await import('../topup-operations');
    const paidPendingOp = makeOperation({
      state: 'paid_pending_credit',
      stripe_session_id: 'cs_test_wallet_topup',
    });

    mocks.rpc.mockImplementation(async (name: string) => {
      if (name === 'get_wallet_topup_operation') return { data: paidPendingOp, error: null };
      throw new Error(`Unexpected RPC: ${name}`);
    });
    mocks.sessionsRetrieve.mockRejectedValue(new Error('Stripe timeout'));

    const result = await getWalletTopUp('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', paidPendingOp.id);
    expect(mocks.rpc).not.toHaveBeenCalledWith('update_wallet_topup_provider_state', expect.anything());
    expect(result).toEqual({
      state: 'paid_pending_credit',
      operationId: paidPendingOp.id,
      amountSen: 5000,
    });
  });

  it('refuses to expire a Stripe session in cancelWalletTopUp when metadata mismatches', async () => {
    const { cancelWalletTopUp } = await import('../topup-operations');
    const openOp = makeOperation({
      state: 'open',
      stripe_session_id: 'cs_test_wallet_topup',
      checkout_url: checkoutUrl,
    });

    mocks.rpc.mockImplementation(async (name: string) => {
      if (name === 'get_wallet_topup_operation') return { data: openOp, error: null };
      throw new Error(`Unexpected RPC: ${name}`);
    });
    mocks.sessionsRetrieve.mockResolvedValue(makeStripeSession({
      metadata: {
        payment_kind: 'topup',
        user_id: '99999999-9999-4999-8999-999999999999',
        topup_operation_id: openOp.id,
      },
    }));

    await expect(cancelWalletTopUp('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', openOp.id))
      .rejects.toThrow('wallet_topup_provider_session_mismatch');
    expect(mocks.sessionsExpire).not.toHaveBeenCalled();
  });

  it('transitions to checking when cancel expires the session but follow-up retrieve fails', async () => {
    const { cancelWalletTopUp } = await import('../topup-operations');
    const openOp = makeOperation({
      state: 'open',
      stripe_session_id: 'cs_test_wallet_topup',
      checkout_url: checkoutUrl,
    });
    const checkingOp = { ...openOp, state: 'checking', checkout_url: null };

    mocks.rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => {
      if (name === 'get_wallet_topup_operation') return { data: openOp, error: null };
      if (name === 'update_wallet_topup_provider_state' && args.p_state === 'checking') {
        return { data: checkingOp, error: null };
      }
      throw new Error(`Unexpected RPC: ${name}`);
    });
    mocks.sessionsRetrieve
      .mockResolvedValueOnce(makeStripeSession({ status: 'open' }))
      .mockRejectedValueOnce(new Error('Stripe timeout after expire'));
    mocks.sessionsExpire.mockResolvedValue({ id: 'cs_test_wallet_topup', status: 'expired' });

    const result = await cancelWalletTopUp('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', openOp.id);
    expect(mocks.sessionsExpire).toHaveBeenCalledOnce();
    expect(result?.state).toBe('checking');
  });

  it('recognizes restricted live keys (rk_live_) as live mode for wallet top-ups', async () => {
    const previousKey = process.env.STRIPE_SECRET_KEY;
    process.env.STRIPE_SECRET_KEY = 'rk_live_restricted_key';
    try {
      const liveOp = makeOperation({ is_live: true });
      mocks.rpc.mockImplementation(async (name: string) => {
        if (name === 'prepare_wallet_topup_operation') return { data: liveOp, error: null };
        if (name === 'record_wallet_topup_session') {
          return { data: { ...liveOp, state: 'open', stripe_session_id: 'cs_live_1', checkout_url: checkoutUrl }, error: null };
        }
        throw new Error(`Unexpected RPC: ${name}`);
      });
      mocks.customersCreate.mockResolvedValue({ id: 'cus_live_1' });
      mocks.sessionsCreate.mockResolvedValue({
        id: 'cs_live_1',
        url: checkoutUrl,
        livemode: true,
        expires_at: Math.floor(Date.now() / 1000) + 1800,
      });

      const result = await startOrResumeWalletTopUp({
        ownerUserId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        email: 'customer@example.test',
        fullName: 'Test Customer',
        amountSen: 5000,
        operationId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      });

      expect(mocks.rpc).toHaveBeenCalledWith(
        'prepare_wallet_topup_operation',
        expect.objectContaining({ p_is_live: true }),
      );
      expect(result).toEqual({
        state: 'open',
        operationId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        amountSen: 5000,
        checkoutUrl,
      });
    } finally {
      if (previousKey === undefined) delete process.env.STRIPE_SECRET_KEY;
      else process.env.STRIPE_SECRET_KEY = previousKey;
    }
  });
});
