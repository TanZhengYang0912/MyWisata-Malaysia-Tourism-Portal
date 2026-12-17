import { beforeEach, describe, expect, it, vi } from 'vitest';

const USER = '11111111-1111-4111-8111-111111111111';
const SESSION = '22222222-2222-4222-8222-222222222222';
const WITHDRAWAL = '33333333-3333-4333-8333-333333333333';
const mocks = vi.hoisted(() => ({ getUser: vi.fn(), getClaims: vi.fn(), listFactors: vi.fn(), verify: vi.fn(), rpc: vi.fn(), serviceRpc: vi.fn(), order: [] as string[] }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: mocks.getUser, getClaims: mocks.getClaims, mfa: { listFactors: mocks.listFactors, challengeAndVerify: mocks.verify } },
    rpc: mocks.rpc,
  }),
}));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: () => ({ rpc: mocks.serviceRpc }) }));

import { POST } from '../route';
import { staffPasswordKey } from '@/lib/auth/staff-login-gate';

function request(body: Record<string, unknown>, headers: Record<string, string> = {}) {
  return new Request('https://mylawatan.example/api/auth/staff-step-up', {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ secret: 'MyPass123482913', operation: 'manage', ...body }),
  });
}
const approve = {
  operation: 'approve', withdrawalId: WITHDRAWAL, expectedVersion: 'a'.repeat(32),
  payload: { note: 'Checked bank details and KYC match.', reasonCategory: 'review_completed' },
};

describe('POST /api/auth/staff-step-up', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('STAFF_LOGIN_PRIME_SECRET', 'k'.repeat(32));
    mocks.order.length = 0;
    mocks.getUser.mockResolvedValue({ data: { user: { id: USER } }, error: null });
    mocks.getClaims.mockResolvedValue({ data: { claims: { sub: USER, session_id: SESSION, amr: [{ method: 'password', timestamp: 100 }, { method: 'totp', timestamp: 101 }] } }, error: null });
    mocks.rpc.mockResolvedValue({ data: { required: true, verified: true, passwordAuthenticated: true }, error: null });
    mocks.listFactors.mockResolvedValue({ data: { totp: [{ id: 'factor-1', status: 'verified' }] }, error: null });
    mocks.verify.mockImplementation(async () => { mocks.order.push('code'); return { error: null }; });
    mocks.serviceRpc.mockImplementation(async (name: string) => {
      mocks.order.push(name);
      return name === 'staff_password_matches' ? { data: true, error: null } : { data: { proofId: '44444444-4444-4444-8444-444444444444' }, error: null };
    });
  });

  it('checks the code before the password and issues a bound proof', async () => {
    const response = await POST(request(approve));
    expect(response.status).toBe(200);
    expect((await response.json()).data.proofId).toBe('44444444-4444-4444-8444-444444444444');
    expect(mocks.order).toEqual(['code', 'staff_password_matches', 'record_staff_step_up', 'touch_staff_session_activity']);
    expect(mocks.serviceRpc).toHaveBeenCalledWith('touch_staff_session_activity', { p_user_id: USER, p_session_id: SESSION });
    expect(response.headers.get('set-cookie')).toMatch(/staff_active_at=\d+\.\d+\.[A-Za-z0-9_-]+/);
    expect(mocks.verify).toHaveBeenCalledWith({ factorId: 'factor-1', code: '482913' });
    expect(mocks.serviceRpc).toHaveBeenCalledWith('staff_password_matches', { p_user_id: USER, p_password: staffPasswordKey('MyPass123') });
    expect(staffPasswordKey('MyPass123')).not.toBe('MyPass123');
    expect(mocks.serviceRpc).toHaveBeenCalledWith('record_staff_step_up', {
      p_user_id: USER, p_session_id: SESSION, p_operation: 'approve', p_withdrawal_id: WITHDRAWAL,
      p_payload: approve.payload, p_expected_version: approve.expectedVersion,
    });
  });

  it('never checks the password after a wrong code', async () => {
    mocks.verify.mockResolvedValue({ error: { message: 'Invalid TOTP code' } });
    const response = await POST(request(approve));
    expect(response.status).toBe(400);
    expect((await response.json()).error.code).toBe('STAFF_STEP_UP_FAILED');
    expect(mocks.serviceRpc).not.toHaveBeenCalled();
  });

  it('issues no proof after a wrong password', async () => {
    mocks.serviceRpc.mockResolvedValue({ data: false, error: null });
    const response = await POST(request(approve));
    expect(response.status).toBe(400);
    expect(mocks.serviceRpc).not.toHaveBeenCalledWith('record_staff_step_up', expect.anything());
  });

  it('reports the database lockout after repeated wrong passwords', async () => {
    mocks.serviceRpc.mockResolvedValue({ data: null, error: { message: 'step_up_rate_limited' } });
    const response = await POST(request(approve));
    expect(response.status).toBe(429);
  });

  it('requires a verified staff session started with a password', async () => {
    mocks.rpc.mockResolvedValue({ data: { required: true, verified: false, passwordAuthenticated: true }, error: null });
    expect((await POST(request({}))).status).toBe(403);
    mocks.rpc.mockResolvedValue({ data: { required: true, verified: true, passwordAuthenticated: true }, error: null });
    mocks.getClaims.mockResolvedValue({ data: { claims: { sub: USER, session_id: SESSION, amr: [{ method: 'oauth', timestamp: 100 }] } }, error: null });
    expect((await POST(request({}))).status).toBe(403);
    expect(mocks.verify).not.toHaveBeenCalled();
  });

  it('rejects money actions without a valid reason or binding before any check', async () => {
    expect((await POST(request({ ...approve, payload: { note: 'short', reasonCategory: 'x' } }))).status).toBe(422);
    expect((await POST(request({ ...approve, expectedVersion: undefined }))).status).toBe(422);
    expect((await POST(request({ operation: 'manage', withdrawalId: WITHDRAWAL }))).status).toBe(422);
    expect(mocks.verify).not.toHaveBeenCalled();
  });

  it('refuses cross-site requests', async () => {
    expect((await POST(request({}, { 'sec-fetch-site': 'cross-site' }))).status).toBe(403);
    expect(mocks.getUser).not.toHaveBeenCalled();
  });

  it('maps a changed withdrawal to a retry', async () => {
    mocks.serviceRpc.mockImplementation(async (name: string) => name === 'staff_password_matches'
      ? { data: true, error: null } : { data: null, error: { message: 'withdrawal_changed' } });
    const response = await POST(request(approve));
    expect(response.status).toBe(409);
    expect((await response.json()).error.code).toBe('STAFF_STEP_UP_RETRY_REQUIRED');
  });
});
