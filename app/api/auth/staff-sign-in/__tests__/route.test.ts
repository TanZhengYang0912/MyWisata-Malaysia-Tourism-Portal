import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  cookie: undefined as string | undefined,
  set: vi.fn(), del: vi.fn(),
  reserve: vi.fn(), audit: vi.fn(), signIn: vi.fn(), signOut: vi.fn(), listFactors: vi.fn(), verify: vi.fn(), getClaims: vi.fn(), rpc: vi.fn(),
  verified: false,
  activityTouched: false,
}));
vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => (mocks.cookie ? { value: mocks.cookie } : undefined), set: mocks.set, delete: mocks.del }),
}));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: () => ({ rpc: mocks.audit }) }));
vi.mock('@/lib/checkout/guest-session', () => ({ reserveGuestRateLimit: mocks.reserve }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { signInWithPassword: mocks.signIn, signOut: mocks.signOut, mfa: { listFactors: mocks.listFactors, challengeAndVerify: mocks.verify }, getClaims: mocks.getClaims },
    rpc: mocks.rpc,
  }),
}));

import { issueStaffLoginGate, staffPasswordKey } from '@/lib/auth/staff-login-gate';
import { POST } from '../route';

function request(body: Record<string, unknown>) {
  return new Request('https://mylawatan.example/api/auth/staff-sign-in', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'admin@example.com', secret: 'MyPass123482913', captchaToken: 'proof', mode: 'sign_in', ...body }),
  });
}
const status = (value: { required: boolean; verified: boolean }) => ({ data: { ...value, passwordAuthenticated: true }, error: null });

describe('POST /api/auth/staff-sign-in', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.STAFF_LOGIN_PRIME_SECRET = 'z'.repeat(40);
    mocks.cookie = issueStaffLoginGate();
    mocks.reserve.mockResolvedValue(true);
    mocks.audit.mockResolvedValue({ data: null, error: null });
    mocks.signIn.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null });
    mocks.listFactors.mockResolvedValue({ data: { totp: [{ id: 'factor-1', status: 'verified' }] }, error: null });
    mocks.verify.mockResolvedValue({ error: null });
    mocks.verified = false;
    mocks.activityTouched = false;
    mocks.getClaims.mockResolvedValue({ data: { claims: { sub: 'user-1', session_id: 'session-1' } }, error: null });
    mocks.audit.mockImplementation(async (name: string) => {
      if (name === 'touch_staff_session_activity') mocks.activityTouched = true;
      return { data: null, error: null };
    });
    mocks.signIn.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null });
    mocks.listFactors.mockResolvedValue({ data: { totp: [{ id: 'factor-1', status: 'verified' }] }, error: null });
    mocks.verify.mockImplementation(async () => { mocks.verified = true; return { error: null }; });
    mocks.rpc.mockImplementation(async (name: string) => name === 'staff_passkey_status'
      ? status({ required: true, verified: mocks.verified && mocks.activityTouched })
      : { data: [{ role_name: 'approver' }], error: null });
  });

  it('fails the first attempt from a browser without checking anything and sets the gate cookie', async () => {
    mocks.cookie = undefined;
    const response = await POST(request({}));
    expect(response.status).toBe(401);
    expect((await response.json()).error.code).toBe('INVALID_CREDENTIALS');
    expect(mocks.signIn).not.toHaveBeenCalled();
    expect(mocks.verify).not.toHaveBeenCalled();
    expect(mocks.set).toHaveBeenCalledWith('staff_login_primed', expect.any(String), expect.objectContaining({ httpOnly: true, maxAge: 300 }));
  });

  it('signs in on the next attempt with the password and the trailing code, then clears the gate', async () => {
    const response = await POST(request({}));
    expect(response.status).toBe(200);
    expect((await response.json()).data.destination).toBe('/admin/withdrawals');
    // Supabase only ever sees the keyed password.
    expect(mocks.signIn).toHaveBeenCalledWith({ email: 'admin@example.com', password: staffPasswordKey('MyPass123'), options: { captchaToken: 'proof' } });
    expect(mocks.verify).toHaveBeenCalledWith({ factorId: 'factor-1', code: '482913' });
    expect(mocks.del).toHaveBeenCalled();
    expect(mocks.set).toHaveBeenCalledWith('staff_active_at', expect.stringMatching(/^\d+\.\d+\.[A-Za-z0-9_-]+$/), expect.objectContaining({ httpOnly: true, path: '/' }));
    expect(mocks.audit).toHaveBeenCalledWith('touch_staff_session_activity', {
      p_user_id: 'user-1',
      p_session_id: 'session-1',
    });
  });

  it('converts an account still holding the typed password, and that attempt still fails', async () => {
    mocks.signIn.mockResolvedValue({ data: { user: null }, error: { code: 'invalid_credentials' } });
    const response = await POST(request({}));
    expect(response.status).toBe(401);
    expect(mocks.audit).toHaveBeenCalledWith('staff_password_upgrade', {
      p_email: 'admin@example.com', p_password: 'MyPass123', p_new_password: staffPasswordKey('MyPass123'),
    });
    expect(mocks.verify).not.toHaveBeenCalled();
    expect(mocks.set).not.toHaveBeenCalledWith('staff_active_at', expect.anything(), expect.anything());
  });

  it('does not try the conversion for a failed captcha', async () => {
    mocks.signIn.mockResolvedValue({ data: { user: null }, error: { code: 'captcha_failed' } });
    await POST(request({}));
    expect(mocks.audit).not.toHaveBeenCalledWith('staff_password_upgrade', expect.anything());
  });

  it('keeps a requested staff page as the destination', async () => {
    const response = await POST(request({ next: '/admin/withdrawals/abc' }));
    expect((await response.json()).data.destination).toBe('/admin/withdrawals/abc');
  });

  it('rejects a secret without a 6-digit code before contacting Supabase', async () => {
    const response = await POST(request({ secret: 'MyPass123' }));
    expect(response.status).toBe(401);
    expect(mocks.signIn).not.toHaveBeenCalled();
  });

  it('signs out and gives the same error for a wrong code', async () => {
    mocks.verify.mockResolvedValue({ error: { message: 'Invalid TOTP code' } });
    const response = await POST(request({}));
    expect(response.status).toBe(401);
    expect((await response.json()).error.code).toBe('INVALID_CREDENTIALS');
    expect(mocks.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('gives the same error for a wrong password', async () => {
    mocks.signIn.mockResolvedValue({ data: { user: null }, error: { code: 'invalid_credentials' } });
    const response = await POST(request({}));
    expect(response.status).toBe(401);
    expect((await response.json()).error.code).toBe('INVALID_CREDENTIALS');
    expect(mocks.verify).not.toHaveBeenCalled();
  });

  it('reports a failed captcha separately so the user can redo it', async () => {
    mocks.signIn.mockResolvedValue({ data: { user: null }, error: { code: 'captcha_failed' } });
    const response = await POST(request({}));
    expect(response.status).toBe(403);
    expect((await response.json()).error.code).toBe('HUMAN_VERIFICATION_FAILED');
  });

  it('signs out a non-staff account with the generic error', async () => {
    mocks.rpc.mockResolvedValue(status({ required: false, verified: false }));
    const response = await POST(request({}));
    expect(response.status).toBe(401);
    expect(mocks.signOut).toHaveBeenCalled();
    expect(mocks.verify).not.toHaveBeenCalled();
  });

  it('refuses the session if the database does not see it as verified', async () => {
    mocks.rpc.mockResolvedValue(status({ required: true, verified: false }));
    const response = await POST(request({}));
    expect(response.status).toBe(401);
    expect(mocks.signOut).toHaveBeenCalled();
  });

  it('allows password-only setup only for accounts without an authenticator', async () => {
    mocks.listFactors.mockResolvedValue({ data: { totp: [] }, error: null });
    const setup = await POST(request({ mode: 'setup', secret: 'MyPass123', next: '/staff' }));
    expect(setup.status).toBe(200);
    expect((await setup.json()).data.destination).toBe('/auth/staff-mfa?next=%2Fstaff');
    expect(mocks.signIn).toHaveBeenCalledWith(expect.objectContaining({ password: staffPasswordKey('MyPass123') }));

    mocks.listFactors.mockResolvedValue({ data: { totp: [{ id: 'factor-1', status: 'verified' }] }, error: null });
    const enrolled = await POST(request({ mode: 'setup', secret: 'MyPass123' }));
    expect(enrolled.status).toBe(401);
    expect(mocks.signOut).toHaveBeenCalled();
  });

  it('caps real attempts per email before contacting Supabase', async () => {
    const ok = await POST(request({ email: 'Admin@Example.com' }));
    expect(ok.status).toBe(200);
    expect(mocks.reserve).toHaveBeenCalledWith('staff-sign-in:admin@example.com', 10, 900);

    mocks.reserve.mockResolvedValue(false);
    mocks.signIn.mockClear();
    const limited = await POST(request({}));
    expect(limited.status).toBe(429);
    expect((await limited.json()).error.code).toBe('RATE_LIMITED');
    expect(mocks.signIn).not.toHaveBeenCalled();
  });

  it('does not count the forced first failure', async () => {
    mocks.cookie = undefined;
    await POST(request({}));
    expect(mocks.reserve).not.toHaveBeenCalled();
  });

  const audited = () => mocks.audit.mock.calls.filter(([name]) => name === 'record_staff_sign_in').map(([, args]) => (args as { p_outcome: string }).p_outcome);

  it('records successful, failed, blocked and setup sign-ins in the audit log', async () => {
    await POST(request({}));
    expect(mocks.audit).toHaveBeenCalledWith('record_staff_sign_in', { p_email: 'admin@example.com', p_outcome: 'success' });

    mocks.audit.mockClear();
    mocks.verify.mockResolvedValue({ error: { message: 'Invalid TOTP code' } });
    await POST(request({}));
    mocks.signIn.mockResolvedValueOnce({ data: { user: null }, error: { code: 'invalid_credentials' } });
    await POST(request({}));
    mocks.reserve.mockResolvedValueOnce(false);
    await POST(request({}));
    mocks.listFactors.mockResolvedValue({ data: { totp: [] }, error: null });
    await POST(request({ mode: 'setup', secret: 'MyPass123' }));
    expect(audited()).toEqual(['failed', 'failed', 'rate_limited', 'setup']);
  });

  it('does not log the forced first failure or a failed captcha', async () => {
    mocks.cookie = undefined;
    await POST(request({}));
    mocks.cookie = issueStaffLoginGate();
    mocks.signIn.mockResolvedValue({ data: { user: null }, error: { code: 'captcha_failed' } });
    await POST(request({}));
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it('still signs in when the audit log is unavailable', async () => {
    mocks.audit.mockImplementation(async (name: string) => {
      if (name === 'touch_staff_session_activity') mocks.activityTouched = true;
      if (name === 'record_staff_sign_in') throw new Error('network');
      return { data: null, error: null };
    });
    expect((await POST(request({}))).status).toBe(200);
  });

  it('fails closed when touching server session activity fails', async () => {
    mocks.audit.mockImplementation(async (name: string) => {
      if (name === 'touch_staff_session_activity') return { data: null, error: { message: 'db unavailable' } };
      return { data: null, error: null };
    });
    const response = await POST(request({}));
    expect(response.status).toBe(503);
    expect(mocks.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(mocks.set).not.toHaveBeenCalledWith('staff_active_at', expect.anything(), expect.anything());
  });

  it('is unavailable rather than open when the gate secret is missing', async () => {
    delete process.env.STAFF_LOGIN_PRIME_SECRET;
    const response = await POST(request({}));
    expect(response.status).toBe(503);
    expect(mocks.signIn).not.toHaveBeenCalled();
  });
});
