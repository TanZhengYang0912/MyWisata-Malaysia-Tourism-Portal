import { NextResponse, type NextRequest } from 'next/server';

/**
 * Staff and users have separate addresses. `ADMIN_SITE_URL` (server-only, never
 * NEXT_PUBLIC_, so the browser bundle on the user site doesn't reveal it) is
 * the staff address; every other host is the user site. Unset = one shared
 * address, as before. Session cookies are host-only, so the two addresses also
 * keep separate sign-ins.
 * Plan: Docs/plans/2026-12-12-2300-separate-admin-site-address.md
 */
export function adminSiteOrigin(env: Record<string, string | undefined> = process.env): string | null {
  const raw = env.ADMIN_SITE_URL?.trim();
  if (!raw) return null;
  const url = new URL(raw);
  const local = url.hostname === 'localhost' || url.hostname.endsWith('.localhost');
  if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && local))
    || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('ADMIN_SITE_URL must be an origin');
  }
  return url.origin;
}

const STAFF_PATHS = [
  '/admin', '/staff', '/staff-login', '/staff-invitations', '/auth/staff-mfa',
  '/api/admin', '/api/admin-ai', '/api/staff', '/api/staff-invitations',
  '/api/auth/staff-sign-in', '/api/auth/staff-step-up',
];

export function isStaffSitePath(pathname: string): boolean {
  return STAFF_PATHS.some(prefix => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

/** Pages and files the admin site needs that aren't staff paths. */
function isSharedPath(pathname: string): boolean {
  return pathname.startsWith('/api/') || pathname.startsWith('/_next/')
    || pathname === '/auth/callback' || /\.[a-z0-9]+$/i.test(pathname);
}

function hostnameOf(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase().replace(/:\d+$/, '');
}

function isInternalUpstreamHost(hostname: string): boolean {
  return hostname === '' || hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '0.0.0.0' || hostname === '[::1]';
}

/** Direct Host header; falls back to the last forwarded-host only behind an internal reverse proxy. */
function isAdminHost(headers: Headers, adminHostname: string): boolean {
  const host = hostnameOf(headers.get('host'));
  if (!isInternalUpstreamHost(host)) return host === adminHostname;
  const forwarded = hostnameOf(headers.get('x-forwarded-host')?.split(',').at(-1));
  return host === adminHostname || forwarded === adminHostname;
}

export function resolvePublicSiteOrigin(requestUrl: URL, env: Record<string, string | undefined> = process.env): string {
  const configured = env.NEXT_PUBLIC_SITE_URL?.trim();
  if (!configured) return requestUrl.origin;

  let siteUrl: URL;
  try {
    siteUrl = new URL(configured);
  } catch {
    throw new Error('NEXT_PUBLIC_SITE_URL must be a valid application origin');
  }

  const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(siteUrl.hostname);
  const validProtocol = siteUrl.protocol === 'https:' || (siteUrl.protocol === 'http:' && isLocal);
  if (
    !validProtocol
    || siteUrl.username
    || siteUrl.password
    || siteUrl.pathname !== '/'
    || siteUrl.search
    || siteUrl.hash
  ) {
    throw new Error('NEXT_PUBLIC_SITE_URL must be a valid application origin');
  }

  return siteUrl.origin;
}

/** The admin origin when this request came in on the admin address, else null. */
export function adminSiteOriginFor(request: Request, env: Record<string, string | undefined> = process.env): string | null {
  try {
    const origin = adminSiteOrigin(env);
    return origin && isAdminHost(request.headers, new URL(origin).hostname) ? origin : null;
  } catch { return null; }
}

function notFound(request: NextRequest): NextResponse {
  if (request.nextUrl.pathname.startsWith('/api/')) {
    return NextResponse.json({ data: null, error: { code: 'NOT_FOUND', message: 'Not found' } }, { status: 404 });
  }
  // An unmatched path renders app/not-found.tsx with a 404 status.
  return NextResponse.rewrite(new URL('/__not-found', request.url));
}

function userSiteOrigin(env: Record<string, string | undefined>): string | null {
  try { return new URL(env.NEXT_PUBLIC_SITE_URL ?? '').origin; } catch { return null; }
}

/**
 * Runs before the session proxy. Returns a response to send instead, or
 * `adminHost: true` so the caller can mark admin responses noindex.
 */
export function siteSplit(request: NextRequest, env: Record<string, string | undefined> = process.env): { response?: NextResponse; adminHost: boolean } {
  const { pathname, search } = request.nextUrl;
  let adminOrigin: string | null;
  try {
    adminOrigin = adminSiteOrigin(env);
  } catch {
    // Misconfigured: fail closed. Staff paths are hidden everywhere rather than
    // served on the user site.
    return { response: isStaffSitePath(pathname) ? notFound(request) : undefined, adminHost: false };
  }
  if (!adminOrigin) return { adminHost: false };

  if (!isAdminHost(request.headers, new URL(adminOrigin).hostname)) {
    return { response: isStaffSitePath(pathname) ? notFound(request) : undefined, adminHost: false };
  }

  if (pathname === '/sitemap.xml') {
    return { response: notFound(request), adminHost: true };
  }
  if (pathname === '/robots.txt') {
    return { response: new NextResponse('User-agent: *\nDisallow: /\n', { headers: { 'Content-Type': 'text/plain' } }), adminHost: true };
  }
  if (pathname === '/' || pathname === '/login') {
    return { response: NextResponse.redirect(new URL(`/staff-login${search}`, adminOrigin)), adminHost: true };
  }
  if (isStaffSitePath(pathname) || isSharedPath(pathname)) return { adminHost: true };

  // A user page on the admin address goes to the user site.
  const userOrigin = userSiteOrigin(env);
  return { response: userOrigin ? NextResponse.redirect(new URL(`${pathname}${search}`, userOrigin)) : notFound(request), adminHost: true };
}
