import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({ createServerClient: vi.fn(), signOut: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@supabase/ssr', () => ({ createServerClient: mocks.createServerClient }));
vi.mock('@/lib/auth/staff-assurance', () => ({ staffAssurance: async () => ({ required: true, verified: true }) }));

import { updateSession } from '../proxy';
import { STAFF_IDLE_MS } from '@/lib/auth/staff-idle';

function request(path: string, { activeAt, method = 'GET', dest = 'document' }: { activeAt?: number; method?: string; dest?: string } = {}) {
  const headers = new Headers({ 'sec-fetch-dest': dest });
  if (activeAt !== undefined) headers.set('cookie', `staff_active_at=${activeAt}`);
  return new NextRequest(new Request(`https://mylawatan.example${path}`, { method, headers }));
}
const activeCookie = (response: Response) => response.headers.getSetCookie().find(value => value.startsWith('staff_active_at='));

describe('staff idle sign-out in the proxy', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.signOut.mockResolvedValue({ error: null });
    mocks.createServerClient.mockReturnValue({
      auth: { getClaims: async () => ({ data: { claims: { sub: 'staff-1', aal: 'aal2' } } }), signOut: mocks.signOut },
      rpc: async () => ({ data: null, error: null }),
    });
  });

  it('lets a recently active staff member through and refreshes on a full page load', async () => {
    const response = await updateSession(request('/admin/withdrawals', { activeAt: Date.now() - 60_000 }));
    expect(response.status).toBe(200);
    expect(mocks.signOut).not.toHaveBeenCalled();
    expect(Number(activeCookie(response)?.split(/[=;]/)[1])).toBeGreaterThan(Date.now() - 5_000);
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
});
