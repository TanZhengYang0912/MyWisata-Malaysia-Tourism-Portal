import { describe, expect, it } from 'vitest';
import { staffPasskeyEnforcementEnabled } from '../staff-passkey-config';
import { passwordSessionClaims } from '../staff-assurance';

const user = '11111111-1111-4111-8111-111111111111';
const session = '22222222-2222-4222-8222-222222222222';

describe('staff verification boundaries', () => {
  it('permits the explicit legacy mode only for localhost development with demo tools', () => {
    const local = { NODE_ENV: 'development', MYWISATA_DEMO_TOOLS: 'true', MYWISATA_LOCAL_LEGACY_STAFF_AUTH: 'true', NEXT_PUBLIC_SITE_URL: 'http://localhost:3000' };
    expect(staffPasskeyEnforcementEnabled(local)).toBe(false);
    for (const override of [
      { NODE_ENV: 'production' }, { NODE_ENV: 'test' }, { MYWISATA_ENV: 'production' },
      { VERCEL_ENV: 'production' }, { MYWISATA_DEMO_TOOLS: 'false' },
      { VERCEL_ENV: 'preview' }, { MYWISATA_ENV: 'staging' },
      { MYWISATA_LOCAL_LEGACY_STAFF_AUTH: '' }, { NEXT_PUBLIC_SITE_URL: 'https://mylawatan.my' },
      { NEXT_PUBLIC_SITE_URL: 'http://localhost.evil.example' }, { NEXT_PUBLIC_SITE_URL: 'invalid' },
      { NEXT_PUBLIC_SITE_URL: 'http://localhost:3000/other' }, { NEXT_PUBLIC_SITE_URL: 'http://user:secret@localhost:3000' },
    ]) expect(staffPasskeyEnforcementEnabled({ ...local, ...override })).toBe(true);
    expect(staffPasskeyEnforcementEnabled({})).toBe(true);
  });
  it('rejects passwordless, malformed, recovery and newer OAuth sessions', () => {
    const base = { sub: user, session_id: session, amr: [{ method: 'password', timestamp: 100 }] };
    expect(passwordSessionClaims(base)).toEqual({ userId: user, sessionId: session });
    for (const claims of [{ ...base, amr: [] }, { ...base, session_id: '' }, { ...base, amr: ['password'] }, { ...base, amr: [{ method: 'password', timestamp: 100 }, { method: 'recovery', timestamp: 101 }] }, { ...base, amr: [{ method: 'password', timestamp: 100 }, { method: 'oauth', timestamp: 100 }] }]) expect(passwordSessionClaims(claims)).toBeNull();
  });
});
