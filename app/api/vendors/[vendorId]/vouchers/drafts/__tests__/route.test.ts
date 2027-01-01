import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { makeFakeDb } from '@/lib/events/__tests__/event-staff-fake-db';

// vendor-authorization is real here: the page's shop has to reach the saved rows.
const mocks = vi.hoisted(() => ({ shop: null as string | null, authDb: null as unknown, serviceDb: null as unknown }));
vi.mock('next/headers', () => ({ headers: async () => new Headers(mocks.shop ? { 'x-mw-shop': mocks.shop } : {}) }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'manager-1' } } }) },
    from: (table: string) => (mocks.authDb as SupabaseClient).from(table),
  })),
}));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: () => mocks.serviceDb }));

import { POST } from '../route';

const vendorId = '11111111-1111-4111-8111-111111111111';
const [ipoh, penang] = ['22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333'];
const row = (outletId = '') => ({
  code: 'SAVE10', name: 'Ten off', voucherType: 'fixed', redemptionMode: 'online', discountValue: '10', minSpend: '', maxUses: '', perCustomerLimit: '',
  validFrom: '', validUntil: '', outletId, productId: '', buyQuantity: '', freeQuantity: '',
});
const save = (outletId?: string) => POST(
  new Request('http://localhost', { method: 'POST', body: JSON.stringify({ document: { title: 'March', rows: [row(outletId)], autoGenerate: false, codePrefix: '' } }) }),
  { params: Promise.resolve({ vendorId }) },
);

describe('voucher drafts of a manager with two outlets', () => {
  let service: ReturnType<typeof makeFakeDb>;
  beforeEach(() => {
    mocks.authDb = makeFakeDb({
      vendors: [{ id: vendorId, owner_id: 'owner-1', status: 'approved', kind: 'shop' }],
      outlet_managers: [ipoh, penang].map((id) => ({ user_id: 'manager-1', outlet_id: id, outlets: { vendor_id: vendorId } })),
    }).db;
    service = makeFakeDb({});
    mocks.serviceDb = service.db;
  });

  it.each([ipoh, penang])('stores rows without an outlet for the outlet of the page, %s', async (outlet) => {
    mocks.shop = `outlet:${outlet}`;
    expect((await save()).status).toBe(201);
    expect(service.writes).toMatchObject([{ op: 'insert', values: { document: { rows: [{ outletId: outlet }] } } }]);
  });

  it('stores nothing when the page names no outlet, or the rows name the other one', async () => {
    mocks.shop = null;
    expect((await save()).status).toBe(409);
    mocks.shop = `outlet:${ipoh}`;
    expect((await save(penang)).status).toBe(403);
    expect(service.writes).toEqual([]);
  });
});
