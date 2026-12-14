import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
// These fixtures represent an already verified staff session; this suite focuses
// on the affiliate role check itself.
vi.mock('@/lib/auth/staff-assurance', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth/staff-assurance')>()),
  requireStaffAssurance: vi.fn(async () => null),
}));
import { isSuperAdmin } from '../admin-guard';

const claims = (value: { sub: string; aal: string }) => ({ getClaims: async () => ({ data: { claims: value }, error: null }) });
const verified = claims({ sub: 'actor', aal: 'aal2' });
function mockFrom(roles: string[], error: unknown = null) {
  return (table: string) => {
    let roleMatched = roles.includes('super_admin');
    const builder: Record<string, unknown> = {
      select: vi.fn(() => builder),
      eq: vi.fn((col: string, val: unknown) => {
        if (table === 'user_roles' && col === 'roles.name') roleMatched = roles.includes(String(val));
        return builder;
      }),
      in: vi.fn(() => builder),
      is: vi.fn(() => builder),
      limit: vi.fn(() => builder),
      maybeSingle: vi.fn(async () => ({
        data: table === 'users'
          ? { id: 'actor', status: 'active' }
          : !error && roleMatched
            ? { role_id: 'role-super', vendor_id: null, outlet_id: null }
            : null,
        error,
      })),
    };
    return builder;
  };
}
const superAdminRoles = mockFrom(['super_admin']);

describe('general administration guard', () => {
  it.each([
    [['approver'], false], [['admin'], false], [['customer'], false], [[], false],
    [['super_admin'], true], [['approver', 'super_admin'], true],
  ] as [string[], boolean][])('roles %j have authority %s', async (roles, allowed) => {
    const db = { auth: verified, from: mockFrom(roles) } as unknown as SupabaseClient;
    expect(await isSuperAdmin(db, 'actor')).toBe(allowed);
  });

  it('fails closed even if a failed role lookup carries partial data', async () => {
    const db = { auth: verified, from: mockFrom(['super_admin'], { message: 'lookup failed' }) } as unknown as SupabaseClient;
    expect(await isSuperAdmin(db, 'actor')).toBe(false);
  });

  it('denies a super admin whose own session has no authenticator code yet', async () => {
    const db = { auth: claims({ sub: 'actor', aal: 'aal1' }), from: superAdminRoles } as unknown as SupabaseClient;
    expect(await isSuperAdmin(db, 'actor')).toBe(false);
  });

  it('still answers role questions about another user', async () => {
    const db = { auth: claims({ sub: 'someone-else', aal: 'aal1' }), from: superAdminRoles } as unknown as SupabaseClient;
    expect(await isSuperAdmin(db, 'actor')).toBe(true);
  });

  it('fails closed when the session cannot be verified', async () => {
    const db = { auth: { getClaims: async () => ({ data: null, error: { message: 'bad token' } }) }, from: superAdminRoles } as unknown as SupabaseClient;
    expect(await isSuperAdmin(db, 'actor')).toBe(false);
  });
});
