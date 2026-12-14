import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createServiceClient: vi.fn(),
  requireStaffPermission: vi.fn(),
  getAffiliateAdminStats: vi.fn(),
  getFinancialOperationsHealth: vi.fn(),
}));

vi.mock('@/lib/supabase/service', () => ({ createServiceClient: mocks.createServiceClient }));
vi.mock('@/lib/staff-permissions/server', () => ({ requireStaffPermission: mocks.requireStaffPermission }));
vi.mock('@/lib/affiliate/admin-stats', () => ({ getAffiliateAdminStats: mocks.getAffiliateAdminStats }));
vi.mock('@/lib/operations/queue-health', () => ({ getFinancialOperationsHealth: mocks.getFinancialOperationsHealth }));

import { GET } from '@/app/api/admin/affiliate/stats/route';

describe('admin affiliate stats route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.createServiceClient.mockReturnValue({ service: true });
    mocks.requireStaffPermission.mockResolvedValue({ db: {}, user: { id: 'admin-1' }, response: null });
    mocks.getAffiliateAdminStats.mockResolvedValue({ totals: { totalAffiliates: 1 } });
    mocks.getFinancialOperationsHealth.mockResolvedValue({ availability: 'partial' });
  });

  it('returns service statistics to an authenticated Super Admin', async () => {
    const response = await GET();
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(mocks.getAffiliateAdminStats).toHaveBeenCalledWith({ service: true });
    expect(body.data.totals.totalAffiliates).toBe(1);
  });

  it('returns unavailable instead of successful zero statistics when an aggregate fails', async () => {
    mocks.getAffiliateAdminStats.mockRejectedValue(new Error('database unavailable'));

    const response = await GET();
    const body = await response.json();

    expect(response.status).toBe(503);
    expect(body.error.code).toBe('UNAVAILABLE');
    expect(mocks.getFinancialOperationsHealth).not.toHaveBeenCalled();
  });
});
