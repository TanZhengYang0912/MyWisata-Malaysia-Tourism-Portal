import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ authorizeVendor: vi.fn(), from: vi.fn(), select: vi.fn(), gte: vi.fn(), lte: vi.fn() }));

vi.mock('@/lib/vendor-authorization', () => ({ authorizeVendor: mocks.authorizeVendor }));

import { GET } from '../route';

const VENDOR_ID = '1b173716-4da6-ac21-34c6-26d1384521e5';
const OUTLET_ID = '5cef7583-2294-8350-934a-4f843bca5dfc';
const ORDER_ID = '0828a24f-8095-ce02-5cf9-d9d0eab07498';
const ORDER_ITEM_ID = '078634dc-0424-45f5-9bba-06f5e6e62541';

describe('GET vendor orders by orderId', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authorizeVendor.mockResolvedValue({
      ok: true,
      access: {
        userId: 'aaaaaaaa-0000-0000-0000-000000000003',
        vendorId: VENDOR_ID,
        role: 'vendor_owner',
        outletIds: [OUTLET_ID],
        isOwner: true,
        isOutletManager: false,
        authDb: {},
        serviceDb: { from: mocks.from },
      },
    });

    const query = {
      select: mocks.select.mockReturnThis(),
      gte: mocks.gte.mockReturnThis(),
      lte: mocks.lte.mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      in: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      range: vi.fn().mockResolvedValue({
        data: [{
          id: ORDER_ID,
          display_id: 'ORD-20158',
          user_id: 'aaaaaaaa-0000-0000-0000-000000000005',
          status: 'completed',
          paid_at: '2026-09-28T08:00:00.000Z',
          completed_at: '2026-09-28T08:05:00.000Z',
          created_at: '2026-09-28T08:00:00.000Z',
          order_items: [{
            id: ORDER_ITEM_ID,
            order_id: ORDER_ID,
            product_name: 'Fried Wantan',
            variant_name: null,
            slot_starts_at: null,
            quantity: 2,
            line_total: 17.82,
            fulfil_status: 'fulfilled',
            vendor_id: VENDOR_ID,
            stay_details: {
              primaryGuestName: 'Nur Aisyah',
              additionalGuestNames: ['Sam Lee'],
              adults: 2,
              estimatedArrival: 'unknown',
              specialRequest: 'Quiet room if available',
            },
            outlets: { id: OUTLET_ID, name: 'Penang Road Famous Teochew Chendul — Lebuh Keng Kwee', city: 'George Town', state: 'Penang' },
            products: { cover_url: null, categories: { slug: 'accommodation' } },
          }, {
            id: 'other-vendor-item',
            vendor_id: 'other-vendor',
            fulfil_status: 'pending',
            line_total: 100,
            quantity: 1,
            product_name: 'Other vendor room',
            outlets: { id: OUTLET_ID, name: 'Same outlet' },
            stay_details: { primaryGuestName: 'Private Guest', adults: 1, estimatedArrival: 'unknown' },
          }, {
            id: 'outside-outlet-item',
            vendor_id: VENDOR_ID,
            fulfil_status: 'pending',
            line_total: 100,
            quantity: 1,
            product_name: 'Unauthorized outlet room',
            outlets: { id: 'another-outlet', name: 'Another outlet' },
            stay_details: { primaryGuestName: 'Another Private Guest', adults: 1, estimatedArrival: 'unknown' },
          }, {
            id: 'food-item-with-invalid-stay-details',
            vendor_id: VENDOR_ID,
            fulfil_status: 'pending',
            line_total: 100,
            quantity: 1,
            product_name: 'Food item',
            outlets: { id: OUTLET_ID, name: 'Authorized outlet' },
            products: { categories: { slug: 'food' } },
            stay_details: { primaryGuestName: 'Private Food Guest', adults: 1, estimatedArrival: 'unknown' },
          }],
        }],
        error: null,
        count: 1,
      }),
    };
    mocks.from.mockReturnValue(query);
  });

  it('returns PostgreSQL UUID order IDs whose bits are outside the RFC version and variant ranges', async () => {
    const response = await GET(
      new Request(`http://localhost/api/vendors/${VENDOR_ID}/orders?orderId=${ORDER_ID}`),
      { params: Promise.resolve({ vendorId: VENDOR_ID }) },
    );

    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.data.items).toHaveLength(1);
    expect(payload.data.items[0]).toMatchObject({
      id: ORDER_ID,
      display_id: 'ORD-20158',
      product_summary: '2x Fried Wantan, 1x Food item',
      vendor_items: expect.arrayContaining([
        expect.objectContaining({
          id: ORDER_ITEM_ID,
          product_name: 'Fried Wantan',
          outlets: expect.objectContaining({ id: OUTLET_ID }),
          stay_details: expect.objectContaining({ primaryGuestName: 'Nur Aisyah' }),
        }),
        expect.objectContaining({ id: 'food-item-with-invalid-stay-details', stay_details: null }),
      ]),
    });
    expect(payload.data.items[0].vendor_items).toHaveLength(2);
    expect(JSON.stringify(payload.data.items[0].vendor_items)).not.toContain('Private Guest');
    expect(JSON.stringify(payload.data.items[0].vendor_items)).not.toContain('Another Private Guest');
    expect(JSON.stringify(payload.data.items[0].vendor_items)).not.toContain('Private Food Guest');
    expect(JSON.stringify(payload.data.items[0])).not.toContain('Another Private Guest');
    expect(JSON.stringify(payload.data.items[0])).not.toContain('Private Food Guest');
    expect(mocks.select).toHaveBeenCalledWith(expect.stringContaining('stay_details'), expect.anything());
    expect(mocks.select).toHaveBeenCalledWith(expect.stringContaining('categories(slug)'), expect.anything());
    expect(mocks.from).toHaveBeenCalledWith('orders');
    expect(mocks.authorizeVendor).toHaveBeenCalledWith(VENDOR_ID, undefined, { requireApproved: true, allowSuspended: true });
  });

  it('filters by whole Malaysia calendar days so orders on the end date are included', async () => {
    const response = await GET(
      new Request(`http://localhost/api/vendors/${VENDOR_ID}/orders?from=2026-11-01&to=2026-11-14`),
      { params: Promise.resolve({ vendorId: VENDOR_ID }) },
    );

    expect(response.status).toBe(200);
    // 2026-11-01 00:00 MYT and 2026-11-14 23:59:59.999 MYT, in UTC.
    expect(mocks.gte).toHaveBeenCalledWith('created_at', '2026-10-31T16:00:00.000Z');
    expect(mocks.lte).toHaveBeenCalledWith('created_at', '2026-11-14T15:59:59.999Z');
  });

  it('rejects an inverted or malformed date range before querying', async () => {
    const inverted = await GET(
      new Request(`http://localhost/api/vendors/${VENDOR_ID}/orders?from=2026-11-14&to=2026-11-01`),
      { params: Promise.resolve({ vendorId: VENDOR_ID }) },
    );
    const malformed = await GET(
      new Request(`http://localhost/api/vendors/${VENDOR_ID}/orders?to=2026-02-30`),
      { params: Promise.resolve({ vendorId: VENDOR_ID }) },
    );

    expect(inverted.status).toBe(422);
    expect(malformed.status).toBe(422);
    expect(mocks.from).not.toHaveBeenCalled();
  });
});

describe('GET vendor orders search', () => {
  it('matches product names in the database, scoped to this vendor, instead of loading 10,000 items', async () => {
    vi.clearAllMocks();
    const builders: Record<string, Record<string, ReturnType<typeof vi.fn>>> = {};
    const builder = (table: string, rows: unknown[]) => {
      const b: Record<string, ReturnType<typeof vi.fn>> = {};
      for (const method of ['select', 'eq', 'in', 'or', 'ilike', 'order']) b[method] = vi.fn(() => b);
      b.limit = vi.fn(async () => ({ data: rows, error: null }));
      b.range = vi.fn(async () => ({ data: [], error: null, count: 0 }));
      builders[table] = b;
      return b;
    };
    let ordersCalls = 0;
    const serviceDb = {
      from: (table: string) => {
        if (table === 'order_items') return builder('order_items', [{ order_id: ORDER_ID }]);
        if (table === 'users') return builder('users', []);
        ordersCalls += 1;
        return builder(ordersCalls === 1 ? 'orders_main' : 'orders_display', []);
      },
    };
    mocks.authorizeVendor.mockResolvedValue({ ok: true, access: { vendorId: VENDOR_ID, outletIds: [OUTLET_ID], serviceDb } });

    const response = await GET(new Request(`http://localhost/api/vendors/${VENDOR_ID}/orders?q=wantan`), { params: Promise.resolve({ vendorId: VENDOR_ID }) });

    expect(response.status).toBe(200);
    const items = builders.order_items;
    expect(items.eq).toHaveBeenCalledWith('vendor_id', VENDOR_ID);
    expect(items.in).toHaveBeenCalledWith('outlet_id', [OUTLET_ID]);
    expect(items.or).toHaveBeenCalledWith('product_name.ilike.%wantan%,variant_name.ilike.%wantan%');
    expect(items.limit).toHaveBeenCalledWith(200);
    expect(builders.orders_main.or).toHaveBeenCalledWith(`contact_name.ilike.%wantan%,contact_email.ilike.%wantan%,id.in.(${ORDER_ID})`);
  });

  it('folds legacy ready items into pending status and attention stats', async () => {
    vi.clearAllMocks();
    const orderRow = {
      id: ORDER_ID,
      display_id: 'ORD-56840',
      user_id: 'aaaaaaaa-0000-0000-0000-000000000005',
      status: 'paid',
      paid_at: '2026-12-14T01:00:00.000Z',
      completed_at: null,
      created_at: '2026-12-14T01:00:00.000Z',
      order_items: [{
        id: ORDER_ITEM_ID,
        order_id: ORDER_ID,
        product_name: 'Beh Teh Saw (Box of 12)',
        variant_name: 'Default',
        slot_starts_at: null,
        quantity: 2,
        line_total: 32,
        fulfil_status: 'ready',
        vendor_id: VENDOR_ID,
        outlet_id: OUTLET_ID,
        outlets: { id: OUTLET_ID, name: 'Ghee Hiang — Jalan Macalister', city: 'George Town', state: 'Penang' },
        products: { cover_url: null, categories: { slug: 'retail' } },
      }],
    };
    const b: Record<string, ReturnType<typeof vi.fn>> = {};
    for (const method of ['select', 'eq', 'in', 'or', 'ilike', 'order', 'gte', 'lte']) b[method] = vi.fn(() => b);
    b.range = vi.fn(async () => ({ data: [orderRow], error: null, count: 1 }));
    b.limit = vi.fn(async () => ({ data: [orderRow], error: null }));
    mocks.authorizeVendor.mockResolvedValue({
      ok: true,
      access: { vendorId: VENDOR_ID, outletIds: [OUTLET_ID], serviceDb: { from: vi.fn(() => b) } },
    });

    const response = await GET(
      new Request(`http://localhost/api/vendors/${VENDOR_ID}/orders?fulfil_status=attention`),
      { params: Promise.resolve({ vendorId: VENDOR_ID }) },
    );

    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.data.items[0].vendor_fulfil_status).toBe('pending');
    expect(payload.data.stats).toEqual({ attention: 1, fulfilled: 0, totalSales: 32 });
    // Unpaid, cancelled and refunded orders never reach the totals.
    expect(b.in).toHaveBeenCalledWith('status', ['paid', 'completed']);
  });

  it('shows sales after vouchers, keeps the list price apart and never returns whole-order amounts', async () => {
    vi.clearAllMocks();
    const line = (id: string, vendorId: string, lineTotal: number) => ({
      id, order_id: ORDER_ID, product_name: 'Box', quantity: 1, line_total: lineTotal, fulfil_status: 'fulfilled',
      vendor_id: vendorId, outlet_id: OUTLET_ID, outlets: { id: OUTLET_ID, name: 'Main' }, products: null,
    });
    // RM40 order over two vendors; the customer paid RM32 and the platform covered RM4.
    const orderRow = {
      id: ORDER_ID, display_id: 'ORD-1', status: 'completed', subtotal: 40, total_amount: 32,
      order_settlements: [{ gross_sen: 900 }, { gross_sen: 2700 }],
      order_items: [line('mine', VENDOR_ID, 10), line('theirs', 'other-vendor', 30)],
    };
    const b: Record<string, ReturnType<typeof vi.fn>> = {};
    for (const method of ['select', 'eq', 'in', 'order']) b[method] = vi.fn(() => b);
    b.range = vi.fn(async () => ({ data: [orderRow], error: null, count: 1 }));
    mocks.authorizeVendor.mockResolvedValue({
      ok: true,
      access: { vendorId: VENDOR_ID, outletIds: [OUTLET_ID], serviceDb: { from: vi.fn(() => b) } },
    });

    const response = await GET(new Request(`http://localhost/api/vendors/${VENDOR_ID}/orders`), { params: Promise.resolve({ vendorId: VENDOR_ID }) });
    const { data } = await response.json();

    expect(data.items[0]).toMatchObject({ vendor_total: 9, vendor_items_subtotal: 10 });
    expect(data.stats.totalSales).toBe(9);
    for (const key of ['subtotal', 'total_amount', 'order_settlements']) expect(data.items[0]).not.toHaveProperty(key);
  });

  it('shows and finds a cancelled order as cancelled even when its items were left pending', async () => {
    vi.clearAllMocks();
    const orderRow = {
      id: ORDER_ID, display_id: 'ORD-2', status: 'cancelled',
      order_items: [{ id: ORDER_ITEM_ID, product_name: 'Chendul', quantity: 1, line_total: 5, fulfil_status: 'pending', vendor_id: VENDOR_ID, outlet_id: OUTLET_ID, outlets: { id: OUTLET_ID, name: 'Main' }, products: null }],
    };
    const b: Record<string, ReturnType<typeof vi.fn>> = {};
    for (const method of ['select', 'eq', 'neq', 'in', 'or', 'order']) b[method] = vi.fn(() => b);
    const line = (id: string, fulfil_status: string) => ({ ...orderRow.order_items[0], id, fulfil_status });
    const openOrder = { ...orderRow, id: 'open-order', status: 'paid', order_items: [line('dropped', 'cancelled'), line('open', 'pending')] };
    b.range = vi.fn(async () => ({ data: [orderRow, openOrder], error: null, count: 2 }));
    b.limit = vi.fn(async () => ({ data: [{ order_id: 'open-order' }], error: null }));
    mocks.authorizeVendor.mockResolvedValue({
      ok: true,
      access: { vendorId: VENDOR_ID, outletIds: [OUTLET_ID], serviceDb: { from: vi.fn(() => b) } },
    });

    const response = await GET(new Request(`http://localhost/api/vendors/${VENDOR_ID}/orders?fulfil_status=cancelled`), { params: Promise.resolve({ vendorId: VENDOR_ID }) });
    const { data } = await response.json();

    expect(b.or).toHaveBeenCalledWith('status.in.(cancelled,refunded),id.in.(open-order)');
    expect(data.items[0].vendor_fulfil_status).toBe('cancelled');
    expect(data.items[0].vendor_items[0].fulfil_status).toBe('cancelled');
    // The open order keeps its pending item out of this tab.
    expect(data.items[1].vendor_items.map((item: { id: string }) => item.id)).toEqual(['dropped']);
    // A second order_items embed silently disables the vendor and outlet filters.
    for (const [columns] of b.select.mock.calls) expect(String(columns).split('order_items').length).toBeLessThanOrEqual(2);
  });

  it('keeps the tab counts while the sales total follows the selected tab', async () => {
    vi.clearAllMocks();
    const order = (id: string, status: string, fulfil: string, total: number) => ({
      id, display_id: id, status,
      order_items: [{ id: `item-${id}`, product_name: 'Chendul', quantity: 1, line_total: total, fulfil_status: fulfil, vendor_id: VENDOR_ID, outlet_id: OUTLET_ID, outlets: { id: OUTLET_ID, name: 'Main' }, products: null }],
    });
    const rows = [order('open', 'paid', 'ready', 4), order('done', 'completed', 'fulfilled', 6)];
    const b: Record<string, ReturnType<typeof vi.fn>> = {};
    for (const method of ['select', 'eq', 'in', 'order']) b[method] = vi.fn(() => b);
    b.range = vi.fn(async () => ({ data: rows, error: null, count: 2 }));
    mocks.authorizeVendor.mockResolvedValue({
      ok: true,
      access: { vendorId: VENDOR_ID, outletIds: [OUTLET_ID], serviceDb: { from: vi.fn(() => b) } },
    });
    const statsFor = async (tab: string) => {
      const response = await GET(new Request(`http://localhost/api/vendors/${VENDOR_ID}/orders?fulfil_status=${tab}`), { params: Promise.resolve({ vendorId: VENDOR_ID }) });
      return (await response.json()).data.stats;
    };

    expect(await statsFor('')).toEqual({ attention: 1, fulfilled: 1, totalSales: 10 });
    expect(await statsFor('attention')).toEqual({ attention: 1, fulfilled: 1, totalSales: 4 });
    expect(await statsFor('fulfilled')).toEqual({ attention: 1, fulfilled: 1, totalSales: 6 });
  });

  it('lists a partly fulfilled order as open work, never under Completed', async () => {
    vi.clearAllMocks();
    const line = (id: string, fulfil_status: string, total: number) => ({
      id, product_name: 'Chendul', quantity: 1, line_total: total, fulfil_status, vendor_id: VENDOR_ID, outlet_id: OUTLET_ID,
      outlets: { id: OUTLET_ID, name: 'Main' }, products: null,
    });
    const partial = { id: 'partial', status: 'paid', order_items: [line('given', 'fulfilled', 3), line('waiting', 'pending', 5)] };
    const done = { id: 'done', status: 'completed', order_items: [line('all', 'fulfilled', 6), line('dropped', 'cancelled', 2)] };
    const b: Record<string, ReturnType<typeof vi.fn>> = {};
    for (const method of ['select', 'eq', 'in', 'not', 'order']) b[method] = vi.fn(() => b);
    b.range = vi.fn(async () => ({ data: [partial, done], error: null, count: 2 }));
    mocks.authorizeVendor.mockResolvedValue({
      ok: true,
      access: { vendorId: VENDOR_ID, outletIds: [OUTLET_ID], serviceDb: { from: vi.fn(() => b) } },
    });

    const response = await GET(new Request(`http://localhost/api/vendors/${VENDOR_ID}/orders?fulfil_status=fulfilled`), { params: Promise.resolve({ vendorId: VENDOR_ID }) });
    const { data } = await response.json();

    expect(b.not).toHaveBeenCalledWith('id', 'in', '(partial)');
    expect(data.stats).toEqual({ attention: 1, fulfilled: 1, totalSales: 6 });
  });
});
