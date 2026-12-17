import { describe, expect, it } from 'vitest';
import { issueStaffLoginGate, splitPasswordAndCode, staffLoginGatePassed, staffPasswordKey } from '../staff-login-gate';
import { issueStaffActiveValue, parseStaffActiveCookie, staffIdleExpired, STAFF_IDLE_MS } from '../staff-idle';

const env = { STAFF_LOGIN_PRIME_SECRET: 'x'.repeat(40) };
const now = 1_800_000_000_000;

describe('staff sign-in first-attempt gate', () => {
  it('passes only its own signed cookie within 5 minutes', () => {
    const gate = issueStaffLoginGate(now, env);
    expect(staffLoginGatePassed(gate, now + 1_000, env)).toBe(true);
    expect(staffLoginGatePassed(gate, now + 300_000, env)).toBe(true);
    expect(staffLoginGatePassed(gate, now + 300_001, env)).toBe(false);
    expect(staffLoginGatePassed(gate, now - 1, env)).toBe(false);
  });

  it('rejects a missing, forged or re-dated cookie', () => {
    const gate = issueStaffLoginGate(now, env);
    const [, nonce, signature] = gate.split('.');
    expect(staffLoginGatePassed(undefined, now, env)).toBe(false);
    expect(staffLoginGatePassed('anything', now, env)).toBe(false);
    expect(staffLoginGatePassed(`${now + 60_000}.${nonce}.${signature}`, now + 60_000, env)).toBe(false);
    expect(staffLoginGatePassed(gate, now, { STAFF_LOGIN_PRIME_SECRET: 'y'.repeat(40) })).toBe(false);
  });

  it('refuses to run without a strong secret', () => {
    expect(() => issueStaffLoginGate(now, {})).toThrow();
    expect(() => issueStaffLoginGate(now, { STAFF_LOGIN_PRIME_SECRET: 'short' })).toThrow();
  });

  it('splits the trailing 6-digit code from the password', () => {
    expect(splitPasswordAndCode('MyPass123482913')).toEqual({ password: 'MyPass123', code: '482913' });
    expect(splitPasswordAndCode('pass 12 482913')).toEqual({ password: 'pass 12 ', code: '482913' });
    expect(splitPasswordAndCode('482913')).toBeNull();
    expect(splitPasswordAndCode('MyPass12345')).toBeNull();
    expect(splitPasswordAndCode('MyPass48291a')).toBeNull();
  });

  it('keys staff passwords with the server secret, apart from the gate', () => {
    const key = staffPasswordKey('MyPass123', env);
    expect(key).toBe(staffPasswordKey('MyPass123', env));
    expect(key).not.toBe('MyPass123');
    expect(key.length).toBeGreaterThanOrEqual(32);
    expect(key).not.toBe(staffPasswordKey('MyPass124', env));
    expect(key).not.toBe(staffPasswordKey('MyPass123', { STAFF_LOGIN_PRIME_SECRET: 'y'.repeat(40) }));
    expect(() => staffPasswordKey('MyPass123', {})).toThrow();
  });

  it('treats staff as idle after 15 minutes, or with no, unsigned, or forged activity record', () => {
    const validRecent = issueStaffActiveValue(now - STAFF_IDLE_MS + 1_000, env);
    const validStale = issueStaffActiveValue(now - STAFF_IDLE_MS - 1_000, env);
    const validFuture = issueStaffActiveValue(now + 60_000, env);
    const forgedSignature = `${now}.forged-signature`;
    expect(staffIdleExpired(validRecent, now, env)).toBe(false);
    expect(staffIdleExpired(validStale, now, env)).toBe(true);
    expect(staffIdleExpired(undefined, now, env)).toBe(true);
    expect(staffIdleExpired('abc', now, env)).toBe(true);
    expect(staffIdleExpired(String(now), now, env)).toBe(true);
    expect(staffIdleExpired(forgedSignature, now, env)).toBe(true);
    expect(staffIdleExpired(validRecent, now, { STAFF_LOGIN_PRIME_SECRET: 'y'.repeat(40) })).toBe(true);
    expect(staffIdleExpired(validFuture, now, env)).toBe(true);
    const preserved = issueStaffActiveValue(now - 5_000, env, now - 50_000);
    expect(parseStaffActiveCookie(preserved, env)).toEqual({ activeAt: now - 5_000, serverTouchAt: now - 50_000 });
    expect(parseStaffActiveCookie(`${now - 5_000}.${now}.${preserved.split('.')[2]}`, env)).toBeNull();
  });
});
