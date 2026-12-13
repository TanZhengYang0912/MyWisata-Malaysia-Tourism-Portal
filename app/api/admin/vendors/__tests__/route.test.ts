import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireStaffPermission: vi.fn(),
  createServiceClient: vi.fn(),
  rpc: vi.fn(),
  recommendationsLimit: vi.fn(),
}));

vi.mock('@/lib/staff-permissions/server', () => ({ requireStaffPermission: mocks.requireStaffPermission }));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: mocks.createServiceClient }));

import { GET } from '../route';

function resolvedBuilder(result: Record<string, unknown>) {
  const builder = {
    eq: vi.fn(),
    order: vi.fn(),
    limit: mocks.recommendationsLimit,
    then: (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve),
  };
  builder.eq.mockReturnValue(builder);
  builder.order.mockReturnValue(builder);
  mocks.recommendationsLimit.mockReturnValue(builder);
  return builder;
}

describe('GET /api/admin/vendors', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireStaffPermission.mockResolvedValue({ db: {}, user: { id: 'staff-1' }, response: null });
    mocks.rpc.mockResolvedValue({
      data: {
        vendors: [{ id: 'vendor-1', name: 'Cafe', users: { full_name: 'Owner', email: 'owner@example.com' } }],
        total: 1,
        page: 1,
        pageSize: 10,
        counts: { all: 1, pending: 1, approved: 1, welcomed: 1, rejected: 1, suspended: 1 },
      },
      error: null,
    });
    mocks.createServiceClient.mockReturnValue({
      rpc: mocks.rpc,
      from: vi.fn((table: string) => {
        if (table !== 'vendor_recommendations') throw new Error(`Unexpected table ${table}`);
        return {
          select: vi.fn(() => resolvedBuilder({ data: [{ id: 'rec-1', vendor_name: 'Recommended Cafe' }], error: null })),
        };
      }),
    });
  });

  it('denies before constructing a service-role client', async () => {
    const forbidden = new Response(null, { status: 403 });
    mocks.requireStaffPermission.mockResolvedValue({ db: {}, user: null, response: forbidden });

    const response = await GET(new Request('http://localhost/api/admin/vendors'));

    expect(response.status).toBe(403);
    expect(mocks.requireStaffPermission).toHaveBeenCalledWith('admin.vendor.manage');
    expect(mocks.createServiceClient).not.toHaveBeenCalled();
  });

  it('delegates filtering, kyc/state joins, counts, and pagination to list_admin_vendors and bounds recommendations', async () => {
    const response = await GET(new Request('http://localhost/api/admin/vendors?page=2&filter=all&state=Penang&kyc=approved&search=Cafe'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith('list_admin_vendors', {
      p_page: 2,
      p_page_size: 10,
      p_filter: 'all',
      p_state: 'Penang',
      p_kyc: 'approved',
      p_search: 'Cafe',
    });
    expect(mocks.recommendationsLimit).toHaveBeenCalledWith(100);
    expect(body.data).toMatchObject({
      total: 1,
      page: 1,
      pageSize: 10,
      vendors: [{ id: 'vendor-1', name: 'Cafe' }],
      approvedRecommendations: [{ id: 'rec-1', vendor_name: 'Recommended Cafe' }],
      counts: { all: 1, pending: 1, approved: 1, welcomed: 1, rejected: 1, suspended: 1 },
    });
  });

  it('skips recommendation loading when refresh=1', async () => {
    const response = await GET(new Request('http://localhost/api/admin/vendors?refresh=1'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(mocks.recommendationsLimit).not.toHaveBeenCalled();
    expect(body.data.approvedRecommendations).toBeUndefined();
  });

  it('rejects invalid filters before constructing a service-role client', async () => {
    const response = await GET(new Request('http://localhost/api/admin/vendors?filter=unknown'));

    expect(response.status).toBe(422);
    expect(mocks.createServiceClient).not.toHaveBeenCalled();
  });
});
