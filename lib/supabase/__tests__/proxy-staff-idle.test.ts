import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({ createServerClient: vi.fn(), signOut: vi.fn(), serviceRpc: vi.fn(), verified: true }));
vi.mock('server-only', () => ({}));
vi.mock('@supabase/ssr', () => ({ createServerClient: mocks.createServerClient }));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: () => ({ rpc: mocks.serviceRpc }) }));
vi.mock('@/lib/auth/staff-assurance', () => ({ staffAssurance: async () => ({ required: true, verified: mocks.verified }) }));

import { updateSession } from '../proxy';
import { issueStaffActiveValue, parseStaffActiveCookie, parseStaffActiveTimestamp, STAFF_IDLE_MS } from '@/lib/auth/staff-idle';

function request(path: string, { activeAt, serverTouchAt = activeAt, rawCookie, method = 'GET', dest = 'document' }: { activeAt?: number; serverTouchAt?: number; rawCookie?: string; method?: string; dest?: string } = {}) {
  const headers = new Headers({ 'sec-fetch-dest': dest });
  if (rawCookie !== undefined) headers.set('cookie', `staff_active_at=${rawCookie}`);
  else if (activeAt !== undefined) headers.set('cookie', `staff_active_at=${issueStaffActiveValue(activeAt, process.env, serverTouchAt)}`);
  return new NextRequest(new Request(`https://mylawatan.example${path}`, { method, headers }));
}
const activeCookie = (response: Response) => response.headers.getSetCookie().find(value => value.startsWith('staff_active_at='));

describe('staff idle sign-out in the proxy', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.verified = true;
    process.env.STAFF_LOGIN_PRIME_SECRET = 'z'.repeat(40);
    mocks.signOut.mockResolvedValue({ error: null });
    mocks.serviceRpc.mockResolvedValue({ data: null, error: null });
    mocks.createServerClient.mockReturnValue({
      auth: { getClaims: async () => ({ data: { claims: { sub: 'staff-1', session_id: 'session-1', aal: 'aal2' } } }), signOut: mocks.signOut },
      rpc: async () => ({ data: null, error: null }),
    });
  });

  it('lets a recently active staff member through and refreshes on a full page load', async () => {
    const response = await updateSession(request('/admin/withdrawals', { activeAt: Date.now() - 60_000 }));
    expect(response.status).toBe(200);
    expect(mocks.signOut).not.toHaveBeenCalled();
    const value = activeCookie(response)?.split(/[=;]/)[1];
    expect(parseStaffActiveTimestamp(value)).toBeGreaterThan(Date.now() - 5_000);
  });

  it('rejects an unsigned or tampered staff_active_at cookie', async () => {
    const response = await updateSession(request('/admin/withdrawals', { rawCookie: String(Date.now()) }));
    expect(mocks.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe('https://mylawatan.example/staff-login?next=%2Fadmin%2Fwithdrawals&reason=idle');
  });

  it('signs out after 15 minutes without input and sends pages to staff sign-in', async () => {
    const response = await updateSession(request('/admin/withdrawals', { activeAt: Date.now() - STAFF_IDLE_MS - 1_000 }));
    expect(mocks.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe('https://mylawatan.example/staff-login?next=%2Fadmin%2Fwithdrawals&reason=idle');
  });

  it('treats a missing activity record as idle and answers APIs with 401', async () => {
    const response = await updateSession(request('/api/admin/withdrawals', { dest: 'empty' }));
    expect(mocks.signOut).toHaveBeenCalled();
    expect(response.status).toBe(401);
    expect((await response.json()).error.code).toBe('STAFF_IDLE_TIMEOUT');
  });

  it('refreshes on the activity call but not on background API polling', async () => {
    const activeAt = Date.now() - 60_000;
    const ping = await updateSession(request('/api/admin/activity', { activeAt, method: 'POST', dest: 'empty' }));
    expect(activeCookie(ping)).toBeDefined();
    const poll = await updateSession(request('/api/admin/withdrawals', { activeAt, dest: 'empty' }));
    expect(poll.status).toBe(200);
    expect(activeCookie(poll)).toBeUndefined();
  });

  it('applies idle timeout to /api/staff routes and blocks AAL1 sessions on /staff and /api/staff', async () => {
    const staleApi = await updateSession(request('/api/staff/jit', { activeAt: Date.now() - STAFF_IDLE_MS - 1_000, dest: 'empty' }));
    expect(staleApi.status).toBe(401);
    expect((await staleApi.json()).error.code).toBe('STAFF_IDLE_TIMEOUT');

    mocks.createServerClient.mockReturnValueOnce({
      auth: { getClaims: async () => ({ data: { claims: { sub: 'staff-1', aal: 'aal1' } } }), signOut: mocks.signOut },
      rpc: async () => ({ data: null, error: null }),
    });
    const aal1StaffApi = await updateSession(request('/api/staff/jit', { activeAt: Date.now() - 1_000, dest: 'empty' }));
    expect(aal1StaffApi.status).toBe(403);
    expect((await aal1StaffApi.json()).error.code).toBe('MFA_REQUIRED');

    mocks.createServerClient.mockReturnValueOnce({
      auth: { getClaims: async () => ({ data: { claims: { sub: 'staff-1', aal: 'aal1' } } }), signOut: mocks.signOut },
      rpc: async () => ({ data: null, error: null }),
    });
    const aal1StaffPage = await updateSession(request('/staff', { activeAt: Date.now() - 1_000 }));
    expect(aal1StaffPage.status).toBe(307);
    expect(aal1StaffPage.headers.get('location')).toContain('/staff-login');
  });

  it('preserves last server touch during rapid <60s navigations and fails closed on activity ping DB errors', async () => {
    const now = Date.now();
    const rapid = await updateSession(request('/admin/orders', { activeAt: now - 10_000, serverTouchAt: now - 20_000 }));
    expect(rapid.status).toBe(200);
    expect(mocks.serviceRpc).not.toHaveBeenCalled();
    const rapidParsed = parseStaffActiveCookie(activeCookie(rapid)?.split(/[=;]/)[1]);
    expect(rapidParsed?.serverTouchAt).toBe(Math.trunc(now - 20_000));

    const due = await updateSession(request('/admin/kyc', { activeAt: now - 10_000, serverTouchAt: now - 65_000 }));
    expect(due.status).toBe(200);
    expect(mocks.serviceRpc).toHaveBeenCalledWith('touch_staff_session_activity', {
      p_user_id: 'staff-1',
      p_session_id: 'session-1',
    });
    const dueParsed = parseStaffActiveCookie(activeCookie(due)?.split(/[=;]/)[1]);
    expect(dueParsed?.serverTouchAt).toBeGreaterThanOrEqual(now - 5_000);

    mocks.serviceRpc.mockResolvedValueOnce({ data: null, error: { message: 'db failed' } });
    const failedPing = await updateSession(request('/api/admin/activity', { activeAt: now - 10_000, method: 'POST', dest: 'empty' }));
    expect(failedPing.status).toBe(503);
  });

  it('gives the idle reason when the database record expires just before the cookie', async () => {
    mocks.verified = false;
    // The database is touched at most once a minute, so it can be up to a minute older than the cookie.
    const nearlyIdle = await updateSession(request('/admin/orders', { activeAt: Date.now() - STAFF_IDLE_MS + 30_000 }));
    expect(nearlyIdle.headers.get('location')).toBe('https://mylawatan.example/staff-login?next=%2Fadmin%2Forders&reason=idle');
    const recentlyActive = await updateSession(request('/admin/orders', { activeAt: Date.now() - 60_000 }));
    expect(recentlyActive.headers.get('location')).toBe('https://mylawatan.example/staff-login?next=%2Fadmin%2Forders');
  });
});
