import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ getUser: vi.fn(), rpc: vi.fn(), serviceRpc: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(async () => ({ auth: { getUser: mocks.getUser }, rpc: mocks.rpc })) }));
vi.mock('@/lib/auth/staff-assurance', () => ({ requireStaffAssurance: vi.fn(async () => null) }));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: vi.fn(() => ({ rpc: mocks.serviceRpc })) }));

import { GET } from '../route';

const get = (query: string) => GET(new Request(`http://localhost/api/admin/reports/management?${query}`));
const PERIOD = 'from=2026-12-01&to=2026-12-28';

function allow(...keys: string[]) {
  mocks.rpc.mockImplementation(async (_name: string, args: { p_permission_key: string }) => ({ data: keys.includes(args.p_permission_key), error: null }));
}

describe('/api/admin/reports/management', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.getUser.mockResolvedValue({ data: { user: { id: '11111111-1111-4111-8111-111111111111' } }, error: null });
    mocks.serviceRpc.mockResolvedValue({ data: [], error: null });
    allow('admin.overview.read', 'admin.vendor.manage', 'admin.catalogue.review');
  });

  it('refuses people without the reports permission, whatever queues they review', async () => {
    allow('admin.vendor.manage', 'admin.catalogue.review');
    expect((await get(`report=ai&${PERIOD}`)).status).toBe(403);
    mocks.getUser.mockResolvedValue({ data: { user: null }, error: null });
    expect((await get(`report=ai&${PERIOD}`)).status).toBe(401);
    expect(mocks.serviceRpc).not.toHaveBeenCalled();
  });

  it('needs the queue permission behind each figure', async () => {
    allow('admin.overview.read');
    for (const report of ['funnel', 'turnaround', 'reasons']) expect((await get(`report=${report}&${PERIOD}`)).status).toBe(403);
    expect(mocks.serviceRpc).not.toHaveBeenCalled();
    expect((await get(`report=ai&${PERIOD}`)).status).toBe(200);
  });

  it('leaves out the queue this person may not review', async () => {
    allow('admin.overview.read', 'admin.catalogue.review');
    expect((await get(`report=funnel&${PERIOD}`)).status).toBe(403);
    const response = await get(`report=turnaround&${PERIOD}`);
    expect(mocks.serviceRpc).toHaveBeenCalledWith('get_review_turnaround_report', {
      p_from: '2026-12-01', p_to: '2026-12-28', p_vendor_queue: false, p_catalogue_queue: true,
    });
    expect((await response.json()).data.queues).toEqual({ vendor: false, catalogue: true });
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  });

  it('refuses an unknown report and an invalid period before reading anything', async () => {
    for (const query of [PERIOD, `report=orders&${PERIOD}`, 'report=ai&from=2026-12-28&to=2026-12-01', 'report=ai&from=2025-01-01&to=2026-12-28', 'report=ai&from=2026-12-01']) {
      expect((await get(query)).status).toBe(422);
    }
    expect(mocks.serviceRpc).not.toHaveBeenCalled();
  });

  it('reports a failed calculation instead of an empty report', async () => {
    mocks.serviceRpc.mockResolvedValue({ data: null, error: { message: 'timeout' } });
    expect((await get(`report=reasons&${PERIOD}`)).status).toBe(500);
  });
});
