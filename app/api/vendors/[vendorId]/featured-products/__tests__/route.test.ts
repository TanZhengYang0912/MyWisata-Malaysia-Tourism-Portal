import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ authorizeVendor: vi.fn(), revalidate: vi.fn() }));
vi.mock('@/lib/vendor-authorization', () => ({ authorizeVendor: mocks.authorizeVendor }));
vi.mock('@/lib/cache/revalidate-catalogue', () => ({ revalidatePublicCatalogue: mocks.revalidate }));

import { GET, PUT } from '../route';

const VENDOR = '11111111-1111-4111-8111-111111111111';
const ACTIVE = '22222222-2222-4222-8222-222222222222';
const ARCHIVED = '33333333-3333-4333-8333-333333333333';
const params = { params: Promise.resolve({ vendorId: VENDOR }) };

type Result = { data?: unknown; error?: { message: string } | null };

/** Answers each query on a table in turn and records every update. */
function makeDb(results: Record<string, Result[]>) {
  const updates: Array<{ table: string; values: unknown }> = [];
  const from = (table: string) => {
    const chain: Record<string, unknown> = {};
    const settle = () => results[table]?.shift() ?? { data: null, error: null };
    for (const method of ['select', 'eq', 'neq', 'in', 'contains', 'limit']) chain[method] = () => chain;
    chain.update = (values: unknown) => { updates.push({ table, values }); return chain; };
    chain.maybeSingle = async () => settle();
    chain.then = (resolve: (value: Result) => void) => resolve(settle());
    return chain;
  };
  return { db: { from }, updates };
}

function signIn(db: unknown) {
  mocks.authorizeVendor.mockResolvedValue({ ok: true, access: { serviceDb: db, isOwner: true } });
}

const put = (productIds: unknown) => PUT(new Request('http://localhost/x', { method: 'PUT', body: JSON.stringify({ productIds }) }), params);

describe('vendor featured products', () => {
  beforeEach(() => vi.clearAllMocks());

  it('leaves archived picks out so they do not use up one of the four places', async () => {
    const { db } = makeDb({
      vendors: [{ data: { id: VENDOR, featured_product_ids: [ARCHIVED, ACTIVE] } }],
      products: [{ data: [{ id: ACTIVE, name: 'Nasi lemak' }] }],
      product_review_metrics: [{ data: [] }],
    });
    signIn(db);
    const response = await GET(new Request('http://localhost/x'), params);
    expect((await response.json()).data.featuredProductIds).toEqual([ACTIVE]);
  });

  it('reports a failed read instead of an empty list', async () => {
    const { db } = makeDb({ vendors: [{ error: { message: 'timeout' } }] });
    signIn(db);
    expect((await GET(new Request('http://localhost/x'), params)).status).toBe(500);
  });

  it('reports a failed save instead of success', async () => {
    const { db } = makeDb({ products: [{ data: [{ id: ACTIVE, tags: null }] }], vendors: [{ error: { message: 'timeout' } }] });
    signIn(db);
    expect((await put([ACTIVE])).status).toBe(500);
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });

  it('saves the list and mirrors it to product tags', async () => {
    const { db, updates } = makeDb({
      products: [{ data: [{ id: ACTIVE, tags: ['halal'] }] }, { data: [{ id: ARCHIVED, tags: ['featured'] }] }],
    });
    signIn(db);
    expect((await put([ACTIVE])).status).toBe(200);
    expect(updates).toEqual([
      { table: 'vendors', values: { featured_product_ids: [ACTIVE] } },
      { table: 'products', values: { tags: null } },
      { table: 'products', values: { tags: ['halal', 'featured'] } },
    ]);
  });

  it('refuses malformed and repeated ids', async () => {
    signIn(makeDb({}).db);
    expect((await put(['not-a-uuid'])).status).toBe(422);
    expect((await put([ACTIVE, ACTIVE])).status).toBe(422);
  });
});
