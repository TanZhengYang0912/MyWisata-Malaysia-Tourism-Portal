import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ authorizeVendor: vi.fn(), notify: vi.fn(), userReads: [] as string[], writes: [] as string[] }));
vi.mock('@/lib/vendor-authorization', () => ({ authorizeVendor: mocks.authorizeVendor }));
vi.mock('@/lib/chat/moderation', () => ({ maskChatBody: vi.fn(async (body: string) => ({ clean: body })) }));
vi.mock('@/lib/chat/notify', () => ({ notifyNewChatMessage: mocks.notify }));

import { POST } from '../route';

const THREAD = '4197969f-d0ea-41c2-ac23-9bf666289453';
const REPLY = '5197969f-d0ea-41c2-ac23-9bf666289453';
type Result = { data: unknown; error: { message: string } | null };
let rows: Record<string, Result>;

function query(result: Result) {
  const builder: Record<string, unknown> = {};
  for (const method of ['select', 'eq', 'in']) builder[method] = () => builder;
  builder.maybeSingle = builder.single = async () => result;
  builder.then = (resolve: (value: Result) => unknown) => Promise.resolve(result).then(resolve);
  return builder;
}

function send(body: Record<string, unknown> = {}) {
  return POST(new Request('http://localhost', { method: 'POST', body: JSON.stringify({ threadId: THREAD, body: 'Hello', ...body }) }), { params: Promise.resolve({ vendorId: 'vendor-1' }) });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.userReads = [];
  mocks.writes = [];
  rows = {
    chat_threads: { data: { id: THREAD, outlet_id: 'outlet-1', customer_id: 'customer-1' }, error: null },
    outlets: { data: { id: 'outlet-1' }, error: null },
    chat_messages: { data: { id: REPLY }, error: null },
  };
  const write = (table: string) => { mocks.writes.push(table); return query({ data: { id: 'message-1' }, error: null }); };
  mocks.authorizeVendor.mockResolvedValue({ ok: true, access: {
    userId: 'owner-1', outletIds: ['outlet-1'],
    authDb: { from: (table: string) => { mocks.userReads.push(table); return query(rows[table]); } },
    serviceDb: { from: (table: string) => ({ insert: () => write(table), update: () => write(table) }) },
  } });
});

describe('POST vendor inbox reply', () => {
  it('checks the thread, outlet and reply target as the user, and writes on the server', async () => {
    expect((await send({ replyToId: REPLY }))?.status).toBe(201);
    expect(mocks.userReads).toEqual(['chat_threads', 'outlets', 'chat_messages']);
    expect(mocks.writes).toEqual(['chat_messages', 'chat_threads', 'chat_threads']);
    expect(mocks.authorizeVendor).toHaveBeenCalledWith('vendor-1', undefined, undefined);
  });

  it.each([
    ['a thread the user cannot read', 'chat_threads', { data: null, error: null }, 404],
    ['an outlet outside the vendor', 'outlets', { data: null, error: null }, 403],
    ['a reply target in another thread', 'chat_messages', { data: null, error: null }, 404],
    ['a failed reply target read', 'chat_messages', { data: null, error: { message: 'unavailable' } }, 500],
  ])('sends nothing for %s', async (_name, table, result, status) => {
    rows[table] = result;
    expect((await send({ replyToId: REPLY }))?.status).toBe(status);
    expect(mocks.writes).toEqual([]);
    expect(mocks.notify).not.toHaveBeenCalled();
  });
});
