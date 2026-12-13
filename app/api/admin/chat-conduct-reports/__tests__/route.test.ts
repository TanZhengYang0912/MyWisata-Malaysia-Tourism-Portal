import { beforeEach, describe, expect, it, vi } from 'vitest';

const requireStaffPermission = vi.fn();
const createServiceClient = vi.fn();
const getChatConductReports = vi.fn();

vi.mock('@/lib/staff-permissions/server', () => ({ requireStaffPermission }));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient }));
vi.mock('@/lib/moderation/chat-conduct-reports', () => ({ getChatConductReports }));

const { GET } = await import('../route');

describe('GET /api/admin/chat-conduct-reports', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requireStaffPermission.mockResolvedValue({ db: {}, user: { id: 'admin-1' }, response: null });
    createServiceClient.mockReturnValue({ service: true });
    getChatConductReports.mockResolvedValue([{ id: 'r1' }]);
  });

  it('denies callers without admin.staff_conduct.manage', async () => {
    requireStaffPermission.mockResolvedValue({ db: {}, user: { id: 'u1' }, response: new Response(null, { status: 403 }) });
    const response = await GET();
    expect(response.status).toBe(403);
    expect(createServiceClient).not.toHaveBeenCalled();
  });

  it('returns conduct reports for authorized staff', async () => {
    const response = await GET();
    expect(response.status).toBe(200);
    expect(requireStaffPermission).toHaveBeenCalledWith('admin.staff_conduct.manage');
    expect(getChatConductReports).toHaveBeenCalledWith({ service: true });
  });
});
