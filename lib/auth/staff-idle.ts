/**
 * Staff idle sign-out (PCI DSS 8.2.8): staff pages and APIs need a recent
 * `staff_active_at` cookie (server time, ms). It is set at staff sign-in and
 * refreshed by full staff page loads and by POST /api/admin/activity, which the
 * browser sends only after real input. Background polling never refreshes it.
 */
export const STAFF_ACTIVE_COOKIE = 'staff_active_at';
export const STAFF_IDLE_MS = 15 * 60 * 1000;
export const STAFF_ACTIVITY_PATH = '/api/admin/activity';

export function staffActiveCookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 12 * 60 * 60,
  };
}

export function staffIdleExpired(value: string | undefined, now = Date.now()): boolean {
  const age = now - Number(value);
  return !value || !Number.isFinite(age) || age < 0 || age > STAFF_IDLE_MS;
}
