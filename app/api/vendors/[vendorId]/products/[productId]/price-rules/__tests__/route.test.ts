import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ calls: [] as Array<[string, ...unknown[]]>, row: { id: 'rule' } as unknown, severalOutlets: false }));
vi.mock('@/lib/cache/revalidate-catalogue', () => ({ revalidatePublicCatalogue: vi.fn() }));
vi.mock('@/lib/vendor/product-scope', () => ({ needsOutletChoice: () => mocks.severalOutlets, getScopedProduct: async () => ({ data: { id: 'product' }, outlet: { id: 'my-outlet' }, error: null }) }));
vi.mock('@/lib/vendor-authorization', () => {
  const query: Record<string, unknown> = {};
  for (const name of ['select', 'insert', 'update', 'eq', 'in', 'or', 'order']) {
    query[name] = (...args: unknown[]) => { mocks.calls.push([name, ...args]); return query; };
  }
  query.single = query.maybeSingle = async () => ({ data: mocks.row, error: null });
  query.then = (resolve: (value: unknown) => void) => resolve({ data: [], error: null });
  const authorize = async () => ({ ok: true, access: { serviceDb: { from: () => query }, outletIds: ['my-outlet'], userId: 'user' } });
  return { authorizeVendor: authorize, authorizeVendorProductWrite: authorize };
});
import { GET, POST } from '../route';
import { DELETE, PATCH } from '../[ruleId]/route';

const params = Promise.resolve({ vendorId: 'vendor', productId: 'product', ruleId: 'rule' });
const send = (method: string, body?: unknown) => new Request('http://localhost', { method, body: body ? JSON.stringify(body) : undefined });

describe('price rules of a listing sold at several outlets', () => {
  beforeEach(() => { mocks.calls = []; mocks.row = { id: 'rule' }; mocks.severalOutlets = false; });

  it('saves the rule for the outlet of this manager only', async () => {
    const response = await POST(send('POST', { ruleType: 'tiered', label: 'Two or more', multiplier: 0.5, minQuantity: 2 }), { params });
    expect(response.status).toBe(201);
    expect(mocks.calls.find(([name]) => name === 'insert')?.[1]).toMatchObject({ product_id: 'product', outlet_id: 'my-outlet' });
  });

  it('needs the outlet when this manager sells the listing at several', async () => {
    mocks.severalOutlets = true;
    const response = await POST(send('POST', { ruleType: 'tiered', label: 'Two or more', multiplier: 0.5, minQuantity: 2 }), { params });
    expect((await response.json()).error.code).toBe('OUTLET_REQUIRED');
    const foreign = await POST(send('POST', { ruleType: 'tiered', label: 'Two or more', multiplier: 0.5, minQuantity: 2, outletId: '33333333-3333-4333-8333-333333333333' }), { params });
    expect(foreign.status).toBe(403);
    expect(mocks.calls.filter(([name]) => name === 'insert')).toEqual([]);
  });

  it('lists, changes and switches off only rules of outlets in scope', async () => {
    await GET(send('GET'), { params });
    expect(mocks.calls).toContainEqual(['or', 'outlet_id.is.null,outlet_id.in.(my-outlet)']);

    mocks.calls = [];
    mocks.row = null;
    expect((await PATCH(send('PATCH', { label: 'Changed' }), { params })).status).toBe(404);
    expect((await DELETE(send('DELETE'), { params })).status).toBe(404);
    expect(mocks.calls.filter(([name]) => name === 'in')).toEqual([['in', 'outlet_id', ['my-outlet']], ['in', 'outlet_id', ['my-outlet']]]);
  });
});
