import 'server-only';

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * First-attempt rule for staff sign-in: a browser's first attempt always fails
 * without checking anything and receives this signed cookie; attempts within
 * the next 5 minutes from the same browser are checked for real. Filters out
 * bots that do not keep cookies or give up after one failure. A bot written
 * for this site can still submit twice; captcha and Supabase limits apply.
 */
export const STAFF_LOGIN_GATE_COOKIE = 'staff_login_primed';
export const STAFF_LOGIN_GATE_SECONDS = 300;

function gateSecret(env: Record<string, string | undefined> = process.env) {
  const secret = env.STAFF_LOGIN_PRIME_SECRET;
  if (!secret || secret.length < 32) throw new Error('STAFF_LOGIN_PRIME_SECRET is not configured');
  return secret;
}

function sign(payload: string, secret: string) {
  return createHmac('sha256', secret).update(payload).digest('base64url');
}

export function issueStaffLoginGate(now = Date.now(), env?: Record<string, string | undefined>): string {
  const payload = `${now}.${randomBytes(16).toString('base64url')}`;
  return `${payload}.${sign(payload, gateSecret(env))}`;
}

export function staffLoginGatePassed(value: string | undefined, now = Date.now(), env?: Record<string, string | undefined>): boolean {
  const parts = value?.split('.');
  if (!parts || parts.length !== 3) return false;
  const [issuedAt, nonce, signature] = parts;
  const expected = Buffer.from(sign(`${issuedAt}.${nonce}`, gateSecret(env)));
  const given = Buffer.from(signature);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return false;
  const age = now - Number(issuedAt);
  return Number.isFinite(age) && age >= 0 && age <= STAFF_LOGIN_GATE_SECONDS * 1000;
}

/**
 * What Supabase stores for a staff password: a keyed version of what the person
 * types, so the typed password is useless if sent straight to Supabase. Same
 * secret as the gate, separate label. Changing the secret locks staff passwords
 * until each account is given a new password (converted at its next sign-in).
 */
export function staffPasswordKey(password: string, env?: Record<string, string | undefined>): string {
  return sign(`staff-password:${password}`, gateSecret(env));
}

/** Splits "password482913" into the password and the trailing 6-digit code. */
export function splitPasswordAndCode(secret: string): { password: string; code: string } | null {
  const match = /^([\s\S]+)(\d{6})$/.exec(secret);
  return match ? { password: match[1], code: match[2] } : null;
}
