import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireStaffPermission: vi.fn(),
  from: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock('@/lib/staff-permissions/server', () => ({
  requireStaffPermission: mocks.requireStaffPermission,
}));
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: vi.fn(() => ({
    from: mocks.from,
    rpc: mocks.rpc,
  })),
}));

import { GET } from '../route';

describe('GET /api/admin/withdrawals', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireStaffPermission.mockResolvedValue({ response: null });
    const rows = [
      {
        id: 'w-1',
        user_id: 'u-1',
        amount: 100,
        status: 'pending',
        requires_dual_approval: false,
        approval_cycle: 1,
        created_at: '2026-12-14T10:00:00.000Z',
        updated_at: '2026-12-14T10:00:00.000Z',
        users: { full_name: 'Alice', email: 'alice@example.com' },
        withdrawal_approvals: [],
        withdrawal_risk_assessments: { risk_level: 'low', overridden_at: null },
      },
    ];
    const queryChain = {
      eq: vi.fn().mockReturnThis(),
      in: vi.fn().mockReturnThis(),
      or: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      range: vi.fn().mockResolvedValue({ data: rows, count: 1500, error: null }),
    };
    mocks.from.mockReturnValue({
      select: vi.fn(() => queryChain),
    });
    mocks.rpc.mockResolvedValue({
      data: {
        totalMatching: 1500,
        totalAmountSen: 2500000,
        highRiskCount: 12,
        overdueCount: 4,
      },
      error: null,
    });
  });

  it('uses get_admin_withdrawal_list_summary instead of capping summary aggregation at 1000 rows', async () => {
    const response = await GET(new Request('http://localhost/api/admin/withdrawals?page=1&pageSize=15&status=review'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith('get_admin_withdrawal_list_summary', {
      p_status: 'review',
      p_risk: null,
      p_search: null,
    });
    expect(body.data.summary).toEqual({
      totalMatching: 1500,
      totalAmountSen: 2500000,
      highRiskCount: 12,
      overdueCount: 4,
    });
  });

  it('fails closed instead of serving partial summary counts when summary RPC fails', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: 'rpc down' } });

    const response = await GET(new Request('http://localhost/api/admin/withdrawals?page=1&pageSize=15'));

    expect(response.status).toBe(503);
  });
});
