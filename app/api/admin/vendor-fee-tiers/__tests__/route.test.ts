import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireStaffPermission: vi.fn(),
  isSuperAdmin: vi.fn(),
  serviceRpc: vi.fn(),
}));

vi.mock('@/lib/staff-permissions/server', () => ({
  requireStaffPermission: mocks.requireStaffPermission,
}));
vi.mock('@/lib/affiliate/admin-guard', () => ({
  isSuperAdmin: mocks.isSuperAdmin,
}));
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: () => ({ rpc: mocks.serviceRpc }),
}));

import { PUT } from '../route';

const validBody = {
  tiers: [
    { rank: 1, name: 'Standard', feeType: 'percent', percentRate: 0.08, fixedPerItemSen: null, minSalesSen: 0 },
    { rank: 2, name: 'Silver', feeType: 'percent', percentRate: 0.06, fixedPerItemSen: null, minSalesSen: 100_000 },
    { rank: 3, name: 'Gold', feeType: 'fixed', percentRate: null, fixedPerItemSen: 200, minSalesSen: 500_000 },
  ],
  eventDefaultPerItemSen: 150,
  campaignFees: [{ id: '11111111-1111-4111-8111-111111111111', perItemSen: 100 }],
  reason: 'Quarterly vendor platform fee review update',
};

describe('PUT /api/admin/vendor-fee-tiers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireStaffPermission.mockResolvedValue({ db: {}, user: { id: 'admin-1' }, response: null });
    mocks.isSuperAdmin.mockResolvedValue(true);
  });

  it('commits fee tier changes and audit atomically via save_vendor_platform_fee_settings RPC', async () => {
    mocks.serviceRpc.mockResolvedValue({ data: { saved: true }, error: null });
    const response = await PUT(new Request('http://localhost/api/admin/vendor-fee-tiers', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(validBody),
    }));

    expect(response.status).toBe(200);
    expect(mocks.serviceRpc).toHaveBeenCalledWith('save_vendor_platform_fee_settings', expect.objectContaining({
      p_actor_id: 'admin-1',
      p_event_default_sen: 150,
      p_reason: validBody.reason,
    }));
  });

  it('fails closed with 500 when the atomic fee settings RPC fails', async () => {
    mocks.serviceRpc.mockResolvedValue({ data: null, error: { message: 'audit_logs insert failed' } });
    const response = await PUT(new Request('http://localhost/api/admin/vendor-fee-tiers', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(validBody),
    }));

    expect(response.status).toBe(500);
  });
});
