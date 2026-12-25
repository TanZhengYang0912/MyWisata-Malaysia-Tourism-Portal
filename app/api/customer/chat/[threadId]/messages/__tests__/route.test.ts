import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ getUser: vi.fn(), userFrom: vi.fn(), serviceFrom: vi.fn(), notify: vi.fn(), snapshot: vi.fn() }));

vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getUser: mocks.getUser }, from: mocks.userFrom }) }));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: () => ({ from: mocks.serviceFrom }) }));
vi.mock('@/lib/chat/moderation', () => ({ maskChatBody: vi.fn(async (text: string) => ({ clean: text })) }));
vi.mock('@/lib/chat/context', () => ({ buildProductContextSnapshot: mocks.snapshot }));
vi.mock('@/lib/chat/notify', () => ({ notifyNewChatMessage: mocks.notify }));

import { POST } from '../route';

const USER_ID = 'user-1';
const thread = { id: 'thread-1', customer_id: USER_ID, outlet_id: 'outlet-1', vendor_id: 'vendor-1' };

type Result = { data: unknown; error: unknown };
type Builder = Record<string, ReturnType<typeof vi.fn>>;

function query(result: Result) {
  const builder: Builder = {};
  for (const method of ['select', 'eq', 'limit', 'insert', 'update']) builder[method] = vi.fn(() => builder);
  builder.maybeSingle = vi.fn(async () => result);
  builder.single = vi.fn(async () => result);
  builder.then = vi.fn((resolve: (value: Result) => unknown) => Promise.resolve(result).then(resolve));
  return builder;
}

const post = () => POST(
  new Request('http://localhost/api/customer/chat/thread-1/messages', { method: 'POST', body: JSON.stringify({ body: 'Hello' }) }),
  { params: Promise.resolve({ threadId: 'thread-1' }) },
);

describe('POST /api/customer/chat/[threadId]/messages', () => {
  let rows: Record<string, Result>;
  let reads: Record<string, Builder>;
  let messageInsert: Builder;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getUser.mockResolvedValue({ data: { user: { id: USER_ID } } });
    rows = { chat_threads: { data: thread, error: null } };
    reads = {};
    mocks.userFrom.mockImplementation((table: string) => (reads[table] = query(rows[table] ?? { data: null, error: null })));
    messageInsert = query({ data: { id: 'message-1', created_at: '2026-12-25T00:00:00Z' }, error: null });
    // The service client writes the message; the private reads must not reach it.
    mocks.serviceFrom.mockImplementation((table: string) => {
      if (table === 'chat_messages') return messageInsert;
      if (table === 'chat_threads') return { update: () => query({ data: null, error: null }) };
      throw new Error(`Unexpected service table ${table}`);
    });
  });

  it('reads the thread and the affiliation with the customer’s own client', async () => {
    expect((await post()).status).toBe(201);

    expect(mocks.userFrom.mock.calls.map(([table]) => table)).toEqual(['chat_threads', 'vendors', 'user_roles', 'outlet_managers']);
    expect(reads.chat_threads.eq.mock.calls).toEqual([['id', 'thread-1'], ['customer_id', USER_ID]]);
    expect(messageInsert.insert).toHaveBeenCalledWith(expect.objectContaining({ thread_id: 'thread-1', sender_id: USER_ID, body: 'Hello' }));
  });

  // Each filter names the caller, so the policies always return the caller's own membership row.
  it.each([
    ['owner', 'vendors', { id: 'vendor-1' }, [['id', 'vendor-1'], ['owner_id', USER_ID]]],
    ['team member', 'user_roles', { user_id: USER_ID }, [['user_id', USER_ID], ['vendor_id', 'vendor-1']]],
    ['outlet manager', 'outlet_managers', { user_id: USER_ID }, [['user_id', USER_ID], ['outlet_id', 'outlet-1']]],
  ])('refuses the vendor’s own %s', async (_role, table, data, filters) => {
    rows[table] = { data, error: null };

    const response = await post();

    expect(response.status).toBe(403);
    expect((await response.json()).error.code).toBe('SELF_CHAT_FORBIDDEN');
    expect(reads[table].eq.mock.calls).toEqual(filters);
    expect(mocks.serviceFrom).not.toHaveBeenCalled();
  });

  it('answers 404 when the thread is not the caller’s', async () => {
    rows.chat_threads = { data: null, error: null };

    expect((await post()).status).toBe(404);
    expect(mocks.serviceFrom).not.toHaveBeenCalled();
  });

  it.each(['chat_threads', 'vendors', 'user_roles', 'outlet_managers'])('answers 500 and sends nothing when the %s read fails', async (table) => {
    rows[table] = { data: null, error: { message: 'read failed' } };

    expect((await post()).status).toBe(500);
    expect(mocks.serviceFrom).not.toHaveBeenCalled();
  });
});
