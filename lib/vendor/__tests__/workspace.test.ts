import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ from: vi.fn(), header: null as string | null }));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: () => ({ from: mocks.from }) }));
vi.mock('next/headers', () => ({ headers: async () => new Headers(mocks.header ? { 'x-mw-shop': mocks.header } : {}) }));

import { getActiveVendorWorkspace, getRequestShop, listVendorWorkspaces } from '../workspace';
import { pickWorkspace, workspaceLabel, type VendorWorkspace } from '../workspace-key';

const vendor = (id: string, name: string, status = 'approved') => ({ id, name, kind: 'shop', status, logo_url: null });
const outlet = (id: string, name: string, shop: ReturnType<typeof vendor>, status = 'active') => ({ outlets: { id, name, status, vendors: shop } });

function tables(vendors: unknown[], managers: unknown[], error: { message: string } | null = null) {
  const filters: unknown[] = [];
  mocks.from.mockImplementation((table: string) => ({
    select: () => ({ eq: async (column: string, value: string) => { filters.push([table, column, value]); return { data: table === 'vendors' ? vendors : managers, error }; } }),
  }));
  return filters;
}

describe('listVendorWorkspaces', () => {
  beforeEach(() => vi.clearAllMocks());

  it('gives an owner one entry, and a manager one per outlet, owner first and then by name', async () => {
    const mei = vendor('v2', 'Mei Bakery');
    const filters = tables([vendor('v9', 'Zen Tea')], [outlet('o2', 'Penang', mei), outlet('o1', 'Ipoh', mei), outlet('o3', 'KL', vendor('v1', 'Ali Cafe'))]);
    expect((await listVendorWorkspaces('user-1')).map(({ key }) => key)).toEqual(['owner:v9', 'outlet:o3', 'outlet:o1', 'outlet:o2']);
    expect(filters).toEqual([['vendors', 'owner_id', 'user-1'], ['outlet_managers', 'user_id', 'user-1']]);
  });

  it('lets the owner of a suspended shop in, but not its manager', async () => {
    const suspended = vendor('v1', 'Mei Bakery', 'suspended');
    tables([suspended], [outlet('o1', 'Ipoh', suspended, 'closed')]);
    expect(await listVendorWorkspaces('user-1')).toMatchObject([
      { key: 'owner:v1', canEnter: true, vendorStatus: 'suspended' },
      { key: 'outlet:o1', canEnter: false, vendorStatus: 'suspended', outletClosed: true },
    ]);
  });

  it.each([
    ['needs_information', 'approved', '2027-01-08T02:00:00Z'],
    ['submitted', 'approved', null],
    ['approved', 'approved', null],
    ['needs_information', 'pending', null],
  ])('tells the owner until when documents are due: %s, shop %s', async (onboarding, status, due) => {
    const shop = { ...vendor('v1', 'Mei Bakery', status), vendor_onboarding_profiles: { status: onboarding, information_due_at: '2027-01-08T02:00:00Z' } };
    tables([shop], [outlet('o1', 'Ipoh', shop)]);
    const [owner, manager] = await listVendorWorkspaces('user-1');
    expect(owner.informationDueAt).toBe(due);
    expect(manager.informationDueAt).toBeNull();
  });

  it('throws when a read fails, instead of showing fewer shops', async () => {
    tables([], [], { message: 'down' });
    await expect(listVendorWorkspaces('user-1')).rejects.toThrow('down');
  });
});

describe('pickWorkspace', () => {
  const entry = (key: string, canEnter = true) => ({ key, canEnter }) as VendorWorkspace;
  const [batik, durian] = [entry('outlet:batik'), entry('outlet:durian')];

  it('uses the only entry when the request names none', () => {
    expect(pickWorkspace([durian], null)).toBe(durian);
    expect(pickWorkspace([batik, durian], null)).toBeNull();
  });

  it('gives exactly the named entry, never the one that is left', () => {
    expect(pickWorkspace([batik, durian], 'outlet:batik')).toBe(batik);
    expect(pickWorkspace([durian], 'outlet:batik')).toBeNull();
    expect(pickWorkspace([batik, durian], 'outlet:somebody-elses')).toBeNull();
  });

  it('still names a suspended shop, so the page can say so', () => {
    const closed = entry('outlet:batik', false);
    expect(pickWorkspace([closed, durian], 'outlet:batik')).toBe(closed);
  });
});

describe('the shop a request names', () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.header = null; });

  it('comes from the header', async () => {
    expect(await getRequestShop()).toBeNull();
    mocks.header = 'outlet:o1';
    expect(await getRequestShop()).toBe('outlet:o1');
  });

  it('decides which shop a page is drawn for, and a suspended one is not drawn for its manager', async () => {
    const [batik, durian] = [vendor('v1', 'Batik House', 'suspended'), vendor('v2', 'Durian King')];
    tables([], [outlet('o1', 'Ipoh', batik), outlet('o2', 'KL', durian)]);
    expect(await getActiveVendorWorkspace('user-1')).toBeNull();
    mocks.header = 'outlet:o2';
    expect(await getActiveVendorWorkspace('user-1')).toMatchObject({ vendorId: 'v2', outletId: 'o2' });
    mocks.header = 'outlet:o1';
    expect(await getActiveVendorWorkspace('user-1')).toBeNull();
  });
});

it('names a shop with its outlet', () => {
  expect(workspaceLabel({ vendorName: 'Batik House', outletName: 'Ipoh' })).toBe('Batik House, Ipoh');
  expect(workspaceLabel({ vendorName: 'Batik House', outletName: null })).toBe('Batik House');
});
