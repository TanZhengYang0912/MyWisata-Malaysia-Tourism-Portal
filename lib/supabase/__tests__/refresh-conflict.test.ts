import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const jar = vi.hoisted(() => new Map<string, string>());
vi.mock('next/headers', () => ({
  cookies: async () => ({
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    set: (name: string, value: string) => { if (value) jar.set(name, value); else jar.delete(name); },
  }),
}));

import { createClient } from '../server';
import { createAuthAwareFetch } from '../auth-fetch';

const URL_BASE = 'https://ref.supabase.co';
const COOKIE = 'sb-ref-auth-token';
const jwt = (exp: number) => ['{"alg":"HS256","typ":"JWT"}', JSON.stringify({ sub: 'u1', exp }), 'sig'].map((part) => Buffer.from(part).toString('base64url')).join('.');
const session = (expiresAt: number, refresh: string) => ({ access_token: jwt(expiresAt), refresh_token: refresh, expires_at: expiresAt, expires_in: 3600, token_type: 'bearer', user: { id: 'u1' } });
const conflict = () => new Response(JSON.stringify({ code: 'conflict', msg: 'Too many concurrent token refresh requests on the same session or refresh token' }), { status: 409, headers: { 'Content-Type': 'application/json' } });

describe('two requests refreshing one session at the same time', () => {
  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', URL_BASE);
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon');
    jar.clear();
    jar.set(COOKIE, 'base64-' + Buffer.from(JSON.stringify(session(Math.floor(Date.now() / 1000) - 60, 'old'))).toString('base64url'));
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it('keeps the loser signed in and retries', async () => {
    const next = session(Math.floor(Date.now() / 1000) + 3600, 'new');
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(conflict())
      .mockImplementation(async () => new Response(JSON.stringify(next), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);

    const { data } = await (await createClient()).auth.getSession();

    expect(data.session?.refresh_token).toBe('new');
    expect(jar.has(COOKIE)).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('leaves a conflict from any other request unchanged', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => conflict()));
    const wrapped = createAuthAwareFetch(URL_BASE);

    expect((await wrapped(`${URL_BASE}/auth/v1/signup`)).status).toBe(409);
    expect((await wrapped(`${URL_BASE}/rest/v1/orders`)).status).toBe(409);
    expect((await wrapped(`${URL_BASE}/auth/v1/token?grant_type=refresh_token`)).status).toBe(503);
  });
});
