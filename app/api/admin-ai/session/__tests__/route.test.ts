import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireSuperAdmin: vi.fn(),
  createServiceClient: vi.fn(),
  eq: vi.fn(),
  maybeSingle: vi.fn(),
  order: vi.fn(),
}));

vi.mock('@/lib/entitlements/admin-guard', () => ({ requireAccessControlSuperAdmin: mocks.requireSuperAdmin }));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: mocks.createServiceClient }));

import { GET } from '../route';

const request = () => new Request('http://localhost/api/admin-ai/session?sessionKey=key-1');

describe('GET /api/admin-ai/session', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireSuperAdmin.mockResolvedValue({ db: {}, user: { id: 'admin-1' }, response: null });
    const chain = { select: () => chain, eq: mocks.eq, maybeSingle: mocks.maybeSingle, order: mocks.order };
    mocks.eq.mockReturnValue(chain);
    mocks.createServiceClient.mockReturnValue({ from: () => chain });
    mocks.maybeSingle.mockResolvedValue({ data: { id: 'session-1' } });
    mocks.order.mockResolvedValue({ data: [{ role: 'user', body: 'Hello', created_at: '2026-12-25T00:00:00Z' }], error: null });
  });

  it('refuses a caller who is not a super admin before reading', async () => {
    mocks.requireSuperAdmin.mockResolvedValue({ db: {}, user: { id: 'admin-1' }, response: new Response(null, { status: 403 }) });

    expect((await GET(request())).status).toBe(403);
    expect(mocks.createServiceClient).not.toHaveBeenCalled();
  });

  it('returns the super admin\'s own conversation', async () => {
    const response = await GET(request());

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ data: { messages: [{ role: 'user', text: 'Hello' }] } });
    expect(mocks.eq).toHaveBeenCalledWith('user_id', 'admin-1');
  });
});
