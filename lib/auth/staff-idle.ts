import 'server-only';

import { createHmac, timingSafeEqual } from 'node:crypto';
import { STAFF_IDLE_MS } from './staff-idle-config';

export { STAFF_ACTIVITY_PATH, STAFF_IDLE_MS } from './staff-idle-config';

/**
 * Staff idle sign-out (PCI DSS 8.2.8): staff pages and APIs need a recent
 * signed `staff_active_at` cookie (server time, ms) backed by server-side
 * `app_private.staff_session_activity`. It is set at staff sign-in and
 * refreshed by full staff page loads and POST /api/admin/activity.
 */
export const STAFF_ACTIVE_COOKIE = 'staff_active_at';
export const STAFF_ACTIVITY_TOUCH_INTERVAL_MS = 60 * 1000;

function idleSecret(env: Record<string, string | undefined> = process.env): string {
  const secret = env.STAFF_LOGIN_PRIME_SECRET || env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret || secret.length < 32) {
    throw new Error('Staff idle signing secret is not configured');
  }
  return secret;
}

function signTimestamp(activeAtMs: number, serverTouchAtMs: number, secret: string): string {
  return createHmac('sha256', secret)
    .update(`staff-idle:${activeAtMs}:${serverTouchAtMs}`)
    .digest('base64url');
}

function signLegacyTimestamp(timestampMs: number, secret: string): string {
  return createHmac('sha256', secret).update(`staff-idle:${timestampMs}`).digest('base64url');
}

export function staffActiveCookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 12 * 60 * 60,
  };
}

export function issueStaffActiveValue(
  now = Date.now(),
  env: Record<string, string | undefined> = process.env,
  serverTouchAt = now,
): string {
  const ts = Math.trunc(now);
  const touchTs = Math.trunc(serverTouchAt);
  return `${ts}.${touchTs}.${signTimestamp(ts, touchTs, idleSecret(env))}`;
}

export function parseStaffActiveCookie(
  value: string | undefined,
  env: Record<string, string | undefined> = process.env,
): { activeAt: number; serverTouchAt: number } | null {
  if (!value) return null;
  const parts = value.split('.');
  if (parts.length !== 2 && parts.length !== 3) return null;

  let secret: string;
  try {
    secret = idleSecret(env);
  } catch {
    return null;
  }

  if (parts.length === 2) {
    const [rawTs, signature] = parts;
    if (!/^\d+$/.test(rawTs) || !signature) return null;
    const ts = Number(rawTs);
    if (!Number.isSafeInteger(ts) || ts <= 0) return null;
    const expected = Buffer.from(signLegacyTimestamp(ts, secret));
    const given = Buffer.from(signature);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      return null;
    }
    return { activeAt: ts, serverTouchAt: ts };
  }

  const [rawTs, rawTouchTs, signature] = parts;
  if (!/^\d+$/.test(rawTs) || !/^\d+$/.test(rawTouchTs) || !signature) return null;
  const activeAt = Number(rawTs);
  const serverTouchAt = Number(rawTouchTs);
  if (!Number.isSafeInteger(activeAt) || activeAt <= 0 || !Number.isSafeInteger(serverTouchAt) || serverTouchAt < 0) {
    return null;
  }
  const expected = Buffer.from(signTimestamp(activeAt, serverTouchAt, secret));
  const given = Buffer.from(signature);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return null;
  }
  return { activeAt, serverTouchAt };
}

export function parseStaffActiveTimestamp(
  value: string | undefined,
  env: Record<string, string | undefined> = process.env,
): number | null {
  return parseStaffActiveCookie(value, env)?.activeAt ?? null;
}

export function staffIdleExpired(
  value: string | undefined,
  now = Date.now(),
  env: Record<string, string | undefined> = process.env,
): boolean {
  const ts = parseStaffActiveTimestamp(value, env);
  if (ts === null) return true;
  const age = now - ts;
  return !Number.isFinite(age) || age < 0 || age > STAFF_IDLE_MS;
}
