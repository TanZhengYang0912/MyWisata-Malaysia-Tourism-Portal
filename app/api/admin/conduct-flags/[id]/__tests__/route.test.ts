import { beforeEach, describe, expect, it, vi } from 'vitest';

const requireStaffPermission = vi.fn();
const createServiceClient = vi.fn();
const reviewAdminConductFlag = vi.fn();

vi.mock('@/lib/supabase/service', () => ({ createServiceClient }));
vi.mock('@/lib/staff-permissions/server', () => ({ requireStaffPermission }));
vi.mock('@/lib/moderation/admin-conduct', () => ({ reviewAdminConductFlag }));

const { PATCH } = await import('../route');

const FLAG_ID = '11111111-1111-4111-8111-111111111111';

function callRoute() {
  return PATCH(new Request(`http://localhost/api/admin/conduct-flags/${FLAG_ID}`, { method: 'PATCH' }), {
    params: Promise.resolve({ id: FLAG_ID }),
  });
}

describe('PATCH /api/admin/conduct-flags/[id]', () => {
  beforeEach(() => {
    requireStaffPermission.mockReset();
    createServiceClient.mockReset();
    reviewAdminConductFlag.mockReset();
    requireStaffPermission.mockResolvedValue({ db: {}, user: { id: 'admin-2' }, response: null });
    createServiceClient.mockReturnValue({});
    reviewAdminConductFlag.mockResolvedValue(true);
  });

  it('requires an authenticated user', async () => {
    requireStaffPermission.mockResolvedValue({ db: {}, user: null, response: new Response(null, { status: 401 }) });
    const response = await callRoute();
    expect(response.status).toBe(401);
  });

  it('requires admin.staff_conduct.manage permission', async () => {
    requireStaffPermission.mockResolvedValue({ db: {}, user: { id: 'u' }, response: new Response(null, { status: 403 }) });
    const response = await callRoute();
    expect(response.status).toBe(403);
  });

  it('404s when nothing open matched', async () => {
    reviewAdminConductFlag.mockResolvedValue(false);
    const response = await callRoute();
    expect(response.status).toBe(404);
  });

  it('marks the flag reviewed as the calling admin', async () => {
    const response = await callRoute();
    expect(response.status).toBe(200);
    expect(requireStaffPermission).toHaveBeenCalledWith('admin.staff_conduct.manage');
    expect(reviewAdminConductFlag).toHaveBeenCalledWith(expect.anything(), FLAG_ID, 'admin-2');
    await expect(response.json()).resolves.toMatchObject({ data: { id: FLAG_ID, status: 'reviewed' } });
  });
});
