import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ authorize: vi.fn(), rpc: vi.fn(), clean: vi.fn() }));
vi.mock('@/lib/vendor-authorization', () => ({ authorizeVendor: mocks.authorize }));
vi.mock('@/lib/moderation/clean', () => ({ cleanUserContent: mocks.clean }));

import { GET, POST } from '../route';

const context = { params: Promise.resolve({ vendorId: 'vendor-1' }) };
const post = (body: unknown = { body: 'We have fixed the problem now.' }) => POST(new Request('http://localhost/x', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }), context);

describe('shop suspension appeal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authorize.mockResolvedValue({ ok: true, access: { userId: 'owner-1', serviceDb: { rpc: mocks.rpc } } });
    mocks.clean.mockImplementation(async (body: string) => ({ display: body }));
    mocks.rpc.mockResolvedValue({ data: { id: 'ticket-1', created: true }, error: null });
  });

  it('lets only the owner in, also of an event shop, while it is suspended', async () => {
    mocks.authorize.mockResolvedValue({ ok: false, response: new Response(null, { status: 403 }) });
    expect((await GET(new Request('http://localhost/x'), context)).status).toBe(403);
    expect((await post()).status).toBe(403);
    expect(mocks.authorize).toHaveBeenCalledWith('vendor-1', ['vendor_owner'], expect.objectContaining({ allowEventVendor: true, allowSuspended: true }));
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('creates one appeal, and returns the open one the second time', async () => {
    expect((await post()).status).toBe(201);
    expect(mocks.rpc).toHaveBeenCalledWith('create_vendor_suspension_appeal', expect.objectContaining({ p_user_id: 'owner-1', p_vendor_id: 'vendor-1', p_body: 'We have fixed the problem now.' }));
    mocks.rpc.mockResolvedValue({ data: { id: 'ticket-1', created: false }, error: null });
    const again = await post();
    expect(again.status).toBe(200);
    expect((await again.json()).data).toEqual({ id: 'ticket-1', created: false });
  });

  it('stores the cleaned text and refuses what is too short after cleaning', async () => {
    mocks.clean.mockResolvedValue({ display: '***' });
    expect((await post()).status).toBe(422);
    expect((await post({ body: 'short' })).status).toBe(422);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('answers 409 for a shop that is not suspended', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: 'vendor_not_suspended' } });
    expect((await post()).status).toBe(409);
    mocks.rpc.mockResolvedValue({ data: null, error: null });
    expect((await GET(new Request('http://localhost/x'), context)).status).toBe(409);
  });

  it('shows the reason and the deadline', async () => {
    const suspension = { reason: 'Unsafe food', suspendedAt: '2027-01-01T02:00:00Z', deadline: '2027-01-06T02:00:00Z', ticketId: null };
    mocks.rpc.mockResolvedValue({ data: suspension, error: null });
    expect((await (await GET(new Request('http://localhost/x'), context)).json()).data).toEqual(suspension);
  });
});
