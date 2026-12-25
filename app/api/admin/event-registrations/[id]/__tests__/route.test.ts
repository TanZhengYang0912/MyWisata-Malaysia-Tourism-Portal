import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ permission: vi.fn(), rpc: vi.fn(), mail: vi.fn(), revalidate: vi.fn(), load: vi.fn(), notify: vi.fn() }));
vi.mock('@/lib/staff-permissions/server', () => ({ requireStaffPermission: mocks.permission }));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: vi.fn() }));
vi.mock('@/lib/email/outbox', () => ({ processEmailOutbox: mocks.mail }));
vi.mock('@/lib/cache/revalidate-catalogue', () => ({ revalidatePublicCatalogue: mocks.revalidate }));
vi.mock('@/lib/vendor-notifications/event-registration', () => ({ loadOpenEventRegistrations: mocks.load, notifyEventRegistrationOutcome: mocks.notify }));
import { PATCH } from '../route';
const id = '11111111-1111-4111-8111-111111111111';
const expectedUpdatedAt = '2026-10-08T00:00:00Z';
const context = { params: Promise.resolve({ id }) };
const request = (body: unknown) => new Request('http://localhost/test', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
describe('confirmed event booth approval', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.permission.mockResolvedValue({ user: { id: 'admin' }, db: { rpc: mocks.rpc }, response: null });
    mocks.rpc.mockResolvedValue({ data: { notificationQueued: true }, error: null });
    mocks.load.mockResolvedValue([{ id }]);
  });
  it.each([['reject', 'rejected'], ['request_changes', 'changes_requested']])('tells the vendor why on %s', async (action, outcome) => {
    mocks.rpc.mockResolvedValue({ data: { notificationQueued: false }, error: null });
    expect((await PATCH(request({ action, note: 'Please send a clearer photo', expectedUpdatedAt }), context)).status).toBe(200);
    expect(mocks.notify).toHaveBeenCalledWith(undefined, [{ id }], outcome, 'Please send a clearer photo');
    expect(mocks.mail).toHaveBeenCalledWith(20);
  });
  it('passes the explicit confirmed booth and version to the protected RPC', async () => {
    expect((await PATCH(request({ action: 'approve', stallNumber: ' A12 ', expectedUpdatedAt }), context)).status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith('review_campaign_vendor_registration_with_stall', {
      p_registration_id: id, p_action: 'approve', p_note: null, p_expected_updated_at: expectedUpdatedAt, p_stall_number: 'A12',
    });
    expect(mocks.mail).toHaveBeenCalledWith(20);
  });
  it('returns safe capacity/booth errors and does not send mail for a rolled-back approval', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: 'event_stall_conflict secret-internal-id' } });
    const response = await PATCH(request({ action: 'approve', stallNumber: 'A12', expectedUpdatedAt }), context);
    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.error.code).toBe('STALL_CONFLICT');
    expect(JSON.stringify(body)).not.toContain('secret-internal-id');
    expect(mocks.mail).not.toHaveBeenCalled();
  });
  it('clears the public event list only when a stall is approved', async () => {
    mocks.mail.mockRejectedValueOnce(new Error('SMTP unavailable'));
    await PATCH(request({ action: 'approve', stallNumber: 'A12', expectedUpdatedAt }), context);
    expect(mocks.revalidate.mock.calls).toEqual([[{ promotions: true }]]);

    mocks.revalidate.mockClear();
    expect((await PATCH(request({ action: 'reject', note: 'Not a fit for this event', expectedUpdatedAt }), context)).status).toBe(200);
    mocks.rpc.mockResolvedValue({ data: null, error: { message: 'event_stall_conflict' } });
    await PATCH(request({ action: 'approve', stallNumber: 'A12', expectedUpdatedAt }), context);
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });
  it('answers 403 SELF_DEALING for a registration from the reviewer\'s own vendor', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: 'self_dealing' } });
    const response = await PATCH(request({ action: 'approve', stallNumber: 'A12', expectedUpdatedAt }), context);
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: 'SELF_DEALING', message: 'You cannot review or change items from a vendor you own or manage.' },
    });
    expect(mocks.mail).not.toHaveBeenCalled();
  });
});
