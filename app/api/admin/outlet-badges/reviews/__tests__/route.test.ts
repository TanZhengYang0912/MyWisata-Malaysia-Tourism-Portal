import { beforeEach, describe, expect, it, vi } from 'vitest';

const OUTLET_ID = 'c64a457a-d4a7-4432-91b8-c9786683283e';
const VERSION = '2026-12-28T10:20:51.490036+00:00';
const mocks = vi.hoisted(() => ({ denied: false, rpc: vi.fn(), serviceRpc: vi.fn(), emit: vi.fn(), revalidate: vi.fn() }));

vi.mock('@/lib/staff-permissions/server', () => ({
  requireStaffPermission: vi.fn(async () => (mocks.denied ? { response: new Response('{}', { status: 403 }) } : { user: { id: 'admin-1' }, db: { rpc: mocks.rpc } })),
}));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: () => ({ rpc: mocks.serviceRpc }) }));
vi.mock('@/lib/cache/revalidate-catalogue', () => ({ revalidatePublicCatalogue: mocks.revalidate }));
vi.mock('@/lib/email/events', () => ({ scheduleEmailDelivery: vi.fn() }));
vi.mock('@/lib/vendor-notifications/emit', () => ({ emitVendorNotification: mocks.emit }));

const route = await import('../route');
const post = (body: unknown) => route.POST(new Request('http://localhost/x', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
const approve = { outletId: OUTLET_ID, action: 'approve', expectedVersion: VERSION };
const reject = { ...approve, action: 'reject', note: 'The photos do not show this', reasonCategory: 'inaccurate_information' };
const receipt = (status: string) => ({ data: { outletId: OUTLET_ID, outletName: 'Kopi Lane', vendorId: 'v1', status, version: VERSION }, error: null });

describe('outlet badge review API', () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.denied = false; mocks.emit.mockResolvedValue({}); });

  it('is for catalogue reviewers only', async () => {
    mocks.denied = true;
    expect((await route.GET(new Request('http://localhost/x'))).status).toBe(403);
    expect((await post(approve)).status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('pages the queue', async () => {
    mocks.serviceRpc.mockResolvedValue({ data: { items: [], total: 11 }, error: null });
    const response = await route.GET(new Request('http://localhost/x?page=2'));
    expect((await response.json()).data).toEqual({ items: [], total: 11, totalPages: 2, pageSize: 10 });
    expect(mocks.serviceRpc).toHaveBeenCalledWith('list_outlet_badge_queue', { p_page: 2, p_page_size: 10 });
    expect((await route.GET(new Request('http://localhost/x?page=0'))).status).toBe(422);
  });

  it('decides as the signed-in reviewer, refreshes customer pages and tells the owner', async () => {
    mocks.rpc.mockResolvedValue(receipt('approved'));
    expect((await post(approve)).status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith('review_outlet_badges', { p_outlet_id: OUTLET_ID, p_expected_version: VERSION, p_action: 'approve', p_note: null, p_reason_category: null });
    expect(mocks.revalidate).toHaveBeenCalledOnce();
    expect(mocks.emit).toHaveBeenCalledWith(expect.objectContaining({ audience: 'owner', type: 'vendor_listing_approve', metadata: expect.objectContaining({ entityType: 'outlet_badges', entityName: 'Kopi Lane' }) }));

    mocks.rpc.mockResolvedValue(receipt('rejected'));
    expect((await post(reject)).status).toBe(200);
    expect(mocks.emit).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'vendor_listing_reject', metadata: expect.objectContaining({ note: reject.note, reasonCategory: 'inaccurate_information' }) }));
  });

  it('keeps the saved decision when the notice fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mocks.rpc.mockResolvedValue(receipt('approved'));
    mocks.emit.mockRejectedValue(new Error('down'));
    expect((await post(approve)).status).toBe(200);
  });

  it('needs a category and ten characters to reject', async () => {
    expect((await post({ ...reject, note: '123456789' })).status).toBe(422);
    expect((await post({ ...reject, reasonCategory: undefined })).status).toBe(422);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it.each([
    ['outlet_badges_changed', 409, 'REVIEW_CONFLICT'],
    ['outlet_badges_not_pending', 409, 'REVIEW_CONFLICT'],
    ['self_dealing', 403, 'SELF_DEALING'],
    ['catalogue_review_permission_required', 403, 'FORBIDDEN'],
    ['outlet_badges_not_found', 404, 'NOT_FOUND'],
  ])('answers %s with %i %s and tells nobody', async (message, status, code) => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message } });
    const response = await post(approve);
    expect(response.status).toBe(status);
    expect((await response.json()).error.code).toBe(code);
    expect(mocks.emit).not.toHaveBeenCalled();
  });
});
