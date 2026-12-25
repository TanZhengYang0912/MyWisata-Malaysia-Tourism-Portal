import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(), status: vi.fn(), upload: vi.fn(), insert: vi.fn(), isSuperAdmin: vi.fn(), accessible: vi.fn(),
}));
const THREAD = '11111111-1111-4111-8111-111111111111';

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => {
    const query = {
      select: () => query, eq: () => query,
      maybeSingle: async () => ({ data: { id: THREAD, customer_id: 'customer-1', outlet_id: 'outlet-1', vendor_id: null }, error: null }),
    };
    return { auth: { getUser: mocks.getUser }, from: () => query };
  },
}));
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: () => ({
    from: (table: string) => {
      const row = { id: 'm1', thread_id: THREAD, sender_id: 'x', body: '', created_at: '2026-01-01', attachment_url: 'p', reply_to_message_id: null };
      const query = {
        select: () => query, eq: () => query, update: () => query,
        insert: (value: unknown) => { mocks.insert(value); return query; },
        single: async () => ({ data: row, error: null }),
        maybeSingle: async () => (table === 'outlets' ? mocks.status() : { data: null, error: null }),
      };
      return query;
    },
    storage: { from: () => ({ upload: mocks.upload, remove: vi.fn(), createSignedUrl: async () => ({ data: { signedUrl: 's' }, error: null }) }) },
  }),
}));
vi.mock('@/lib/chat/authorization', () => ({ accessibleChatThreadIds: mocks.accessible }));
vi.mock('@/lib/affiliate/admin-guard', () => ({ isSuperAdmin: mocks.isSuperAdmin }));
vi.mock('@/lib/chat/moderation', () => ({ maskChatBody: async (body: string) => ({ clean: body }) }));
vi.mock('@/lib/chat/notify', () => ({ notifyNewChatMessage: vi.fn() }));

const { POST } = await import('../route');

async function send(userId: string) {
  mocks.getUser.mockResolvedValue({ data: { user: { id: userId } } });
  const form = new FormData();
  form.set('file', new File([new Uint8Array([0xff, 0xd8, 0xff])], 'a.jpg', { type: 'image/jpeg' }));
  const response = await POST(new Request('http://localhost/api', { method: 'POST', body: form }), { params: Promise.resolve({ threadId: THREAD }) });
  return { status: response.status, body: await response.json() };
}
const vendorStatus = (status: string | null) => mocks.status.mockResolvedValue({ data: status ? { vendors: { status } } : null, error: null });

describe('POST /api/chat/[threadId]/attachments by vendor status', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.upload.mockResolvedValue({ error: null });
    mocks.isSuperAdmin.mockResolvedValue(false);
    mocks.accessible.mockResolvedValue(new Set([THREAD]));
  });

  it('refuses the owner of a suspended vendor before anything is stored', async () => {
    vendorStatus('suspended');
    expect(await send('owner-1')).toMatchObject({
      status: 403, body: { error: { code: 'VENDOR_SUSPENDED', message: 'This vendor account is suspended and cannot send messages.' } },
    });
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it('refuses the vendor side of a vendor that is not approved', async () => {
    vendorStatus('pending');
    expect(await send('owner-1')).toMatchObject({ status: 403, body: { error: { code: 'INVALID_STATE', message: 'Vendor is not approved' } } });
    expect(mocks.upload).not.toHaveBeenCalled();
  });

  it('refuses when the vendor status cannot be read', async () => {
    mocks.status.mockResolvedValue({ data: null, error: { message: 'down' } });
    expect((await send('owner-1')).status).toBe(403);
    expect(mocks.upload).not.toHaveBeenCalled();
  });

  it.each([['customer-1', false], ['admin-1', true]])('lets %s write to a suspended vendor\'s chat', async (userId, superAdmin) => {
    vendorStatus('suspended');
    mocks.isSuperAdmin.mockResolvedValue(superAdmin);
    expect((await send(userId)).status).toBe(201);
    expect(mocks.insert).toHaveBeenCalledOnce();
  });

  it('lets the owner of an approved vendor write', async () => {
    vendorStatus('approved');
    expect((await send('owner-1')).status).toBe(201);
  });
});
