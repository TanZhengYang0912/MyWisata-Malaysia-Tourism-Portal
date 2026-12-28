export const ALLOWED_VENDOR_EMAIL_ACTION_PATHS = [
  '/vendor/dashboard',
  '/vendor/events',
  '/vendor/event-orders',
  '/vendor/event-promotions',
  '/vendor/orders',
  '/vendor/bookings',
  '/vendor/products',
  '/vendor/outlets',
  '/vendor/vouchers',
  '/vendor/wallet',
  '/vendor/profile',
  '/vendor/suspension',
  '/customer/profile/register-vendor',
] as const;

export type VendorEmailActionPath = (typeof ALLOWED_VENDOR_EMAIL_ACTION_PATHS)[number];

const ALLOWED_PATH_SET = new Set<string>(ALLOWED_VENDOR_EMAIL_ACTION_PATHS);

export function isAllowedVendorEmailActionPath(value: unknown): value is VendorEmailActionPath {
  return typeof value === 'string' && ALLOWED_PATH_SET.has(value);
}

/** Extract an allowlisted static pathname from an internal link (ignoring query/hash). */
export function extractAllowedVendorEmailActionPath(link: string | null | undefined): VendorEmailActionPath | null {
  if (!link) return null;
  const trimmed = link.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return null;
  const pathname = trimmed.split(/[?#]/, 1)[0];
  return isAllowedVendorEmailActionPath(pathname) ? pathname : null;
}

/**
 * Resolve only an explicitly allowlisted internal path against the verified app origin.
 * Rejects protocol-relative URLs, foreign origins, credentials, query strings, and hashes.
 */
export function resolveAllowedVendorEmailActionUrl(
  actionPathOrUrl: string | null | undefined,
  appBaseUrl: string,
): string | undefined {
  if (!actionPathOrUrl) return undefined;
  const trimmed = actionPathOrUrl.trim();
  if (!trimmed || trimmed.startsWith('//')) return undefined;

  let expectedOrigin: string;
  try {
    expectedOrigin = new URL(appBaseUrl).origin;
  } catch {
    return undefined;
  }

  if (isAllowedVendorEmailActionPath(trimmed)) {
    return new URL(trimmed, expectedOrigin).href;
  }

  try {
    const parsed = new URL(trimmed);
    if (
      ['https:', 'http:'].includes(parsed.protocol)
      && parsed.origin === expectedOrigin
      && !parsed.username
      && !parsed.password
      && isAllowedVendorEmailActionPath(parsed.pathname)
      && !parsed.search
      && !parsed.hash
    ) {
      return parsed.href;
    }
  } catch {
    return undefined;
  }

  return undefined;
}
