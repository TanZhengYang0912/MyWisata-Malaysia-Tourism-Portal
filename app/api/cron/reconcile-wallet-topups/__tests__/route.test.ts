import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  retrieve: vi.fn(),
}));

vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: vi.fn(() => ({ rpc: mocks.rpc })),
}));

vi.mock('@/lib/stripe', () => ({
  stripe: { checkout: { sessions: { retrieve: mocks.retrieve } } },
}));

vi.mock('@/lib/email/events', () => ({
  enqueueUserTransactionEmail: vi.fn(),
}));

import * as topupCron from '../route';
import * as clearEarningsCron from '@/app/api/cron/clear-earnings/route';

const ORIGINAL_SECRET = process.env.CRON_SECRET;

describe('wallet top-up and earnings cron scheduling', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.CRON_SECRET = 'cron-secret-test';
  });

  afterEach(() => {
    if (ORIGINAL_SECRET === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = ORIGINAL_SECRET;
  });

  it('supports GET cron triggers with bearer auth on reconcile-wallet-topups and clear-earnings', async () => {
    const getTopup = (topupCron as { GET?: (req: Request) => Promise<Response> }).GET;
    const getEarnings = (clearEarningsCron as { GET?: (req: Request) => Promise<Response> }).GET;
    expect(typeof getTopup).toBe('function');
    expect(typeof getEarnings).toBe('function');

    mocks.rpc.mockImplementation(async (name: string) => {
      if (name === 'claim_wallet_topup_reconciliation') return { data: [], error: null };
      if (name === 'confirm_pending_earnings') return { data: 2, error: null };
      return { data: null, error: null };
    });

    const unauthTopup = await getTopup!(new Request('http://localhost/api/cron/reconcile-wallet-topups'));
    expect(unauthTopup.status).toBe(401);

    const okTopup = await getTopup!(new Request('http://localhost/api/cron/reconcile-wallet-topups', {
      headers: { authorization: 'Bearer cron-secret-test' },
    }));
    expect(okTopup.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith('claim_wallet_topup_reconciliation', expect.any(Object));

    const okEarnings = await getEarnings!(new Request('http://localhost/api/cron/clear-earnings', {
      headers: { authorization: 'Bearer cron-secret-test' },
    }));
    expect(okEarnings.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith('confirm_pending_earnings');
  });

  it('registers reconcile-wallet-topups and clear-earnings in vercel.json', () => {
    const config = JSON.parse(readFileSync(resolve(process.cwd(), 'vercel.json'), 'utf8')) as {
      crons: Array<{ path: string; schedule: string }>;
    };
    const paths = config.crons.map((entry) => entry.path);
    expect(paths).toContain('/api/cron/reconcile-wallet-topups');
    expect(paths).toContain('/api/cron/clear-earnings');
  });

  it('preserves open state, passes credited to finish RPC, and expires stale null-session rows', async () => {
    const openOp = {
      id: 'op-open',
      owner_user_id: 'user-1',
      amount_sen: 5000,
      is_live: false,
      stripe_session_id: 'cs_open',
      reconcile_lease_token: 'lease-open',
      created_at: new Date().toISOString(),
    };
    const paidOp = {
      id: 'op-paid',
      owner_user_id: 'user-2',
      amount_sen: 5000,
      is_live: false,
      stripe_session_id: 'cs_paid',
      reconcile_lease_token: 'lease-paid',
      created_at: new Date().toISOString(),
    };
    const staleNullOp = {
      id: 'op-stale',
      owner_user_id: 'user-3',
      amount_sen: 5000,
      is_live: false,
      stripe_session_id: null,
      reconcile_lease_token: 'lease-stale',
      created_at: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
    };

    mocks.rpc.mockImplementation(async (name: string) => {
      if (name === 'claim_wallet_topup_reconciliation') {
        return { data: [openOp, paidOp, staleNullOp], error: null };
      }
      if (name === 'apply_wallet_topup_payment') {
        return { data: { credited: true, state: 'credited', amount_sen: 5000, receipt_email: 'u@test.my' }, error: null };
      }
      return { data: true, error: null };
    });

    mocks.retrieve.mockImplementation(async (sessionId: string) => {
      if (sessionId === 'cs_open') {
        return {
          id: 'cs_open',
          status: 'open',
          payment_status: 'unpaid',
          amount_total: 5000,
          currency: 'myr',
          livemode: false,
          metadata: { payment_kind: 'topup', user_id: 'user-1', topup_operation_id: 'op-open' },
        };
      }
      return {
        id: 'cs_paid',
        status: 'complete',
        payment_status: 'paid',
        payment_intent: 'pi_1',
        amount_total: 5000,
        currency: 'myr',
        livemode: false,
        metadata: { payment_kind: 'topup', user_id: 'user-2', topup_operation_id: 'op-paid' },
      };
    });

    const getTopup = (topupCron as { GET: (req: Request) => Promise<Response> }).GET;
    const response = await getTopup(new Request('http://localhost/api/cron/reconcile-wallet-topups', {
      headers: { authorization: 'Bearer cron-secret-test' },
    }));
    expect(response.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith('finish_wallet_topup_reconciliation', expect.objectContaining({
      p_operation_id: 'op-open',
      p_state: 'open',
    }));
    expect(mocks.rpc).toHaveBeenCalledWith('finish_wallet_topup_reconciliation', expect.objectContaining({
      p_operation_id: 'op-paid',
      p_state: 'credited',
    }));
    expect(mocks.rpc).toHaveBeenCalledWith('finish_wallet_topup_reconciliation', expect.objectContaining({
      p_operation_id: 'op-stale',
      p_state: 'expired',
    }));
  });
});
