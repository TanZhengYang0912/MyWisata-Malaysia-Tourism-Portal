import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ rows: [] as Array<Record<string, unknown>>, rpc: vi.fn(), authorize: vi.fn(), soldElsewhere: false, severalOutlets: false }));
vi.mock('@/lib/vendor-authorization', () => ({ authorizeVendorProductWrite: mocks.authorize }));
vi.mock('@/lib/vendor/product-scope', () => ({ isListingSoldElsewhere: async () => mocks.soldElsewhere, needsOutletChoice: () => mocks.severalOutlets, getScopedProduct: () => Promise.resolve({ data: { id: 'product' }, outlet: { id: 'outlet' }, error: null }) }));
vi.mock('@/lib/cache/revalidate-catalogue', () => ({ revalidatePublicCatalogue: vi.fn() }));
import { POST } from '../route';
import { DELETE, PATCH } from '../[variantId]/route';

const params = Promise.resolve({ vendorId: 'vendor', productId: 'product', variantId: 'small' });
const query = {
  select: () => query, eq: () => query, neq: () => query, order: () => query,
  then: (resolve: (value: unknown) => void) => resolve({ data: mocks.rows, error: null }),
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.soldElsewhere = false;
  mocks.severalOutlets = false;
  mocks.rpc.mockResolvedValue({ data: { variant: { id: 'small' }, changed: true }, error: null });
  const db = { from: () => query, rpc: mocks.rpc };
  mocks.authorize.mockResolvedValue({ ok: true, access: { serviceDb: db, supabase: db, outletIds: ['outlet'], userId: 'user' } });
});

describe('vendor variants', () => {
  it('refuses a second active variant with the same name', async () => {
    mocks.rows = [{ name: 'Large ' }];
    const response = await POST(new Request('http://localhost', { method: 'POST', body: JSON.stringify({ name: 'large', priceOffset: 0 }) }), { params });
    expect(response.status).toBe(409);
    expect((await response.json()).error.code).toBe('VARIANT_EXISTS');
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('keeps the last active variant', async () => {
    mocks.rows = [];
    const response = await DELETE(new Request('http://localhost', { method: 'DELETE' }), { params });
    expect(response.status).toBe(409);
    expect((await response.json()).error.code).toBe('LAST_VARIANT');
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('moves the default before archiving the default variant', async () => {
    mocks.rows = [{ id: 'large', is_default: false }];
    expect((await DELETE(new Request('http://localhost', { method: 'DELETE' }), { params })).status).toBe(200);
    expect(mocks.rpc.mock.calls.map(([, args]) => [args.p_variant, args.p_body])).toEqual([
      ['large', { isDefault: true }], ['small', { isActive: false }],
    ]);
  });

  it('leaves the options of a listing alone that other outlets sell too, but still updates the stock', async () => {
    mocks.rows = [];
    mocks.soldElsewhere = true;
    const send = (method: string, body: unknown) => new Request('http://localhost', { method, body: JSON.stringify(body) });
    const refused = [
      await POST(send('POST', { name: 'Large', priceOffset: 0 }), { params }),
      await PATCH(send('PATCH', { priceOffset: 5 }), { params }),
      await DELETE(send('DELETE', {}), { params }),
    ];
    for (const response of refused) {
      expect(response.status).toBe(409);
      expect((await response.json()).error.code).toBe('SHARED_LISTING_CONTENT');
    }
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect((await PATCH(send('PATCH', { quantity: 8 }), { params })).status).toBe(200);
  });

  it('needs the outlet for stock when the manager sells the listing at several', async () => {
    mocks.severalOutlets = true;
    const response = await PATCH(new Request('http://localhost', { method: 'PATCH', body: JSON.stringify({ quantity: 8 }) }), { params });
    expect(response.status).toBe(409);
    expect((await response.json()).error.code).toBe('OUTLET_REQUIRED');
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
