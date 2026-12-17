import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  from: vi.fn(),
  toyyibpayConfigured: vi.fn(() => false),
  toyyibpayEvidence: vi.fn(),
  toyyibpayDeactivate: vi.fn(),
  isToyyibPayProd: vi.fn(() => false),
}));
const rpc = mocks.rpc;
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: () => ({ rpc: mocks.rpc, from: mocks.from }) }));
vi.mock('@/lib/payments/toyyibpay', () => ({
  ToyyibPayProvider: class {
    isConfigured() {
      return mocks.toyyibpayConfigured();
    }
    getPaymentEvidence(billCode: string) {
      return mocks.toyyibpayEvidence(billCode);
    }
    deactivateBill(billCode: string) {
      return mocks.toyyibpayDeactivate(billCode);
    }
  },
  isToyyibPayProduction: () => mocks.isToyyibPayProd(),
}));

vi.mock('@/lib/events/operational-job', () => ({ runEventOperationalJob: async (_service: unknown, _job: unknown, execute: () => Promise<unknown>) => execute() }));

import { GET } from '../route';

describe('GET /api/cron/expire-checkout-sessions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('CRON_SECRET', 'cron-test-secret');
    vi.stubEnv('STRIPE_SECRET_KEY', '');
    mocks.toyyibpayConfigured.mockReturnValue(false);
    rpc.mockImplementation(async (name: string) => ({ data: name === 'expire_checkout_sessions' ? 3 : { opened: 2, closed: 1 }, error: null }));
  });

  it('fails closed when the cron secret is missing or invalid', async () => {
    vi.stubEnv('CRON_SECRET', '');
    expect((await GET(new Request('http://localhost/api/cron/expire-checkout-sessions'))).status).toBe(503);
    vi.stubEnv('CRON_SECRET', 'cron-test-secret');
    expect((await GET(new Request('http://localhost/api/cron/expire-checkout-sessions', {
      headers: { authorization: 'Bearer wrong' },
    }))).status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('expires abandoned checkout sessions only after cron authorization', async () => {
    const response = await GET(new Request('http://localhost/api/cron/expire-checkout-sessions', {
      headers: { authorization: 'Bearer cron-test-secret' },
    }));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ expired: 3, pickupsOpened: 2, pickupsClosed: 1 });
    expect(rpc).toHaveBeenNthCalledWith(1, 'expire_checkout_sessions');
    expect(rpc).toHaveBeenNthCalledWith(2, 'refresh_overdue_event_pickups');
  });

  it('does not report success when expiration fails', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'database unavailable' } });
    const response = await GET(new Request('http://localhost/api/cron/expire-checkout-sessions', {
      headers: { authorization: 'Bearer cron-test-secret' },
    }));

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({ error: 'checkout_expiration_failed' });
  });
  it('reports pickup discovery failure without claiming success or exposing database details', async () => {
    rpc.mockResolvedValueOnce({ data: 3, error: null }).mockResolvedValueOnce({ data: null, error: { message: 'private database details' } });
    const response = await GET(new Request('http://localhost/api/cron/expire-checkout-sessions', {
      headers: { authorization: 'Bearer cron-test-secret' },
    }));
    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({ error: 'pickup_discovery_failed' });
  });

});

it('does not report a healthy sweep when overdue discovery fails', async () => {
 rpc.mockResolvedValueOnce({data:3,error:null}).mockResolvedValueOnce({data:null,error:{message:'unavailable'}});
 expect((await GET(new Request('http://localhost',{headers:{authorization:'Bearer cron-test-secret'}}))).status).toBe(500);
});

it('deactivates dangling unpaid ToyyibPay bills for cancelled/failed orders', async () => {
  function queryBuilder(result: unknown) {
    const terminal = Promise.resolve({ data: result, error: null });
    const b: Record<string, ReturnType<typeof vi.fn>> = {};
    for (const m of ['select', 'eq', 'in', 'not', 'is', 'order', 'limit', 'update']) {
      b[m] = vi.fn(() => b);
    }
    b.then = terminal.then.bind(terminal) as ReturnType<typeof vi.fn>;
    return b;
  }

  mocks.toyyibpayConfigured.mockReturnValue(true);
  mocks.toyyibpayEvidence.mockResolvedValueOnce(null);
  mocks.toyyibpayDeactivate.mockResolvedValueOnce('deactivated');

  const toyyibSelect = queryBuilder([{ id: 'pay-tp-1', order_id: 'ord-tp-1', provider_payment_id: 'A1b2C3d4', amount: 50 }]);
  const checkoutSelect = queryBuilder([{ id: '11111111-1111-4111-8111-111111111111', order_id: 'ord-tp-1', currency: 'MYR', total_amount: 50 }]);
  const stampUpdate = queryBuilder(null);

  let paymentCalls = 0;
  mocks.from.mockImplementation((table: string) => {
    if (table === 'checkout_sessions') return checkoutSelect;
    if (table === 'payments') {
      paymentCalls += 1;
      return paymentCalls === 1 ? toyyibSelect : stampUpdate;
    }
    throw new Error(`unexpected table ${table}`);
  });

  const response = await GET(new Request('http://localhost/api/cron/expire-checkout-sessions', {
    headers: { authorization: 'Bearer cron-test-secret' },
  }));

  expect(response.status).toBe(200);
  await expect(response.json()).resolves.toEqual({ expired: 3, pickupsOpened: 2, pickupsClosed: 1, toyyibpayExpired: 1 });
  expect(mocks.toyyibpayDeactivate).toHaveBeenCalledWith('A1b2C3d4');
  expect(stampUpdate.update).toHaveBeenCalled();
});

it('rotates unavailable ToyyibPay bills within 24h without starving queue and retires >24h expired bills', async () => {
  function queryBuilder(result: unknown) {
    const terminal = Promise.resolve({ data: result, error: null });
    const b: Record<string, ReturnType<typeof vi.fn>> = {};
    for (const m of ['select', 'eq', 'in', 'not', 'is', 'order', 'limit', 'update']) {
      b[m] = vi.fn(() => b);
    }
    b.then = terminal.then.bind(terminal) as ReturnType<typeof vi.fn>;
    return b;
  }

  mocks.toyyibpayConfigured.mockReturnValue(true);
  mocks.toyyibpayEvidence.mockResolvedValue(null);
  mocks.toyyibpayDeactivate.mockResolvedValue('unavailable');

  const toyyibSelect = queryBuilder([
    { id: 'pay-recent', order_id: 'ord-recent', provider_payment_id: 'A1b2C3d4', amount: 50 },
    { id: 'pay-old', order_id: 'ord-old', provider_payment_id: 'E5f6G7h8', amount: 50 },
  ]);
  const checkoutSelect = queryBuilder([
    { id: '11111111-1111-4111-8111-111111111111', order_id: 'ord-recent', currency: 'MYR', total_amount: 50, expires_at: new Date(Date.now() - 60 * 60_000).toISOString() },
    { id: '22222222-2222-4222-8222-222222222222', order_id: 'ord-old', currency: 'MYR', total_amount: 50, expires_at: new Date(Date.now() - 30 * 60 * 60_000).toISOString() },
  ]);
  const rotateUpdate = queryBuilder(null);
  const retireUpdate = queryBuilder(null);

  let paymentCalls = 0;
  mocks.from.mockImplementation((table: string) => {
    if (table === 'checkout_sessions') return checkoutSelect;
    if (table === 'payments') {
      paymentCalls += 1;
      if (paymentCalls === 1) return toyyibSelect;
      if (paymentCalls === 2) return rotateUpdate;
      return retireUpdate;
    }
    throw new Error(`unexpected table ${table}`);
  });

  const response = await GET(new Request('http://localhost/api/cron/expire-checkout-sessions', {
    headers: { authorization: 'Bearer cron-test-secret' },
  }));

  expect(response.status).toBe(200);
  await expect(response.json()).resolves.toEqual({ expired: 3, pickupsOpened: 2, pickupsClosed: 1 });
  expect(rotateUpdate.update).toHaveBeenCalledWith({ updated_at: expect.any(String) });
  expect(retireUpdate.update).toHaveBeenCalledWith({
    provider_session_expired_at: expect.any(String),
    updated_at: expect.any(String),
  });
});
