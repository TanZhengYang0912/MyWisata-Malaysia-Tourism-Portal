import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ACCOMMODATION_CATEGORY_ID } from '@/lib/customer/hotel-outlet';

const mocks = vi.hoisted(() => ({
  authorizeVendor: vi.fn(),
  from: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock('@/lib/vendor-authorization', () => ({
  authorizeVendor: mocks.authorizeVendor,
}));

import { GET } from '../route';

function createQuery(result: unknown) {
  const query = {
    eq: vi.fn(),
    gt: vi.fn(),
    in: vi.fn(),
    is: vi.fn(),
    not: vi.fn(),
    or: vi.fn(),
    order: vi.fn(),
    range: vi.fn(),
    select: vi.fn(),
    then: (
      resolve: (value: unknown) => unknown,
      reject?: (reason: unknown) => unknown,
    ) => Promise.resolve(result).then(resolve, reject),
  };

  for (const method of ['eq', 'gt', 'in', 'is', 'not', 'or', 'order', 'range', 'select'] as const) {
    query[method].mockReturnValue(query);
  }

  return query;
}

function outletRecord(
  id: string,
  productsCount: number,
  details?: { address: string; phone: string; email: string; heroUrl: string },
) {
  return {
    id,
    display_id: id,
    name: `Outlet ${id}`,
    slug: id,
    address: details?.address ?? null,
    city: 'George Town',
    state: 'Penang',
    lat: null,
    lng: null,
    phone: details?.phone ?? null,
    email: details?.email ?? null,
    status: 'active',
    outlet_pages: details ? [{ hero_url: details.heroUrl }] : [],
    products: [{ count: productsCount }],
    outlet_managers: [],
    outlet_manager_invitations: [],
    outlet_badges: [{ status: 'pending', reason_category: null, decision_note: null, badges: { slug: 'hidden_gem', is_active: true } }],
  };
}

function setupOutletsApi(
  outlets: ReturnType<typeof outletRecord>[],
  listingSummaries: Array<{
    outlet_id: string;
    products_count: number;
    is_accommodation_outlet: boolean;
  }>,
  listingSummaryError: { message: string } | null = null,
  isOutletManager = false,
) {
  const results: Record<string, unknown[]> = {
    outlets: [
      { data: outlets, count: outlets.length, error: null },
      { data: [{ state: 'Penang' }], error: null },
    ],
    places: [{ data: [], error: null }],
    badges: [{ data: [{ slug: 'hidden_gem', label_en: 'Hidden Gem', label_ms: 'Permata', label_zh: '宝藏' }], error: null }],
    media_assets: [{ data: [], error: null }],
  };
  const queries = new Map<string, ReturnType<typeof createQuery>[]>();

  mocks.from.mockImplementation((table: string) => {
    const result = results[table]?.shift();
    if (!result) throw new Error(`Unexpected query for ${table}`);
    const query = createQuery(result);
    queries.set(table, [...(queries.get(table) ?? []), query]);
    return query;
  });
  mocks.rpc.mockResolvedValue({
    data: listingSummaries,
    error: listingSummaryError,
  });
  mocks.authorizeVendor.mockResolvedValue({
    ok: true,
    access: {
      outletIds: outlets.map(({ id }) => id),
      serviceDb: { from: mocks.from, rpc: mocks.rpc },
      isOutletManager,
      isOwner: !isOutletManager,
    },
  });

  return queries;
}

describe('GET /api/vendors/:vendorId/outlets listing counts', () => {
  beforeEach(() => {
    mocks.authorizeVendor.mockReset();
    mocks.from.mockReset();
    mocks.rpc.mockReset();
  });

  it('maps database listing summaries and defaults outlets with no rows to zero', async () => {
    const queries = setupOutletsApi(
      [outletRecord('outlet-a', 1), outletRecord('outlet-b', 0)],
      [{ outlet_id: 'outlet-a', products_count: 2, is_accommodation_outlet: true }],
    );

    const response = await GET(
      new Request('http://localhost/api/vendors/vendor-a/outlets'),
      { params: Promise.resolve({ vendorId: 'vendor-a' }) },
    );

    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.data.items.map((item: { id: string; productsCount: number }) => ({
      id: item.id,
      productsCount: item.productsCount,
    }))).toEqual([
      { id: 'outlet-a', productsCount: 2 },
      { id: 'outlet-b', productsCount: 0 },
    ]);

    expect(payload.data.badgeOptions.map((badge: { slug: string }) => badge.slug)).toEqual(['hidden_gem']);
    expect(payload.data.items[0]).not.toHaveProperty('outlet_badges');
    expect(payload.data.items[0].badgeChoice).toEqual({ chosen: ['hidden_gem'], pending: ['hidden_gem'], rejected: null });

    expect(payload.data.items.map((item: { id: string; isAccommodationOutlet: boolean }) => ({
      id: item.id,
      isAccommodationOutlet: item.isAccommodationOutlet,
    }))).toEqual([
      { id: 'outlet-a', isAccommodationOutlet: true },
      { id: 'outlet-b', isAccommodationOutlet: false },
    ]);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).toHaveBeenCalledWith(
      'get_vendor_outlet_listing_summary',
      expect.objectContaining({
        p_vendor_id: 'vendor-a',
        p_outlet_ids: ['outlet-a', 'outlet-b'],
        p_accommodation_category_id: ACCOMMODATION_CATEGORY_ID,
      }),
    );
    expect(queries.get('outlets')?.[0].select.mock.calls[0][0]).toContain('outlet_manager_invitations(');
    expect(queries.has('products')).toBe(false);
    expect(queries.has('outlet_offers')).toBe(false);
  });

  it('uses one database aggregation instead of loading product and offer rows', async () => {
    const queries = setupOutletsApi(
      [outletRecord('outlet-a', 0)],
      [{ outlet_id: 'outlet-a', products_count: 502, is_accommodation_outlet: false }],
    );

    const response = await GET(
      new Request('http://localhost/api/vendors/vendor-a/outlets'),
      { params: Promise.resolve({ vendorId: 'vendor-a' }) },
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      data: { items: [{ id: 'outlet-a', productsCount: 502 }] },
    });
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).toHaveBeenCalledWith(
      'get_vendor_outlet_listing_summary',
      expect.objectContaining({ p_outlet_ids: ['outlet-a'] }),
    );
    expect(queries.has('products')).toBe(false);
    expect(queries.has('outlet_offers')).toBe(false);
  });

  it('returns enriched storefront details for assigned outlets without loading owner records', async () => {
    const heroUrl = 'https://example.com/outlet.jpg';
    const outlet = outletRecord('outlet-a', 0, {
      address: '10 Jalan Masjid Kapitan Keling',
      phone: '+6041234567',
      email: 'shop@example.com',
      heroUrl,
    });
    const queries = setupOutletsApi(
      [outlet],
      [{ outlet_id: 'outlet-a', products_count: 3, is_accommodation_outlet: true }],
      null,
      true,
    );

    const response = await GET(new Request('http://localhost/api/vendors/vendor-a/outlets'), {
      params: Promise.resolve({ vendorId: 'vendor-a' }),
    });

    expect(response.status).toBe(200);
    const { data } = await response.json();
    expect(data.items).toHaveLength(1);
    expect(data.items[0]).toMatchObject({
      id: 'outlet-a',
      address: outlet.address,
      phone: outlet.phone,
      email: outlet.email,
      coverUrl: heroUrl,
      productsCount: 3,
      isAccommodationOutlet: true,
      manager: null,
      pendingInvitation: null,
    });
    const query = queries.get('outlets')?.[0];
    expect(query?.in).toHaveBeenCalledWith('id', ['outlet-a']);
    expect(query?.select.mock.calls[0][0]).toContain('phone,email');
    expect(query?.select.mock.calls[0][0]).not.toMatch(/outlet_managers|outlet_manager_invitations/);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).toHaveBeenCalledWith(
      'get_vendor_outlet_listing_summary',
      expect.objectContaining({ p_outlet_ids: ['outlet-a'] }),
    );
    expect(queries.get('media_assets')?.[0].in).toHaveBeenCalledWith('outlet_id', ['outlet-a']);
  });

  it.each([true, false])('keeps explicit booking metadata slim (manager=%s)', async (isOutletManager) => {
    setupOutletsApi([outletRecord('outlet-a', 0)], [], null, isOutletManager);
    const row = { id: 'outlet-a', name: 'Outlet A', city: 'George Town', state: 'Penang', status: 'active', operating_hours: null };
    const query = createQuery({ data: [row], count: 1, error: null });
    mocks.from.mockReturnValueOnce(query);

    const response = await GET(
      new Request('http://localhost/api/vendors/vendor-a/outlets?view=booking_metadata'),
      { params: Promise.resolve({ vendorId: 'vendor-a' }) },
    );

    expect(response.status).toBe(200);
    expect((await response.json()).data.items).toEqual([row]);
    expect(query.select).toHaveBeenCalledWith('id,name,city,state,status,operating_hours', { count: 'exact' });
    expect(mocks.from).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('fails the request if the summary RPC cannot return complete counts', async () => {
    const queries = setupOutletsApi(
      [outletRecord('outlet-a', 0)],
      [],
      { message: 'summary unavailable' },
    );

    const response = await GET(
      new Request('http://localhost/api/vendors/vendor-a/outlets'),
      { params: Promise.resolve({ vendorId: 'vendor-a' }) },
    );

    expect(response.status).toBe(500);
    expect(queries.has('products')).toBe(false);
    expect(queries.has('outlet_offers')).toBe(false);
  });
});
