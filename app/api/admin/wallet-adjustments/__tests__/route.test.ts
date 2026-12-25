import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  rpc: vi.fn(),
  serviceRpc: vi.fn(),
  from: vi.fn(),
  assurance: vi.fn(),
  moderateWalletAction: vi.fn(),
  enqueueUserTransactionEmail: vi.fn(),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({ auth: { getUser: mocks.getUser }, rpc: mocks.rpc, from: mocks.from })),
}));
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: vi.fn(() => ({ rpc: mocks.serviceRpc })),
}));
vi.mock('@/lib/auth/staff-assurance', () => ({ requireStaffAssurance: mocks.assurance }));
vi.mock('@/lib/wallet/moderation-guard', () => ({ moderateWalletAction: mocks.moderateWalletAction }));
vi.mock('@/lib/email/events', () => ({ enqueueUserTransactionEmail: mocks.enqueueUserTransactionEmail }));

import { POST } from '../route';

function query(data: unknown, error: unknown = null) {
  const builder: Record<string, unknown> = {};
  for (const method of ['select', 'eq', 'is', 'in', 'limit']) {
    builder[method] = vi.fn(() => builder);
  }
  builder.maybeSingle = vi.fn(async () => ({ data, error }));
  return builder;
}

function request(body: Record<string, unknown>) {
  return new Request('http://localhost/api/admin/wallet-adjustments', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('POST /api/admin/wallet-adjustments', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getUser.mockResolvedValue({ data: { user: { id: '11111111-1111-4111-8111-111111111111' } }, error: null });
    mocks.assurance.mockResolvedValue(null);
    mocks.from.mockImplementation((table: string) =>
      table === 'users'
        ? query({ id: '11111111-1111-4111-8111-111111111111', status: 'active' })
        : query({ role_id: 'role-super', vendor_id: null, outlet_id: null }),
    );
    mocks.moderateWalletAction.mockResolvedValue({ ok: true, categories: [] });
    mocks.enqueueUserTransactionEmail.mockResolvedValue(undefined);
  });

  it('denies non-super-admin users before moderation or wallet mutation', async () => {
    mocks.from.mockImplementation((table: string) =>
      table === 'users'
        ? query({ id: '11111111-1111-4111-8111-111111111111', status: 'active' })
        : query(null),
    );
    const response = await POST(request({
      userId: '22222222-2222-4222-8222-222222222222',
      bucket: 'topup',
      direction: 'credit',
      amountSen: 5000,
      reason: 'Refunded duplicate wallet top-up.',
    }));

    expect(response.status).toBe(403);
    expect(mocks.moderateWalletAction).not.toHaveBeenCalled();
    expect(mocks.serviceRpc).not.toHaveBeenCalled();
  });

  it('requires requestId before moderation or money mutation', async () => {
    const response = await POST(request({
      userId: '22222222-2222-4222-8222-222222222222',
      bucket: 'topup',
      direction: 'credit',
      amountSen: 5000,
      reason: 'Refunded duplicate wallet top-up.',
    }));

    expect(response.status).toBe(422);
    expect(mocks.moderateWalletAction).not.toHaveBeenCalled();
    expect(mocks.serviceRpc).not.toHaveBeenCalled();
  });

  it('rejects a short reason before moderation or a money mutation', async () => {
    const response = await POST(request({
      userId: '22222222-2222-4222-8222-222222222222',
      bucket: 'topup',
      direction: 'credit',
      amountSen: 5000,
      reason: 'short',
      requestId: '44444444-4444-4444-8444-444444444444',
    }));

    expect(response.status).toBe(422);
    expect(mocks.moderateWalletAction).not.toHaveBeenCalled();
    expect(mocks.serviceRpc).not.toHaveBeenCalled();
  });

  it('blocks flagged text before it calls the adjustment RPC', async () => {
    mocks.moderateWalletAction.mockResolvedValue({ ok: false, code: 'CONTENT_REJECTED', message: 'Reason rejected by Wallet policy: harassment' });

    const response = await POST(request({
      userId: '22222222-2222-4222-8222-222222222222',
      bucket: 'earnings',
      direction: 'debit',
      amountSen: 5000,
      reason: 'This contains abusive wording.',
      requestId: '44444444-4444-4444-8444-444444444444',
    }));

    expect(response.status).toBe(422);
    expect(mocks.serviceRpc).not.toHaveBeenCalled();
  });

  it('passes a clean, validated adjustment with mandatory requestId to the server-side RPC', async () => {
    const requestId = '44444444-4444-4444-8444-444444444444';
    mocks.serviceRpc.mockResolvedValue({ data: { transaction_id: '33333333-3333-4333-8333-333333333333' }, error: null });

    const response = await POST(request({
      userId: '22222222-2222-4222-8222-222222222222',
      bucket: 'topup',
      direction: 'credit',
      amountSen: 5000,
      reason: 'Refunded duplicate wallet top-up.',
      requestId,
    }));

    expect(response.status).toBe(200);
    expect(mocks.serviceRpc).toHaveBeenCalledWith('apply_wallet_adjustment', {
      p_user_id: '22222222-2222-4222-8222-222222222222',
      p_bucket: 'topup',
      p_direction: 'credit',
      p_amount_sen: 5000,
      p_reason: 'Refunded duplicate wallet top-up.',
      p_request_id: requestId,
      p_reason_category: 'other',
      p_actor_id: '11111111-1111-4111-8111-111111111111',
    });
    expect(mocks.enqueueUserTransactionEmail).toHaveBeenCalledTimes(1);
  });

  it('returns 409 IDEMPOTENCY_CONFLICT when reusing requestId with different parameters', async () => {
    mocks.serviceRpc.mockResolvedValueOnce({
      data: null,
      error: { message: 'wallet_adjustment_idempotency_conflict' },
    });

    const response = await POST(request({
      userId: '22222222-2222-4222-8222-222222222222',
      bucket: 'earnings',
      direction: 'credit',
      amountSen: 9900,
      reason: 'Adjusted amount reusing same request ID.',
      requestId: '44444444-4444-4444-8444-444444444444',
    }));

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: 'IDEMPOTENCY_CONFLICT' },
    });
    expect(mocks.enqueueUserTransactionEmail).not.toHaveBeenCalled();
  });

  it('sanitizes unexpected database error messages and skips duplicate emails on replay', async () => {
    mocks.serviceRpc.mockResolvedValueOnce({ data: null, error: { message: 'relation "wallets" violates constraint xyz' } });
    const failed = await POST(request({
      userId: '22222222-2222-4222-8222-222222222222',
      bucket: 'topup',
      direction: 'credit',
      amountSen: 5000,
      reason: 'Refunded duplicate wallet top-up.',
      requestId: '55555555-5555-4555-8555-555555555555',
    }));
    expect(failed.status).toBe(500);
    const failedBody = await failed.json();
    expect(failedBody.error.message).toBe('Unable to apply Wallet adjustment');

    mocks.serviceRpc.mockResolvedValueOnce({ data: { transaction_id: '33333333-3333-4333-8333-333333333333', deduplicated: true }, error: null });
    const replayed = await POST(request({
      userId: '22222222-2222-4222-8222-222222222222',
      bucket: 'topup',
      direction: 'credit',
      amountSen: 5000,
      reason: 'Refunded duplicate wallet top-up.',
      requestId: '44444444-4444-4444-8444-444444444444',
    }));
    expect(replayed.status).toBe(200);
    expect(mocks.enqueueUserTransactionEmail).not.toHaveBeenCalled();
  });

  it('answers 403 SELF_DEALING when the wallet belongs to the actor', async () => {
    mocks.serviceRpc.mockResolvedValueOnce({ data: null, error: { message: 'self_dealing' } });

    const response = await POST(request({
      userId: '11111111-1111-4111-8111-111111111111',
      bucket: 'topup',
      direction: 'credit',
      amountSen: 5000,
      reason: 'Refunded duplicate wallet top-up.',
      requestId: '44444444-4444-4444-8444-444444444444',
    }));

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: 'SELF_DEALING', message: 'You cannot adjust your own wallet. Ask another Super Admin to do it.' },
    });
    expect(mocks.enqueueUserTransactionEmail).not.toHaveBeenCalled();
  });
});
