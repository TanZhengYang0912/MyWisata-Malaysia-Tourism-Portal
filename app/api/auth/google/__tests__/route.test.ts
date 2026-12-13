import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ signInWithOAuth: vi.fn(), verifyHumanChallenge: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(async () => ({ auth: { signInWithOAuth: mocks.signInWithOAuth } })) }));
vi.mock('@/lib/auth/human-verification', () => ({ verifyHumanChallenge: mocks.verifyHumanChallenge }));

import { POST } from '../route';

function request(body: unknown) {
  return new Request('https://mylawatan.example/api/auth/google', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
}

describe('POST /api/auth/google', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', '');
    mocks.verifyHumanChallenge.mockResolvedValue({ ok: true });
    mocks.signInWithOAuth.mockResolvedValue({ data: { url: 'https://project.supabase.co/auth/v1/authorize?provider=google' }, error: null });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('refuses a request without a captcha token before contacting Cloudflare or Supabase', async () => {
    const response = await POST(request({ action: 'login', next: '/customer' }));
    expect(response.status).toBe(422);
    expect(mocks.verifyHumanChallenge).not.toHaveBeenCalled();
    expect(mocks.signInWithOAuth).not.toHaveBeenCalled();
  });

  it('refuses a token issued for a page that does not offer Google sign-in', async () => {
    const response = await POST(request({ captchaToken: 'proof', action: 'phone_send', next: '/customer' }));
    expect(response.status).toBe(422);
    expect(mocks.signInWithOAuth).not.toHaveBeenCalled();
  });

  it('does not start Google sign-in when the captcha check fails', async () => {
    mocks.verifyHumanChallenge.mockResolvedValue({ ok: false, code: 'HUMAN_VERIFICATION_FAILED', status: 403 });
    const response = await POST(request({ captchaToken: 'bad-proof', action: 'login', next: '/customer' }));
    expect(response.status).toBe(403);
    expect((await response.json()).error.code).toBe('HUMAN_VERIFICATION_FAILED');
    expect(mocks.verifyHumanChallenge).toHaveBeenCalledWith('bad-proof', 'login');
    expect(mocks.signInWithOAuth).not.toHaveBeenCalled();
  });

  it('starts Google sign-in on the server after a passed check and returns its URL', async () => {
    const response = await POST(request({ captchaToken: 'proof', action: 'invitation_auth', next: '/staff-invitations/abc' }));
    expect(response.status).toBe(200);
    expect((await response.json()).data.url).toBe('https://project.supabase.co/auth/v1/authorize?provider=google');
    expect(mocks.signInWithOAuth).toHaveBeenCalledWith({
      provider: 'google',
      options: {
        redirectTo: 'https://mylawatan.example/auth/callback?next=%2Fstaff-invitations%2Fabc',
        skipBrowserRedirect: true,
      },
    });
  });

  it('replaces an off-site return path with the default page', async () => {
    await POST(request({ captchaToken: 'proof', action: 'login', next: '//evil.example' }));
    expect(mocks.signInWithOAuth.mock.calls[0][0].options.redirectTo)
      .toBe('https://mylawatan.example/auth/callback?next=%2Fcustomer%2Fexplore');
  });

  it('reports a failure when Supabase cannot start the flow', async () => {
    mocks.signInWithOAuth.mockResolvedValue({ data: { url: null }, error: { message: 'provider disabled' } });
    const response = await POST(request({ captchaToken: 'proof', action: 'login', next: '/customer' }));
    expect(response.status).toBe(502);
  });

  it('pins the OAuth callback origin to NEXT_PUBLIC_SITE_URL when configured', async () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://mylawatan.my');
    const response = await POST(request({ captchaToken: 'proof', action: 'login', next: '/customer' }));
    expect(response.status).toBe(200);
    expect(mocks.signInWithOAuth.mock.calls[0][0].options.redirectTo)
      .toBe('https://mylawatan.my/auth/callback?next=%2Fcustomer');
  });
});
