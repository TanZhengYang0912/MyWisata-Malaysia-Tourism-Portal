import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ getUser: vi.fn(), list: vi.fn(), set: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getUser: mocks.getUser } }) }));
vi.mock('@/lib/vendor/workspace', () => ({ listVendorWorkspaces: mocks.list }));
vi.mock('next/headers', () => ({ cookies: async () => ({ set: mocks.set }) }));

import { POST } from '../route';

const choose = (key: string) => POST(new Request('http://localhost/x', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key }) }));

describe('choosing a shop', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } });
    mocks.list.mockResolvedValue([{ key: 'outlet:ipoh', canEnter: true }, { key: 'outlet:penang', canEnter: false }]);
  });

  it('remembers one of their own until the browser closes', async () => {
    expect((await choose('outlet:ipoh')).status).toBe(200);
    expect(mocks.list).toHaveBeenCalledWith('user-1');
    const [name, value, options] = mocks.set.mock.calls[0];
    expect([name, value]).toEqual(['mw_workspace', 'outlet:ipoh']);
    expect(options).toMatchObject({ sameSite: 'lax', path: '/' });
    expect(options).not.toHaveProperty('maxAge');
  });

  it.each([['outlet:somebody-elses', 404], ['outlet:penang', 403]])('refuses %s', async (key, status) => {
    expect((await choose(key)).status).toBe(status);
    expect(mocks.set).not.toHaveBeenCalled();
  });

  it('needs a signed-in person', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null } });
    expect((await choose('outlet:ipoh')).status).toBe(401);
    expect(mocks.set).not.toHaveBeenCalled();
  });
});
