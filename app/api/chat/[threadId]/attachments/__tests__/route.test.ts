import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(), userFrom: vi.fn(), userSign: vi.fn(), serviceFrom: vi.fn(), serviceSign: vi.fn(), accessible: vi.fn(),
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: mocks.getUser }, from: mocks.userFrom, storage: { from: () => ({ createSignedUrl: mocks.userSign }) },
  }),
}));
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: () => ({ from: mocks.serviceFrom, storage: { from: () => ({ createSignedUrl: mocks.serviceSign }) } }),
}));
vi.mock('@/lib/chat/authorization', () => ({ accessibleChatThreadIds: mocks.accessible }));

const { GET } = await import('../route');

const THREAD = '11111111-1111-4111-8111-111111111111';
const GOOD = `${THREAD}/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.pdf`;

/** Every lookup finds a row, so only the path decides the answer. */
function table(name: string) {
  const row = name === 'chat_threads'
    ? { id: THREAD, customer_id: 'user-1', outlet_id: 'outlet-1', vendor_id: 'vendor-1' }
    : { id: 'message-1' };
  const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: row, error: null }) };
  return query;
}

const get = (path: string) => GET(
  new Request(`http://localhost/api/chat/${THREAD}/attachments?path=${encodeURIComponent(path)}`),
  { params: Promise.resolve({ threadId: THREAD }) },
);

describe('GET /api/chat/[threadId]/attachments', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } });
    mocks.userFrom.mockImplementation(table);
    mocks.serviceFrom.mockImplementation(table);
    mocks.accessible.mockResolvedValue(new Set([THREAD]));
    mocks.userSign.mockResolvedValue({ data: { signedUrl: 'https://signed.invalid/a' }, error: null });
    mocks.serviceSign.mockResolvedValue({ data: { signedUrl: 'https://signed.invalid/service' }, error: null });
  });

  it('refuses a path that leaves its folder', async () => {
    const response = await get(`${THREAD}/../../sample-files/x.jpg`);
    expect(response.status).toBe(404);
    expect(mocks.userSign).not.toHaveBeenCalled();
    expect(mocks.serviceSign).not.toHaveBeenCalled();
  });

  it('signs a stored attachment with the signed-in user\'s own client', async () => {
    const response = await get(GOOD);
    expect(response.status).toBe(200);
    expect((await response.json()).data.signedUrl).toBe('https://signed.invalid/a');
    expect(mocks.userSign).toHaveBeenCalledWith(GOOD, 300);
    expect(mocks.userFrom).toHaveBeenCalledWith('chat_messages');
    expect(mocks.serviceFrom).not.toHaveBeenCalled();
    expect(mocks.serviceSign).not.toHaveBeenCalled();
  });
});
