import { createHmac, timingSafeEqual } from 'node:crypto';

const CANONICAL_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

function resolveSigningSecret(): string | null {
  const configured = process.env.ICAL_FEED_SECRET || process.env.TICKET_QR_SECRET;
  if (configured) return configured;
  if (process.env.NODE_ENV !== 'production') return 'mylawatan-ical-feed-secret-dev';
  return null;
}

export function signOutletIcalToken(vendorId: string, outletId: string, secret?: string): string {
  const resolved = secret ?? resolveSigningSecret();
  if (!resolved) {
    throw new Error('ICAL_FEED_SECRET or TICKET_QR_SECRET must be configured in production');
  }
  return createHmac('sha256', resolved).update(`v1.ical.${vendorId}.${outletId}`).digest('base64url');
}

export function verifyOutletIcalToken(token: string, vendorId: string, outletId: string, secret?: string): boolean {
  const resolved = secret ?? resolveSigningSecret();
  if (!resolved || !token || !CANONICAL_TOKEN_RE.test(token)) return false;
  const expected = createHmac('sha256', resolved).update(`v1.ical.${vendorId}.${outletId}`).digest();
  const received = Buffer.from(token, 'base64url');
  return expected.length === 32 && received.length === 32 && timingSafeEqual(expected, received);
}
