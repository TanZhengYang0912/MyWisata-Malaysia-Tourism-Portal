import { describe, expect, it, vi, beforeEach } from 'vitest';

const createServiceClient = vi.fn();
vi.mock('@/lib/supabase/service', () => ({ createServiceClient }));

const requireStaffPermission = vi.fn();
vi.mock('@/lib/staff-permissions/server', () => ({ requireStaffPermission }));

const acceptAttribution = vi.fn();
vi.mock('@/lib/affiliate/clearing', () => ({ acceptAttribution }));

const { POST } = await import('../route');

const ATTRIBUTION_ID = '11111111-1111-4111-8111-111111111111';

function serviceWithAttribution(result: { data: unknown; error: unknown }) {
  const chain = { select: () => chain, eq: () => chain, maybeSingle: async () => result };
  return { from: vi.fn(() => chain) };
}

function ownedBy(userId: string) {
  return { data: { id: ATTRIBUTION_ID, affiliate_clicks: { affiliate_links: { user_id: userId } } }, error: null };
}

function request() {
  return new Request(`http://localhost/api/admin/affiliate/attributions/${ATTRIBUTION_ID}/accept`, { method: 'POST' });
}

function call() {
  return POST(request(), { params: Promise.resolve({ id: ATTRIBUTION_ID }) });
}

describe('POST /api/admin/affiliate/attributions/[id]/accept', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requireStaffPermission.mockResolvedValue({ db: {}, user: { id: 'admin-1' }, response: null });
    createServiceClient.mockReturnValue(serviceWithAttribution(ownedBy('affiliate-1')));
  });

  it('requires sign-in', async () => {
    requireStaffPermission.mockResolvedValue({ db: {}, user: null, response: new Response(null, { status: 401 }) });
    const response = await call();
    expect(response.status).toBe(401);
    expect(acceptAttribution).not.toHaveBeenCalled();
  });

  it('rejects a caller without admin.affiliate.manage', async () => {
    requireStaffPermission.mockResolvedValue({ db: {}, user: { id: 'u' }, response: new Response(null, { status: 403 }) });
    const response = await call();
    expect(response.status).toBe(403);
    expect(acceptAttribution).not.toHaveBeenCalled();
  });

  it('accepts a pending attribution and returns the outcome', async () => {
    acceptAttribution.mockResolvedValue({ outcome: 'confirmed', amountRM: 1.65 });

    const response = await call();
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data).toEqual({ outcome: 'confirmed', amountRM: 1.65 });
    expect(acceptAttribution).toHaveBeenCalledWith(expect.anything(), ATTRIBUTION_ID);
  });

  it('returns a safe uncertain-result message and Request ID for internal errors', async () => {
    acceptAttribution.mockResolvedValue({ outcome: 'error', error: 'permission denied: internal schema secret' });

    const response = await call();
    const body = await response.json();
    expect(response.status).toBe(503);
    expect(body.error.message).toMatch(/refresh/i);
    expect(body.error.requestId).toBeTruthy();
    expect(JSON.stringify(body)).not.toContain('internal schema secret');
  });

  it('returns 200 for a skipped outcome (e.g. already resolved) rather than an error', async () => {
    acceptAttribution.mockResolvedValue({ outcome: 'skipped', error: 'Already confirmed' });

    const response = await call();
    expect(response.status).toBe(200);
  });

  it('prevents manual acceptance while a guest commission review is pending', async () => {
    acceptAttribution.mockResolvedValue({ outcome: 'review_required', error: 'Resolve the guest commission review first' });
    expect((await call()).status).toBe(409);
  });

  it('returns an actionable conflict while the order still needs operational review', async () => {
    acceptAttribution.mockResolvedValue({ outcome: 'order_review_required', reason: 'pickup_unconfirmed' });

    const response = await call();
    const body = await response.json();

    expect(response.status).toBe(409);
    expect(body.error.message).toMatch(/order/i);
    expect(JSON.stringify(body)).not.toMatch(/database|SQLSTATE|exception/i);
  });

  it('refuses staff accepting their own commission without clearing it', async () => {
    createServiceClient.mockReturnValue(serviceWithAttribution(ownedBy('admin-1')));

    const response = await call();

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: 'SELF_DEALING', message: 'You cannot review your own commission. Ask another authorised admin to do it.' },
    });
    expect(acceptAttribution).not.toHaveBeenCalled();
  });

  it.each([
    ['timeout', { data: null, error: { message: 'timeout' } }],
    ['missing click or link owner', { data: { id: ATTRIBUTION_ID, affiliate_clicks: null }, error: null }],
  ])('logs why the owner lookup failed: %s', async (reason, result) => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    createServiceClient.mockReturnValue(serviceWithAttribution(result));

    await call();

    expect(consoleError).toHaveBeenCalledWith('[commission-accept] owner lookup failed', ATTRIBUTION_ID, reason);
    consoleError.mockRestore();
  });

  it.each([
    ['the lookup fails', { data: null, error: { message: 'timeout' } }],
    ['the click is missing', { data: { id: ATTRIBUTION_ID, affiliate_clicks: null }, error: null }],
    ['the link is missing', { data: { id: ATTRIBUTION_ID, affiliate_clicks: { affiliate_links: null } }, error: null }],
  ])('does not clear when %s', async (_case, result) => {
    createServiceClient.mockReturnValue(serviceWithAttribution(result));

    const response = await call();

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({ error: { code: 'CLEARING_RESULT_UNCERTAIN' } });
    expect(acceptAttribution).not.toHaveBeenCalled();
  });
});
