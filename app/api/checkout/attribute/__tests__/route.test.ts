import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(), userFrom: vi.fn(), service: { from: vi.fn() }, stamp: vi.fn(), settle: vi.fn(), effects: vi.fn(),
}));

vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getUser: mocks.getUser }, from: mocks.userFrom }) }));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: () => mocks.service }));
vi.mock('@/lib/affiliate/referral-cookie', () => ({ stampReferral: mocks.stamp }));
vi.mock('@/lib/vendor/settlement', () => ({ settleOrderVendorEarnings: mocks.settle }));
vi.mock('@/lib/orders/paid-order-effects', () => ({ runPaidOrderEffects: mocks.effects }));

import { POST } from '../route';

const ORDER_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '22222222-2222-4222-8222-222222222222';

function order(data: unknown, error: unknown = null) {
  const builder: Record<string, ReturnType<typeof vi.fn>> = {};
  for (const method of ['select', 'eq']) builder[method] = vi.fn(() => builder);
  builder.maybeSingle = vi.fn(async () => ({ data, error }));
  mocks.userFrom.mockReturnValue(builder);
  return builder;
}

const post = () => POST(new Request('http://localhost/api/checkout/attribute', {
  method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost' }, body: JSON.stringify({ orderId: ORDER_ID }),
}));

describe('POST /api/checkout/attribute', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getUser.mockResolvedValue({ data: { user: { id: USER_ID } } });
  });

  it('checks ownership with the user client and runs the effects with the service client', async () => {
    const read = order({ id: ORDER_ID, user_id: USER_ID });

    expect((await post()).status).toBe(200);

    expect(mocks.userFrom).toHaveBeenCalledWith('orders');
    expect(read.eq).toHaveBeenCalledWith('id', ORDER_ID);
    expect(mocks.service.from).not.toHaveBeenCalled();
    expect(mocks.settle).toHaveBeenCalledWith(mocks.service, ORDER_ID);
    expect(mocks.effects).toHaveBeenCalledWith(mocks.service, ORDER_ID);
  });

  it.each([
    ['is not visible', null, null],
    ['is readable but belongs to someone else', { id: ORDER_ID, user_id: 'another-user' }, null],
  ])('answers 404 and runs no effect when the order %s', async (_label, data, error) => {
    order(data, error);

    expect((await post()).status).toBe(404);
    expect(mocks.stamp).not.toHaveBeenCalled();
    expect(mocks.settle).not.toHaveBeenCalled();
    expect(mocks.effects).not.toHaveBeenCalled();
  });

  it('answers 503 and runs no effect when the order lookup fails', async () => {
    order(null, { message: 'read failed' });

    expect((await post()).status).toBe(503);
    expect(mocks.stamp).not.toHaveBeenCalled();
    expect(mocks.settle).not.toHaveBeenCalled();
    expect(mocks.effects).not.toHaveBeenCalled();
  });
});
