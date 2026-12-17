import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ getUser: vi.fn(), rpc: vi.fn() }));

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({ auth: { getUser: mocks.getUser }, rpc: mocks.rpc })),
}));
// The database function checks the caller's staff permission; never use the service role.
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: () => { throw new Error('service role must not be used'); } }));

import { GET } from '../route';

const get = (query = '') => GET(new Request(`http://localhost/api/admin/dashboard/platform-sales${query}`));

describe('admin platform sales API', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'staff-1' } } });
    mocks.rpc.mockResolvedValue({ data: { range: '12m', totalSales: 10, totalOrders: 1, activeVendors: 1, growth: { sales: null, orders: null, activeVendors: null }, buckets: [] }, error: null });
  });

  it('requires sign-in', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null } });
    expect((await get()).status).toBe(401);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('defaults to 12 months and reads through the caller-checked function', async () => {
    const response = await get();
    expect(response.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith('get_admin_platform_sales', { p_range: '12m' });
    expect((await response.json()).data.totalSales).toBe(10);
  });

  it.each(['30d', '7d'])('passes the %s range', async (range) => {
    await get(`?range=${range}`);
    expect(mocks.rpc).toHaveBeenCalledWith('get_admin_platform_sales', { p_range: range });
  });

  it('rejects an unknown range before any database call', async () => {
    expect((await get('?range=5y')).status).toBe(422);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('maps the permission error to 403 and anything else to 503', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: 'platform_sales_permission_required' } });
    expect((await get()).status).toBe(403);
    mocks.rpc.mockResolvedValue({ data: null, error: { message: 'connection reset' } });
    expect((await get()).status).toBe(503);
  });
});
