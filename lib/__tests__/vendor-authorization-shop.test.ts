import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { makeFakeDb, type Row } from '@/lib/events/__tests__/event-staff-fake-db';

const mocks = vi.hoisted(() => ({ userId: 'person', shop: null as string | null, authDb: null as unknown, serviceDb: null as unknown }));
vi.mock('next/headers', () => ({ headers: async () => new Headers(mocks.shop ? { 'x-mw-shop': mocks.shop } : {}) }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: async () => ({ data: { user: { id: mocks.userId } }, error: null }) },
    from: (table: string) => (mocks.authDb as SupabaseClient).from(table),
  })),
}));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: () => mocks.serviceDb }));

import { authorizeVendor, type VendorAuthorizationOptions, type VendorRole } from '../vendor-authorization';

const BATIK = '5f2c1a7e-2026-4123-8123-0123456789ab';
const DURIAN = '6f2c1a7e-2026-4123-8123-0123456789ab';
const manages = (outlet: string, vendor = BATIK): Row => ({ user_id: 'person', outlet_id: outlet, outlets: { vendor_id: vendor } });

function setup(managers: Row[], { owner = 'somebody', isVisible = true, staffAt = null as string | null } = {}) {
  const vendors = [BATIK, DURIAN].map((id) => ({ id, owner_id: id === BATIK ? owner : 'somebody', status: 'approved', kind: 'shop' }));
  mocks.authDb = makeFakeDb({ vendors: isVisible ? vendors : [], outlet_managers: managers, outlets: [{ id: 'ipoh', vendor_id: BATIK }, { id: 'penang', vendor_id: BATIK }] }).db;
  mocks.serviceDb = makeFakeDb({
    vendors,
    event_staff_members: staffAt ? [{ user_id: 'person', vendor_id: staffAt, event_location_id: 'stall', removed_at: null, approved_at: '2026-11-18T00:00:00Z', promotion_campaign_locations: { ends_on: '2999-01-01', status: 'active' } }] : [],
  }).db;
}

/** The outlets in reach, or the refusal. */
async function ask(shop: string | null, vendor = BATIK, roles?: VendorRole[], options?: VendorAuthorizationOptions) {
  mocks.shop = shop;
  const result = await authorizeVendor(vendor, roles, options);
  return result.ok ? { role: result.access.role, outletIds: result.access.outletIds } : (await result.response.json()).error.code;
}

describe.each([['the vendor row is visible', true], ['row access hides the vendor', false]])('the shop a request names, when %s', (_label, isVisible) => {
  beforeEach(() => { mocks.userId = 'person'; });

  it('limits a manager of several outlets to the named one, and refuses to guess', async () => {
    setup([manages('ipoh'), manages('penang')], { isVisible });
    expect(await ask('outlet:ipoh')).toEqual({ role: 'outlet_manager', outletIds: ['ipoh'] });
    expect(await ask('outlet:penang')).toEqual({ role: 'outlet_manager', outletIds: ['penang'] });
    expect(await ask(null)).toBe('WORKSPACE_REQUIRED');
  });

  it('refuses a page whose outlet was taken away, also when one outlet is left', async () => {
    setup([manages('penang')], { isVisible });
    expect(await ask('outlet:ipoh')).toBe('WORKSPACE_REQUIRED');
    expect(await ask(null)).toEqual({ role: 'outlet_manager', outletIds: ['penang'] });
  });

  it('refuses the page of another shop', async () => {
    setup([manages('ipoh'), manages('kl', DURIAN)], { isVisible });
    expect(await ask('outlet:kl', DURIAN)).toEqual({ role: 'outlet_manager', outletIds: ['kl'] });
    expect(await ask('outlet:kl', BATIK)).toBe('WORKSPACE_REQUIRED');
  });

  it('lets event staff scan whatever shop their tab shows', async () => {
    setup([manages('ipoh'), manages('penang')], { isVisible, staffAt: BATIK });
    expect(await ask(null, BATIK, undefined, { allowEventStaff: true })).toEqual({ role: 'event_staff', outletIds: [] });
    expect(await ask('outlet:ipoh', BATIK, undefined, { allowEventStaff: true })).toEqual({ role: 'outlet_manager', outletIds: ['ipoh'] });
  });

  it('still tells a stranger that they are not assigned', async () => {
    setup([], { isVisible });
    expect(await ask('outlet:ipoh')).toBe('FORBIDDEN');
  });
});

describe('an owner', () => {
  beforeEach(() => { mocks.userId = 'person'; });

  it('reaches every outlet from the page of the shop, and from a request that names none', async () => {
    setup([], { owner: 'person' });
    for (const shop of [null, `owner:${BATIK}`]) expect(await ask(shop)).toEqual({ role: 'vendor_owner', outletIds: ['ipoh', 'penang'] });
  });

  it('acts as the manager on the page of one outlet they also manage', async () => {
    setup([manages('ipoh')], { owner: 'person' });
    expect(await ask('outlet:ipoh')).toEqual({ role: 'outlet_manager', outletIds: ['ipoh'] });
    expect(await ask('outlet:ipoh', BATIK, ['vendor_owner'])).toBe('FORBIDDEN');
  });

  it('is refused from the page of another shop', async () => {
    setup([manages('kl', DURIAN)], { owner: 'person' });
    expect(await ask('outlet:kl')).toBe('WORKSPACE_REQUIRED');
    expect(await ask(`owner:${DURIAN}`)).toBe('WORKSPACE_REQUIRED');
  });
});
