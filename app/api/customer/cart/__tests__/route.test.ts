import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  from: vi.fn(),
  serviceWrite: vi.fn(),
  rpc: vi.fn(),
  limit: vi.fn(),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: mocks.getUser },
    from: mocks.from,
    rpc: mocks.rpc,
  })),
}));
vi.mock('@/lib/rate-limit/sliding-window', () => ({
  reserveSlidingWindowRateLimit: mocks.limit,
}));
vi.mock('@/backend/supabase', () => ({ supabase: {} }));
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: () => ({ rpc: mocks.rpc, from: mocks.serviceWrite }),
}));

import { DELETE, GET, PATCH, POST } from '../route';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const CART_ID = '22222222-2222-4222-8222-222222222222';
const PRODUCT_ID = '33333333-3333-4333-8333-333333333333';
const VARIANT_ID = '44444444-4444-4444-8444-444444444444';
const OUTLET_ID = '55555555-5555-4555-8555-555555555555';
const OTHER_OUTLET_ID = '66666666-6666-4666-8666-666666666666';
const CART_ITEM_ID = '77777777-7777-4777-8777-777777777777';
const IDEMPOTENCY_KEY = '88888888-8888-4888-8888-888888888888';

function makeReq(method: string, body?: unknown, origin = 'https://mylawatan.example') {
  return new Request('https://mylawatan.example/api/customer/cart', {
    method,
    headers: {
      origin,
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

describe('/api/customer/cart authenticated boundary', () => {
  let cartMutationError: { message: string } | null = null;
  let productOutletId: string | null = OUTLET_ID;
  let productRequiresBooking = false;
  let outletOfferPrice: number | null = null;
  let rowsData: unknown[] = [];
  let writes: Array<{ table: string; op: string; values?: unknown; filters: Record<string, unknown> }> = [];

  beforeEach(() => {
    vi.clearAllMocks();
    cartMutationError = null;
    productOutletId = OUTLET_ID;
    productRequiresBooking = false;
    outletOfferPrice = null;
    rowsData = [{
      id: CART_ITEM_ID,
      variant_id: VARIANT_ID,
      slot_id: null,
      outlet_id: OUTLET_ID,
      quantity: 2,
      nights: 1,
      unit_price: 25,
      stay_details: null,
      product_variants: { product_id: PRODUCT_ID },
      booking_slots: null,
    }];
    mocks.getUser.mockResolvedValue({ data: { user: { id: USER_ID } }, error: null });
    mocks.limit.mockResolvedValue(true);
    mocks.rpc.mockResolvedValue({ data: CART_ITEM_ID, error: null });
    writes = [];
    mocks.serviceWrite.mockImplementation((table: string) => {
      const start = (op: string, values?: unknown) => {
        const write = { table, op, values, filters: {} as Record<string, unknown> };
        writes.push(write);
        const chain: Record<string, unknown> = {
          eq: (column: string, value: unknown) => { write.filters[column] = value; return chain; },
          in: (column: string, value: unknown) => { write.filters[column] = value; return chain; },
          then: (resolve: (value: unknown) => unknown) => resolve({ error: cartMutationError }),
        };
        return chain;
      };
      return { update: (values: unknown) => start('update', values), delete: () => start('delete') };
    });
    mocks.from.mockImplementation((table: string) => {
      const builder: Record<string, unknown> = {};
      for (const method of ['select', 'eq', 'in', 'or', 'order']) {
        builder[method] = vi.fn(() => builder);
      }
      builder.limit = vi.fn(async () => ({ data: rowsData, error: null }));
      // Signed-in customers hold SELECT only on cart_items; a write with their client is refused.
      const refused = { error: { message: 'permission denied for table cart_items' } };
      builder.update = vi.fn(() => ({ eq: () => ({ eq: async () => refused }) }));
      builder.delete = vi.fn(() => ({
        eq: () => Object.assign(Promise.resolve(refused), { eq: async () => refused }),
        in: () => ({ eq: async () => refused }),
      }));
      builder.maybeSingle = vi.fn(async () => {
        if (table === 'carts') return { data: { id: CART_ID }, error: null };
        if (table === 'products') {
          return {
            data: {
              id: PRODUCT_ID,
              outlet_id: productOutletId,
              requires_booking: productRequiresBooking,
              base_price: 20,
              categories: { slug: 'retail' },
            },
            error: null,
          };
        }
        if (table === 'product_variants') return { data: { id: VARIANT_ID, price_offset: 5 }, error: null };
        if (table === 'outlet_offers') {
          return {
            data: outletOfferPrice === null ? null : { id: 'offer-1', price: outletOfferPrice },
            error: null,
          };
        }
        return { data: null, error: null };
      });
      return builder;
    });
  });

  it('401s anonymous GET and 403s cross-origin mutations', async () => {
    mocks.getUser.mockResolvedValueOnce({ data: { user: null }, error: null });
    expect((await GET()).status).toBe(401);
    expect((await POST(makeReq('POST', {}, 'https://attacker.example'))).status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('ignores client priceOverride and quotes cross-outlet offers authoritatively via atomic RPC', async () => {
    productOutletId = OTHER_OUTLET_ID;
    outletOfferPrice = 30;

    const res = await POST(makeReq('POST', {
      item: {
        activityId: PRODUCT_ID,
        variantId: VARIANT_ID,
        outletId: OUTLET_ID,
        qty: 2,
        priceOverride: 0.01,
      },
    }));

    expect(res.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith('add_trip_checkout_cart_item', {
      p_user_id: USER_ID,
      p_request_id: null,
      p_variant_id: VARIANT_ID,
      p_slot_id: null,
      p_outlet_id: OUTLET_ID,
      p_qty: 2,
      p_nights: 1,
      p_unit_price: 35,
      p_stay_details: null,
    });
  });

  it('uses a stable request key and database-bound payload for identical trip checkout retries', async () => {
    const body = {
      idempotencyKey: IDEMPOTENCY_KEY,
      item: { activityId: PRODUCT_ID, variantId: VARIANT_ID, outletId: OUTLET_ID, qty: 2 },
    };

    const first = await POST(makeReq('POST', body));
    const replay = await POST(makeReq('POST', body));

    expect(first.status).toBe(200);
    expect(replay.status).toBe(200);
    const calls = mocks.rpc.mock.calls.filter(([name]) => name === 'add_trip_checkout_cart_item');
    expect(calls).toHaveLength(2);
    expect(calls[0][1]).toMatchObject({
      p_user_id: USER_ID,
      p_request_id: IDEMPOTENCY_KEY,
      p_variant_id: VARIANT_ID,
      p_slot_id: null,
      p_outlet_id: OUTLET_ID,
      p_qty: 2,
      p_nights: 1,
      p_unit_price: 25,
      p_stay_details: null,
    });
    expect(calls[1][1]).toEqual(calls[0][1]);
  });

  it('returns a conflict when a request key is reused for a different server-normalized line', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: 'idempotency_key_reused' } });

    const response = await POST(makeReq('POST', {
      idempotencyKey: IDEMPOTENCY_KEY,
      item: { activityId: PRODUCT_ID, variantId: VARIANT_ID, outletId: OUTLET_ID, qty: 2 },
    }));

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({ error: { code: 'IDEMPOTENCY_KEY_REUSED' } });
    expect(mocks.rpc).toHaveBeenCalledWith('add_trip_checkout_cart_item', expect.objectContaining({
      p_user_id: USER_ID,
      p_request_id: IDEMPOTENCY_KEY,
    }));
  });

  it('returns 409 CHECKOUT_HOLD_ACTIVE when modifying or deleting a line held by active checkout', async () => {
    cartMutationError = { message: 'cart_item_locked_by_active_checkout' };

    const patchRes = await PATCH(makeReq('PATCH', { cartItemId: CART_ITEM_ID, quantity: 3 }));
    expect(patchRes.status).toBe(409);
    await expect(patchRes.json()).resolves.toMatchObject({ error: { code: 'CHECKOUT_HOLD_ACTIVE' } });

    const delRes = await DELETE(makeReq('DELETE', { keys: [`cart-item:${CART_ITEM_ID}`] }));
    expect(delRes.status).toBe(409);
    await expect(delRes.json()).resolves.toMatchObject({ error: { code: 'CHECKOUT_HOLD_ACTIVE' } });
  });

  it.each([
    ['changes a quantity', () => PATCH(makeReq('PATCH', { cartItemId: CART_ITEM_ID, quantity: 3 })), 'update', { id: CART_ITEM_ID, cart_id: CART_ID }],
    ['removes a line at quantity zero', () => PATCH(makeReq('PATCH', { cartItemId: CART_ITEM_ID, quantity: 0 })), 'delete', { id: CART_ITEM_ID, cart_id: CART_ID }],
    ['removes selected lines', () => DELETE(makeReq('DELETE', { keys: [`cart-item:${CART_ITEM_ID}`] })), 'delete', { id: [CART_ITEM_ID], cart_id: CART_ID }],
    ['clears the cart', () => DELETE(makeReq('DELETE')), 'delete', { cart_id: CART_ID }],
  ])('%s without needing customer write access, only in the own cart', async (_name, send, op, filters) => {
    const res = await send();
    expect(res.status).toBe(200);
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ table: 'cart_items', op, filters });
  });

  it('refuses a line that is not in the own cart without writing', async () => {
    const res = await PATCH(makeReq('PATCH', { cartItemId: '99999999-9999-4999-8999-999999999999', quantity: 3 }));
    expect(res.status).toBe(404);
    expect(writes).toHaveLength(0);
  });
});
