import { beforeEach, describe, expect, it, vi } from 'vitest';

const requireStaffPermission = vi.fn();
const getAdminConductFlags = vi.fn();

vi.mock('@/lib/staff-permissions/server', () => ({ requireStaffPermission }));
vi.mock('@/lib/moderation/admin-conduct', () => ({ getAdminConductFlags }));

const { GET } = await import('../route');

describe('GET /api/admin/conduct-flags', () => {
  beforeEach(() => {
    requireStaffPermission.mockReset();
    getAdminConductFlags.mockReset();
    requireStaffPermission.mockResolvedValue({ db: {}, user: { id: 'admin-1' }, response: null });
    getAdminConductFlags.mockResolvedValue([]);
  });

  it('requires an authenticated user', async () => {
    requireStaffPermission.mockResolvedValue({ db: {}, user: null, response: new Response(null, { status: 401 }) });
    const response = await GET();
    expect(response.status).toBe(401);
  });

  it('requires admin.staff_conduct.manage permission — approver alone is not enough', async () => {
    requireStaffPermission.mockResolvedValue({ db: {}, user: { id: 'approver-1' }, response: new Response(null, { status: 403 }) });
    const response = await GET();
    expect(response.status).toBe(403);
  });

  it('returns the flag list for an authorized staff member', async () => {
    getAdminConductFlags.mockResolvedValue([{ id: 'flag-1' }]);
    const response = await GET();
    expect(response.status).toBe(200);
    expect(requireStaffPermission).toHaveBeenCalledWith('admin.staff_conduct.manage');
    await expect(response.json()).resolves.toMatchObject({ data: [{ id: 'flag-1' }] });
  });
});
