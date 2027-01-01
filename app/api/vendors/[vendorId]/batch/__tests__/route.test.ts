import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ authorizeVendor: vi.fn(), admit: vi.fn(), getOutletProductIds: vi.fn(), rows: {} as Record<string, Record<string, unknown>[]>, mutations: [] as string[] }));
const shared = vi.hoisted(() => ({ soldElsewhere: vi.fn() }));
vi.mock('@/lib/vendor/product-scope', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/vendor/product-scope')>()), findListingsSoldElsewhere: shared.soldElsewhere,
}));
vi.mock('@/lib/vendor-authorization', () => ({ authorizeVendor: mocks.authorizeVendor }));
vi.mock('@/lib/vendor/booking-checkin', () => ({ checkInBooking: mocks.admit }));
vi.mock('@/backend/domains/catalogue', () => ({ getOutletProductIds: mocks.getOutletProductIds }));
vi.mock('@/lib/vendor-notifications/emit', () => ({ emitVendorNotification: vi.fn().mockResolvedValue(null) }));
import { POST } from '../route';
const assigned = '00000000-0000-4000-8000-000000000001';
const foreign = '00000000-0000-4000-8000-000000000002';
const booking = '00000000-0000-4000-8000-000000000003';
function db() {
  return { from(table: string) {
    const filters: ((row: Record<string, unknown>) => boolean)[] = [];
    let mutation = false;
    const query = {
      select: vi.fn().mockReturnThis(),
      eq(key: string, value: unknown) { filters.push(row => key.includes('.') ? (row[key.split('.')[0]] as Record<string, unknown>)?.[key.split('.')[1]] === value : row[key] === value); return query; },
      neq(key: string, value: unknown) { filters.push(row => row[key] !== value); return query; },
      in(key: string, values: unknown[]) { filters.push(row => key.includes('.') ? values.includes((row[key.split('.')[0]] as Record<string, unknown>)?.[key.split('.')[1]]) : values.includes(row[key])); return query; },
      order: vi.fn().mockReturnThis(),
      range(from: number, to: number) {
        const rows = (mocks.rows[table] || []).filter(row => filters.every(filter => filter(row)));
        return Promise.resolve({ data: rows.slice(from, Math.min(to + 1, from + 1000)), error: null });
      },
      update: vi.fn(() => { mutation = true; return query; }),
      then(resolve: (value: unknown) => unknown) {
        const rows = (mocks.rows[table] || []).filter(row => filters.every(filter => filter(row)));
        if (mutation) mocks.mutations.push(...rows.map(row => String(row.id)));
        return Promise.resolve({ data: rows, error: null }).then(resolve);
      },
    };
    return query;
  }};
}
beforeEach(() => {
  vi.clearAllMocks(); mocks.rows = {}; mocks.mutations = [];
  mocks.getOutletProductIds.mockResolvedValue(new Set());
  mocks.authorizeVendor.mockResolvedValue({ ok: true, access: { userId: 'owner', isOwner: true, isOutletManager: false, outletIds: [assigned], serviceDb: db() } });
  mocks.admit.mockResolvedValue(new Response(JSON.stringify({ data: { status: 'checked_in' } }), { status: 200 }));
});
async function request(entity: string, action: string, ids: string[]) {
  return POST(new Request('http://localhost/batch', { method: 'POST', body: JSON.stringify({ entity, action, ids }) }), { params: Promise.resolve({ vendorId: 'vendor' }) });
}
it('rejects approved owner product mutations before service writes', async () => {
  expect((await request('products', 'archive', [booking])).status).toBe(403);
  expect(mocks.mutations).toEqual([]);
});
it('rejects foreign explicit slots and slots with existing bookings for owners', async () => {
  mocks.rows.booking_slots = [{ id: foreign, outlet_id: foreign, status: 'available', booked: 0 }, { id: booking, outlet_id: assigned, status: 'available', booked: 1 }];
  const response = await request('slots', 'cancel', [foreign, booking]);
  expect(response.status).toBe(200);
  expect(mocks.mutations).toEqual([]);
  expect((await response.json()).data.updated).toBe(0);
});
it('uses paid ticket admission for scoped bookings, including slotless tickets', async () => {
  mocks.rows.bookings = [{ id: booking, status: 'confirmed', slot_id: null, order_items: { vendor_id: 'vendor', outlet_id: assigned } }, { id: foreign, status: 'confirmed', order_items: { vendor_id: 'other', outlet_id: foreign } }];
  const response = await request('bookings', 'check_in', [booking, foreign]);
  expect(response.status).toBe(200);
  expect(mocks.admit).toHaveBeenCalledTimes(1);
  expect(mocks.admit.mock.calls[0][2]).toBe(booking);
  expect(mocks.mutations).toEqual([]);
  expect((await response.json()).data.updated).toBe(1);
});
it('cannot bypass the refund lifecycle with direct booking cancellation', async () => {
  expect((await request('bookings', 'cancel', [booking])).status).toBe(409);
  expect(mocks.mutations).toEqual([]);
});
it('batch updates a shared product offered by the assigned outlet', async () => {
  const sharedProduct = '00000000-0000-4000-8000-000000000004';
  mocks.authorizeVendor.mockResolvedValue({ ok: true, access: {
    userId: 'manager', isOwner: false, isOutletManager: true, outletIds: [assigned], serviceDb: db(),
  } });
  mocks.rows.products = [{ id: sharedProduct, vendor_id: 'vendor', outlet_id: null }];
  mocks.rows.outlet_offers = [{ product_id: sharedProduct, outlet_id: assigned, status: 'active' }];
  mocks.getOutletProductIds.mockResolvedValue(new Set([sharedProduct]));
  shared.soldElsewhere.mockResolvedValue(new Set());

  const response = await request('products', 'archive', [sharedProduct]);

  expect(response.status).toBe(200);
  expect(mocks.mutations).toEqual([sharedProduct]);
  expect((await response.json()).data.updated).toBe(1);

  // Another branch still sells it, so this manager cannot take it off sale for both.
  mocks.mutations.length = 0;
  shared.soldElsewhere.mockResolvedValue(new Set([sharedProduct]));
  expect((await (await request('products', 'archive', [sharedProduct])).json()).data).toMatchObject({ updated: 0, skipped: 1 });
  expect(mocks.mutations).toEqual([]);
});

it.each([
  { entity: 'outlets', action: 'activate' },
  { entity: 'products', action: 'restore' },
  { entity: 'vouchers', action: 'activate' },
])('updates only approved $entity on $action', async ({ entity, action }) => {
  if (entity === 'products') {
    mocks.authorizeVendor.mockResolvedValue({ ok: true, access: {
      userId: 'manager', isOwner: false, isOutletManager: true, outletIds: [assigned], serviceDb: db(),
    } });
    mocks.getOutletProductIds.mockResolvedValue(new Set([assigned, foreign]));
  }
  mocks.rows[entity] = [
    { id: assigned, vendor_id: 'vendor', review_status: 'approved', vendor_review_status: 'approved' },
    { id: foreign, vendor_id: 'vendor', review_status: 'pending_review', vendor_review_status: 'approved' },
  ];

  const response = await request(entity, action, [assigned, foreign]);

  expect(response.status).toBe(200);
  expect(mocks.mutations).toEqual([assigned]);
  expect((await response.json()).data).toMatchObject({
    requested: 2, updated: 1, skipped: 1, skippedIds: [foreign],
  });
});

it('brings an archived listing that was never approved back off sale', async () => {
  mocks.authorizeVendor.mockResolvedValue({ ok: true, access: {
    userId: 'manager', isOwner: false, isOutletManager: true, outletIds: [assigned], serviceDb: db(),
  } });
  mocks.getOutletProductIds.mockResolvedValue(new Set([assigned]));
  mocks.rows.products = [{ id: assigned, vendor_id: 'vendor', status: 'archived', review_status: 'draft' }];

  const response = await request('products', 'restore', [assigned]);

  expect((await response.json()).data).toMatchObject({ requested: 1, updated: 1, skipped: 0 });
});

it('skips voucher activation without owner approval even if Admin approved it', async () => {
  mocks.rows.vouchers = [
    { id: assigned, vendor_id: 'vendor', review_status: 'approved', vendor_review_status: 'pending' },
  ];

  const response = await request('vouchers', 'activate', [assigned]);

  expect(response.status).toBe(200);
  expect(mocks.mutations).toEqual([]);
  expect((await response.json()).data).toMatchObject({
    requested: 1, updated: 0, skipped: 1, skippedIds: [assigned],
  });
});

it('allows closing a pending outlet while preserving vendor scope', async () => {
  mocks.rows.outlets = [
    { id: assigned, vendor_id: 'vendor', review_status: 'pending_review' },
    { id: foreign, vendor_id: 'other', review_status: 'approved' },
  ];

  const response = await request('outlets', 'close', [assigned, foreign]);

  expect(response.status).toBe(200);
  expect(mocks.mutations).toEqual([assigned]);
  expect((await response.json()).data).toMatchObject({
    requested: 2, updated: 1, skipped: 1, skippedIds: [foreign],
  });
});

describe('order batch fulfilment', () => {
  const item = (id: string, overrides: Record<string, unknown> = {}) => ({
    id, order_id: `order-${id}`, vendor_id: 'vendor', outlet_id: assigned, fulfil_status: 'pending',
    retail_qr_scanned_at: '2026-12-20T01:00:00Z', food_qr_scanned_at: null, food_fulfilment_mode: null,
    created_at: '2026-12-20T00:00:00Z', products: { requires_booking: false, product_type: 'product', categories: { slug: 'retail' } },
    orders: { status: 'paid' }, ...overrides,
  });
  const selectAll = () => POST(new Request('http://localhost/batch', { method: 'POST', body: JSON.stringify({
    entity: 'orders', action: 'fulfilled', ids: [], selectAllFiltered: true, filters: { fulfilStatus: 'attention' },
  }) }), { params: Promise.resolve({ vendorId: 'vendor' }) });

  it('fulfils pending and ready items when everything needing attention is selected', async () => {
    mocks.rows.order_items = [item('a'), item('b', { fulfil_status: 'ready' }), item('c', { fulfil_status: 'fulfilled' }), item('d', { orders: { status: 'cancelled' } })];
    const response = await selectAll();
    expect(response.status).toBe(200);
    expect(mocks.mutations).toEqual(['a', 'b']);
  });

  it('leaves out orders with an open refund request', async () => {
    mocks.rows.order_items = [item('a'), item('b')];
    mocks.rows.refunds = [{ order_id: 'order-a', status: 'pending' }, { order_id: 'order-b', status: 'rejected' }];
    const response = await selectAll();
    expect(mocks.mutations).toEqual(['b']);
    expect((await response.json()).data).toMatchObject({ updated: 1, skipped: 1, skippedIds: ['a'] });
  });

  it('reaches items past the 1000-row response limit', async () => {
    mocks.rows.order_items = Array.from({ length: 1205 }, (_, index) => item(`i${index}`));
    expect((await (await selectAll()).json()).data).toMatchObject({ requested: 1205, updated: 1205 });
  });
});

describe('a suspended vendor owner', () => {
  beforeEach(() => {
    const access = { userId: 'owner', isOwner: true, isOutletManager: false, outletIds: [assigned], serviceDb: db() };
    mocks.authorizeVendor.mockImplementation(async (_vendorId: string, _roles: unknown, options: { allowSuspended?: boolean }) => options.allowSuspended
      ? { ok: true, access }
      : { ok: false, response: new Response(null, { status: 403 }) });
  });

  it('completes paid orders in bulk', async () => {
    mocks.rows.order_items = [{ id: booking, order_id: 'order', vendor_id: 'vendor', outlet_id: assigned, fulfil_status: 'pending', food_fulfilment_mode: null, products: { requires_booking: false, product_type: 'service', categories: { slug: 'experience' } }, orders: { status: 'paid' } }];
    const response = await request('orders', 'fulfilled', [booking]);
    expect(response.status).toBe(200);
    expect((await response.json()).data.updated).toBe(1);
  });

  it('checks in paid bookings in bulk', async () => {
    mocks.rows.bookings = [{ id: booking, status: 'confirmed', order_items: { vendor_id: 'vendor', outlet_id: assigned } }];
    const response = await request('bookings', 'check_in', [booking]);
    expect(response.status).toBe(200);
    expect(mocks.admit).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['products', 'archive'], ['products', 'restore'], ['outlets', 'close'], ['outlets', 'activate'],
    ['vouchers', 'activate'], ['vouchers', 'deactivate'], ['slots', 'cancel'], ['slots', 'restore'],
    ['bookings', 'cancel'], ['orders', 'cancel'],
  ])('cannot run %s %s', async (entity, action) => {
    expect((await request(entity, action, [booking])).status).toBe(403);
    expect(mocks.mutations).toEqual([]);
  });
});

describe('select all filtered matches the list on screen', () => {
  const selectAll = (entity: string, action: string, filters: Record<string, string>) => POST(new Request('http://localhost/batch', { method: 'POST', body: JSON.stringify({
    entity, action, ids: [], selectAllFiltered: true, filters,
  }) }), { params: Promise.resolve({ vendorId: 'vendor' }) });
  const rpc = vi.fn();
  beforeEach(() => {
    rpc.mockReset();
    mocks.authorizeVendor.mockResolvedValue({ ok: true, access: { userId: 'owner', isOwner: true, isOutletManager: false, outletIds: [assigned, foreign], serviceDb: { ...db(), rpc } } });
  });

  it('checks in only the bookings of the filtered outlet and experience, across pages', async () => {
    const ids = Array.from({ length: 51 }, (_, index) => `00000000-0000-4000-8000-${String(index + 100).padStart(12, '0')}`);
    rpc.mockImplementation(async (_name: string, args: { p_page: number }) => ({ data: { total: 51, ids: args.p_page === 1 ? ids.slice(0, 50) : ids.slice(50) }, error: null }));
    mocks.rows.bookings = ids.map((id) => ({ id, status: 'confirmed', order_items: { vendor_id: 'vendor', outlet_id: assigned } }));

    const response = await selectAll('bookings', 'check_in', { outletId: assigned, productId: booking, q: '#BK-1', status: 'confirmed', from: '2026-12-26', to: '2026-12-26' });

    expect((await response.json()).data.updated).toBe(51);
    expect(rpc).toHaveBeenCalledWith('vendor_booking_page', expect.objectContaining({
      p_outlets: [assigned], p_product: booking, p_query: 'BK-1', p_status: 'confirmed',
      p_from: '2026-12-25T16:00:00.000Z', p_to: '2026-12-26T15:59:59.999Z',
    }));
  });

  it('selects everything of the one outlet a manager works in, and nothing of their other outlet', async () => {
    mocks.authorizeVendor.mockResolvedValue({ ok: true, access: { userId: 'manager', isOwner: false, isOutletManager: true, outletIds: [assigned], serviceDb: { ...db(), rpc } } });
    rpc.mockResolvedValue({ data: { total: 1, ids: [booking] }, error: null });
    mocks.rows.bookings = [{ id: booking, status: 'confirmed', order_items: { vendor_id: 'vendor', outlet_id: assigned } }];
    expect((await (await selectAll('bookings', 'check_in', {})).json()).data.updated).toBe(1);
    expect(rpc).toHaveBeenCalledWith('vendor_booking_page', expect.objectContaining({ p_outlets: [assigned] }));
  });

  it('selects nothing for an outlet outside the caller scope', async () => {
    const response = await selectAll('bookings', 'check_in', { outletId: '00000000-0000-4000-8000-000000000009' });
    expect((await response.json()).data.requested).toBe(0);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('activates vouchers from the All tab', async () => {
    rpc.mockResolvedValue({ data: { total: 1, items: [{ id: assigned }] }, error: null });
    mocks.rows.vouchers = [{ id: assigned, vendor_id: 'vendor', review_status: 'approved', vendor_review_status: 'approved' }];
    const response = await selectAll('vouchers', 'activate', { status: 'all', q: '' });
    expect((await response.json()).data.updated).toBe(1);
    expect(rpc).toHaveBeenCalledWith('vendor_voucher_page', expect.objectContaining({ p_status: 'all', p_outlets: null }));
  });

  it('finds orders by the order number shown on the page', async () => {
    mocks.rows.order_items = [{
      id: booking, order_id: 'order', vendor_id: 'vendor', outlet_id: assigned, fulfil_status: 'pending', food_fulfilment_mode: null,
      retail_qr_scanned_at: '2026-12-20T01:00:00Z', products: { requires_booking: false, product_type: 'product', categories: { slug: 'retail' } },
      orders: { status: 'paid', display_id: 'ORD-25473', contact_name: 'Guest Buyer', contact_email: 'guest@example.test' },
    }];
    for (const q of ['#ORD-25473', 'guest buyer']) {
      expect((await (await selectAll('orders', 'fulfilled', { q })).json()).data.updated).toBe(1);
    }
  });
});
