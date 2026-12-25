import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ getUser: vi.fn(), from: vi.fn(), sign: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getUser: mocks.getUser } }) }));
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: () => ({ from: mocks.from, storage: { from: () => ({ createSignedUrl: mocks.sign }) } }),
}));
vi.mock('@/lib/staff-permissions/server', async (original) => ({
  ...(await original<typeof import('@/lib/staff-permissions/server')>()), hasStaffPermission: async () => false,
}));

const { GET } = await import('../route');

const TICKET = '11111111-1111-4111-8111-111111111111';
const GOOD = `${TICKET}/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.png`;
const get = (path: string) => GET(
  new Request(`http://localhost/api?path=${encodeURIComponent(path)}`), { params: Promise.resolve({ id: TICKET }) },
);

describe('GET /api/support/tickets/[id]/attachments', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } });
    // Every lookup finds a row, so only the path decides the answer.
    mocks.from.mockImplementation((table: string) => {
      const query = {
        select: () => query, eq: () => query,
        maybeSingle: async () => ({ data: table === 'support_tickets' ? { id: TICKET, user_id: 'user-1' } : { id: 'reply-1' }, error: null }),
      };
      return query;
    });
    mocks.sign.mockResolvedValue({ data: { signedUrl: 'https://signed.invalid/a' }, error: null });
  });

  it('refuses a path that leaves its folder', async () => {
    expect((await get(`${TICKET}/../../sample-files/x.jpg`)).status).toBe(404);
    expect(mocks.sign).not.toHaveBeenCalled();
  });

  it('signs a stored attachment', async () => {
    expect((await get(GOOD)).status).toBe(200);
    expect(mocks.sign).toHaveBeenCalledWith(GOOD, 300);
  });
});
