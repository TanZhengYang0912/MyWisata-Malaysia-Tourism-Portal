import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  assurance: vi.fn(),
  from: vi.fn(),
}));

vi.mock('@/lib/auth/staff-assurance', () => ({
  requireStaffAssurance: mocks.assurance,
}));

const { isRecommendationRewardAdmin } = await import('../admin-guard');

function query(data: unknown, error: unknown = null) {
  const builder: Record<string, unknown> = {};
  for (const method of ['select', 'eq', 'is', 'in', 'limit']) {
    builder[method] = vi.fn(() => builder);
  }
  builder.maybeSingle = vi.fn(async () => ({ data, error }));
  return builder;
}

describe('isRecommendationRewardAdmin', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.assurance.mockResolvedValue(null);
  });

  it('requires active user status and unscoped global admin or super_admin role', async () => {
    const userRolesBuilder = query({ role_id: 'role-1', vendor_id: null, outlet_id: null });
    mocks.from.mockImplementation((table: string) =>
      table === 'users' ? query({ id: 'u1', status: 'active' }) : userRolesBuilder,
    );

    await expect(isRecommendationRewardAdmin({ from: mocks.from } as unknown as SupabaseClient, 'u1')).resolves.toBe(true);
    expect(userRolesBuilder.is).toHaveBeenCalledWith('vendor_id', null);
    expect(userRolesBuilder.is).toHaveBeenCalledWith('outlet_id', null);
  });

  it('rejects suspended users even if global role exists', async () => {
    mocks.from.mockImplementation((table: string) =>
      table === 'users' ? query({ id: 'u1', status: 'suspended' }) : query({ role_id: 'role-1' }),
    );
    await expect(isRecommendationRewardAdmin({ from: mocks.from } as unknown as SupabaseClient, 'u1')).resolves.toBe(false);
  });
});
