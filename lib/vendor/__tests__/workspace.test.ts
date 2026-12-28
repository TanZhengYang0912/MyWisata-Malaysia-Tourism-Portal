import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ from: vi.fn() }));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: () => ({ from: mocks.from }) }));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));

import { listVendorWorkspaces } from '../workspace';
import { pickWorkspace, readWorkspaceCookie, type VendorWorkspace } from '../workspace-key';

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

  it('throws when a read fails, instead of showing fewer shops', async () => {
    tables([], [], { message: 'down' });
    await expect(listVendorWorkspaces('user-1')).rejects.toThrow('down');
  });
});

describe('pickWorkspace', () => {
  const entry = (key: string, canEnter = true) => ({ key, canEnter }) as VendorWorkspace;
  const [ipoh, penang] = [entry('outlet:ipoh'), entry('outlet:penang')];

  it('uses the only entry without a choice, also after another one was removed', () => {
    expect(pickWorkspace([ipoh], null)).toBe(ipoh);
    expect(pickWorkspace([ipoh], 'outlet:penang')).toBe(ipoh);
  });

  it('never guesses between two, and ignores a key that is not in the list', () => {
    expect(pickWorkspace([ipoh, penang], null)).toBeNull();
    expect(pickWorkspace([ipoh, penang], 'outlet:somebody-elses')).toBeNull();
    expect(pickWorkspace([ipoh, penang], 'outlet:penang')).toBe(penang);
  });

  it('does not enter a shop that is closed to this person', () => {
    expect(pickWorkspace([ipoh, entry('outlet:penang', false)], 'outlet:penang')).toBeNull();
  });

  it('reads the choice from the page', () => {
    expect(readWorkspaceCookie('a=1; mw_workspace=outlet%3Aipoh; b=2')).toBe('outlet:ipoh');
    expect(readWorkspaceCookie('mw_workspaces=x')).toBeNull();
  });
});
