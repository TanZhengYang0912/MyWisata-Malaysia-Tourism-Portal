import { describe, expect, it, vi, beforeEach } from 'vitest';

const createServiceClient = vi.fn();
vi.mock('@/lib/supabase/service', () => ({ createServiceClient }));

const requireStaffPermission = vi.fn();
vi.mock('@/lib/staff-permissions/server', () => ({ requireStaffPermission }));

const resolveGuestCommissionReview = vi.fn();
vi.mock('@/lib/affiliate/clearing', () => ({ resolveGuestCommissionReview }));

const { POST } = await import('../route');
const ATTRIBUTION_ID = '11111111-1111-4111-8111-111111111111';

function serviceWithAttribution(result: { data: unknown; error: unknown }) {
  const chain = { select: () => chain, eq: () => chain, maybeSingle: async () => result };
  return { from: vi.fn(() => chain) };
}

function ownedBy(userId: string) {
  return { data: { id: ATTRIBUTION_ID, affiliate_clicks: { affiliate_links: { user_id: userId } } }, error: null };
}

function request(body: unknown = { action: 'release', version: 1 }) {
  return new Request(`http://localhost/api/admin/affiliate/attributions/${ATTRIBUTION_ID}/guest-review`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
}

function call(body?: unknown) {
  return POST(request(body), { params: Promise.resolve({ id: ATTRIBUTION_ID }) });
}

describe('POST /api/admin/affiliate/attributions/[id]/guest-review', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requireStaffPermission.mockResolvedValue({ db: {}, user: { id: 'admin-1' }, response: null });
    createServiceClient.mockReturnValue(serviceWithAttribution(ownedBy('affiliate-1')));
  });

  it('requires staff permission and validates a versioned decision', async () => {
    requireStaffPermission.mockResolvedValueOnce({ db: {}, user: { id: 'u' }, response: new Response(null, { status: 403 }) });
    expect((await call()).status).toBe(403);
    expect(resolveGuestCommissionReview).not.toHaveBeenCalled();
    expect((await call({ action: 'release', version: 0 })).status).toBe(422);
    expect(resolveGuestCommissionReview).not.toHaveBeenCalled();
  });

  it('passes the expected version and reports stale concurrent decisions', async () => {
    resolveGuestCommissionReview.mockResolvedValue({ outcome: 'stale' });
    const response = await call({ action: 'release', version: 3 });
    expect(response.status).toBe(409);
    expect(resolveGuestCommissionReview).toHaveBeenCalledWith(expect.anything(), ATTRIBUTION_ID, 3, 'release', 'admin-1');
  });

  it('returns the committed review decision', async () => {
    resolveGuestCommissionReview.mockResolvedValue({ outcome: 'resolved', decision: 'reject', version: 2 });
    const response = await call({ action: 'reject', version: 1 });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { id: ATTRIBUTION_ID, status: 'reject', version: 2 } });
  });

  it.each(['release', 'reject'])('refuses staff who %s their own commission without recording a decision', async (action) => {
    createServiceClient.mockReturnValue(serviceWithAttribution(ownedBy('admin-1')));

    const response = await call({ action, version: 1 });

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: 'SELF_DEALING', message: 'You cannot review your own commission. Ask another authorised admin to do it.' },
    });
    expect(resolveGuestCommissionReview).not.toHaveBeenCalled();
  });

  it.each([
    ['timeout', { data: null, error: { message: 'timeout' } }],
    ['missing click or link owner', { data: { id: ATTRIBUTION_ID, affiliate_clicks: null }, error: null }],
  ])('logs why the owner lookup failed: %s', async (reason, result) => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    createServiceClient.mockReturnValue(serviceWithAttribution(result));

    await call();

    expect(consoleError).toHaveBeenCalledWith('[guest-commission-review] owner lookup failed', ATTRIBUTION_ID, reason);
    consoleError.mockRestore();
  });

  it.each([
    ['the lookup fails', { data: null, error: { message: 'timeout' } }],
    ['the click is missing', { data: { id: ATTRIBUTION_ID, affiliate_clicks: null }, error: null }],
    ['the link is missing', { data: { id: ATTRIBUTION_ID, affiliate_clicks: { affiliate_links: null } }, error: null }],
  ])('records no decision when %s', async (_case, result) => {
    createServiceClient.mockReturnValue(serviceWithAttribution(result));

    const response = await call();

    expect(response.status).toBe(500);
    expect(resolveGuestCommissionReview).not.toHaveBeenCalled();
  });

  it('keeps the stale answer for an attribution that does not exist', async () => {
    createServiceClient.mockReturnValue(serviceWithAttribution({ data: null, error: null }));
    resolveGuestCommissionReview.mockResolvedValue({ outcome: 'stale' });

    expect((await call()).status).toBe(409);
  });
});
