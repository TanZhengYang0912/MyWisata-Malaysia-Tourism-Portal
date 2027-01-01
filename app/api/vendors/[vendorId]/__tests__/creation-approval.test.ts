import { beforeEach, describe, expect, it, vi } from 'vitest';

const VENDOR_ID = 'b162faca-1400-4fe2-aab8-441934862b02';
const OUTLET_ID = 'c64a457a-d4a7-4432-91b8-c9786683283e';
const state = vi.hoisted(() => ({ status: 'approved', userId: 'owner-1', assignments: [] as unknown[], insertError: null as null | { message: string }, inserts: [] as Array<{ table: string; row: unknown }> }));

vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('next/cache', () => ({ revalidateTag: vi.fn() }));
vi.mock('@/backend/domains/catalogue', () => ({ getOutletProductIds: vi.fn() }));
vi.mock('@/lib/events/event-staff', () => ({ activeEventStaffLocationIds: vi.fn() }));

function chain(data: unknown) {
  const result = { data, error: null as null | { message: string } };
  const value: Record<string, unknown> = {
    maybeSingle: async () => result, single: async () => result,
    then: (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve),
  };
  for (const method of ['select', 'eq', 'limit', 'delete', 'update']) value[method] = () => value;
  return { value, result };
}

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: state.userId } } }) },
    from: (table: string) => chain(table === 'vendors' ? { id: VENDOR_ID, owner_id: 'owner-1', status: state.status, kind: 'shop' }
      : table === 'outlets' ? [{ id: OUTLET_ID }] : state.assignments).value,
  }),
}));
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: () => ({
    from: (table: string) => {
      const { value, result } = chain({ id: OUTLET_ID });
      value.insert = (row: unknown) => {
        state.inserts.push({ table, row });
        if (table === 'products' || table === 'outlets') result.error = state.insertError;
        return value;
      };
      return value;
    },
  }),
}));

const outlets = await import('../outlets/route');
const products = await import('../products/route');
const params = { params: Promise.resolve({ vendorId: VENDOR_ID }) };
const request = (body: unknown) => new Request('http://localhost/x', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const create = {
  outlet: () => outlets.POST(request({ name: 'Second branch' }), params),
  listing: () => products.POST(request({ name: 'Nasi lemak', productType: 'product', basePrice: 10, outletId: OUTLET_ID }), params),
};

describe('only an approved vendor creates outlets and listings', () => {
  beforeEach(() => Object.assign(state, { status: 'approved', userId: 'owner-1', assignments: [], insertError: null, inserts: [] }));

  it.each([
    ['pending', 'outlet', 'VENDOR_NOT_APPROVED'],
    ['rejected', 'outlet', 'VENDOR_NOT_APPROVED'],
    ['suspended', 'outlet', 'VENDOR_SUSPENDED'],
    ['pending', 'listing', 'VENDOR_NOT_APPROVED'],
    ['rejected', 'listing', 'VENDOR_NOT_APPROVED'],
    ['suspended', 'listing', 'VENDOR_SUSPENDED'],
  ] as const)('refuses a %s vendor creating an %s', async (status, kind, code) => {
    state.status = status;
    const response = await create[kind]();
    expect(response.status).toBe(403);
    expect((await response.json()).error.code).toBe(code);
    expect(state.inserts).toHaveLength(0);
  });

  it('refuses the manager of a vendor that is not approved', async () => {
    Object.assign(state, { status: 'pending', userId: 'manager-1', assignments: [{ outlet_id: OUTLET_ID, outlets: { vendor_id: VENDOR_ID } }] });
    expect((await create.listing()).status).toBe(403);
    expect(state.inserts).toHaveLength(0);
  });

  it('lets an approved owner add an outlet and an assigned manager add a listing', async () => {
    expect((await create.outlet()).status).toBe(201);
    Object.assign(state, { userId: 'manager-1', assignments: [{ outlet_id: OUTLET_ID, outlets: { vendor_id: VENDOR_ID } }] });
    expect((await create.listing()).status).toBe(201);
    expect(state.inserts.map((insert) => insert.table).slice(0, 2)).toEqual(['outlets', 'products']);
  });

  it('gives the same answer when the database refuses because approval was just removed', async () => {
    state.insertError = { message: 'vendor_not_approved' };
    const response = await create.outlet();
    expect(response.status).toBe(403);
    expect((await response.json()).error.code).toBe('VENDOR_NOT_APPROVED');
  });
});
