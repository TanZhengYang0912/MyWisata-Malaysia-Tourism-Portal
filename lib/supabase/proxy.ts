import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { LOCALE_COOKIE, resolveAppLocale } from '@/lib/i18n/locale';
import { staffAssurance } from '@/lib/auth/staff-assurance';
import { staffPasskeyEnforcementEnabled } from '@/lib/auth/staff-passkey-config';
import {
  issueStaffActiveValue,
  parseStaffActiveCookie,
  STAFF_ACTIVE_COOKIE,
  STAFF_ACTIVITY_PATH,
  STAFF_ACTIVITY_TOUCH_INTERVAL_MS,
  staffActiveCookieOptions,
  staffIdleExpired,
} from '@/lib/auth/staff-idle';
import { createServiceClient } from '@/lib/supabase/service';
import { createAuthAwareFetch } from '@/lib/supabase/auth-fetch';
import { isStaffProtectedPath, staffMfaDestination, staffVerificationDestination } from '@/lib/auth/staff-route-boundaries';
import { pickDemoRole } from '@/lib/auth/demo-user-role';
import { roleHomePath } from '@/lib/auth/post-login-destination';

const localeCookieOptions = {
  path: '/',
  maxAge: 60 * 60 * 24 * 365,
  sameSite: 'lax' as const,
  secure: process.env.NODE_ENV === 'production',
};

const ADMIN_PAGE = /^\/(admin|staff)(\/|$)/;
const ADMIN_API = /^\/api\/(admin(-ai)?|staff)(\/|$)/;
const MFA_SETUP_PAGES = ['/admin/security', '/admin/kyc/mfa'];

/**
 * Staff surfaces need an authenticator-verified (aal2) session: admin pages
 * redirect to the setup/verify page, admin APIs refuse. Signed-out requests are
 * left to each route's own sign-in handling. The database role functions enforce
 * the same rule for direct Supabase calls.
 * Plan: Docs/plans/2026-10-14-1543-staff-two-factor-login.md
 */
export function adminAssuranceGate(pathname: string, claims: { sub?: unknown; aal?: unknown } | null | undefined): 'page' | 'api' | null {
  if (typeof claims?.sub !== 'string' || !claims.sub || claims.aal === 'aal2') return null;
  if (ADMIN_API.test(pathname)) return 'api';
  if (ADMIN_PAGE.test(pathname) && !MFA_SETUP_PAGES.some((page) => pathname === page || pathname.startsWith(`${page}/`))) return 'page';
  return null;
}

/**
 * Where `/` sends a visitor, or null to fall through to the client fallback in
 * app/page.tsx. `roleRows` is null when the role lookup failed. Matches that
 * fallback and the auth callback: guests and role-less accounts browse
 * /customer; everyone else goes to the home of their highest-priority role.
 */
export function rootEntryDestination(
  isSignedIn: boolean,
  roleRows: Array<{ role_name?: string | null }> | null,
): string | null {
  if (!isSignedIn) return '/customer';
  if (!roleRows) return null;
  if (roleRows.length === 0) return '/customer';
  return roleHomePath(pickDemoRole(roleRows.map((row) => ({ roles: { name: row.role_name } }))));
}

/**
 * Keep the Supabase session cookie fresh before Next renders a page or calls a
 * protected route. Server Components cannot reliably write refreshed cookies,
 * so this must run in the request Proxy.
 */
export async function updateSession(request: NextRequest): Promise<NextResponse> {
  const forwardedHeaders = new Headers(request.headers);
  const pendingCookies: Array<{ name: string; value: string; options?: Record<string, unknown> }> = [];
  const responseHeaders = new Headers();

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      global: { fetch: createAuthAwareFetch(process.env.NEXT_PUBLIC_SUPABASE_URL!) },
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet, headers) {
          cookiesToSet.forEach(({ name, value, options }) => {
            request.cookies.set(name, value);
            pendingCookies.push({ name, value, options: options as Record<string, unknown> });
          });

          const requestCookieHeader = request.headers.get('cookie');
          if (requestCookieHeader === null) forwardedHeaders.delete('cookie');
          else forwardedHeaders.set('cookie', requestCookieHeader);

          Object.entries(headers).forEach(([key, value]) => responseHeaders.set(key, value));
        },
      },
    },
  );

  // getClaims validates the access token and refreshes it when necessary.
  const { data: claimsData } = await supabase.auth.getClaims();
  const claims = claimsData?.claims;

  const fetchDestination = request.headers.get('sec-fetch-dest');
  const isPageRead = request.method === 'GET'
    && !request.nextUrl.pathname.startsWith('/api/')
    && (fetchDestination === 'document' || !fetchDestination || request.headers.get('rsc') === '1');
  const isPrefetch = request.headers.has('next-router-prefetch') || request.headers.get('purpose') === 'prefetch';
  const isDocumentNavigation = isPageRead && !isPrefetch && fetchDestination === 'document';
  const gate = adminAssuranceGate(request.nextUrl.pathname, claims);
  const isRootEntry = !gate && request.nextUrl.pathname === '/' && (request.method === 'GET' || request.method === 'HEAD');
  const isLegacyVendorRegister = !gate
    && request.nextUrl.pathname.replace(/\/+$/, '') === '/vendor/register'
    && (request.method === 'GET' || request.method === 'HEAD');
  if (isLegacyVendorRegister) {
    const inviteUrl = new URL(`/vendor-invite${request.nextUrl.search}`, request.url);
    const redirectResponse = NextResponse.redirect(inviteUrl);
    redirectResponse.headers.set('Cache-Control', 'private, no-store');
    responseHeaders.forEach((value, key) => redirectResponse.headers.set(key, value));
    pendingCookies.forEach(({ name, value, options }) =>
      redirectResponse.cookies.set(name, value, options as Parameters<typeof redirectResponse.cookies.set>[2]),
    );
    return redirectResponse;
  }
  const cookieLocale = request.cookies.get(LOCALE_COOKIE)?.value;
  let accountLocale: unknown;
  // The account language is read once per full page load, which also writes it to
  // the locale cookie; in-app navigations then use that cookie, and a change saved
  // on this device sets the cookie itself. `/` only redirects, so it never needs it.
  if (typeof claims?.sub === 'string' && claims.sub && claims.is_anonymous !== true && isDocumentNavigation && !isRootEntry) {
    try {
      const { data, error } = await supabase.rpc('get_my_preferred_locale');
      if (!error) accountLocale = data;
    } catch {
      // Keep navigation available if the account preference cannot be read.
    }
  }
  const locale = resolveAppLocale({
    accountLocale,
    cookieLocale,
    acceptLanguage: request.headers.get('accept-language'),
  });

  forwardedHeaders.set('x-app-locale', locale);
  // The root layout picks which translations to inline from this; set, never trust the client's.
  forwardedHeaders.set('x-app-pathname', request.nextUrl.pathname);
  let supabaseResponse = gate === 'api'
    ? NextResponse.json({ data: null, error: { code: 'MFA_REQUIRED', message: 'Authenticator verification required' } }, { status: 403 })
    : gate === 'page'
      ? NextResponse.redirect(new URL(staffMfaDestination(request.nextUrl.pathname + request.nextUrl.search), request.url))
      : NextResponse.next({ request: { headers: forwardedHeaders } });
  if (!gate && isStaffProtectedPath(request.nextUrl.pathname) && staffPasskeyEnforcementEnabled()) {
    try {
      const status = claims?.sub ? await staffAssurance(supabase) : null;
      const rawActiveCookie = request.cookies.get(STAFF_ACTIVE_COOKIE)?.value;
      const parsedActive = parseStaffActiveCookie(rawActiveCookie);
      const isActivityPing = request.nextUrl.pathname === STAFF_ACTIVITY_PATH && request.method === 'POST';
      if (!status?.required || !status.verified) {
        supabaseResponse = request.nextUrl.pathname.startsWith('/api/')
          ? NextResponse.json({ data: null, error: { code: 'STAFF_PASSKEY_REQUIRED', message: 'Password and authenticator code required' } }, { status: claims?.sub ? 403 : 401 })
          : NextResponse.redirect(new URL(`${staffVerificationDestination(request.nextUrl.pathname + request.nextUrl.search)}${parsedActive && staffIdleExpired(rawActiveCookie, Date.now() + STAFF_ACTIVITY_TOUCH_INTERVAL_MS) ? '&reason=idle' : ''}`, request.url));
      } else if (staffIdleExpired(rawActiveCookie)) {
        // 15 minutes without input (or tampered/missing activity): end this session.
        await supabase.auth.signOut({ scope: 'local' });
        supabaseResponse = request.nextUrl.pathname.startsWith('/api/')
          ? NextResponse.json({ data: null, error: { code: 'STAFF_IDLE_TIMEOUT', message: 'Signed out after 15 minutes of inactivity' } }, { status: 401 })
          : NextResponse.redirect(new URL(`${staffVerificationDestination(request.nextUrl.pathname + request.nextUrl.search)}&reason=idle`, request.url));
        supabaseResponse.cookies.delete(STAFF_ACTIVE_COOKIE);
      } else if (isDocumentNavigation || isActivityPing) {
        const nowMs = Date.now();
        let nextServerTouchAt = parsedActive?.serverTouchAt ?? 0;
        const shouldTouchServer =
          isActivityPing
          || !parsedActive
          || nowMs - parsedActive.serverTouchAt >= STAFF_ACTIVITY_TOUCH_INTERVAL_MS;
        if (shouldTouchServer && typeof claims?.sub === 'string' && typeof claims?.session_id === 'string') {
          let touchFailed = false;
          try {
            const { error: touchError } = await createServiceClient().rpc('touch_staff_session_activity', {
              p_user_id: claims.sub,
              p_session_id: claims.session_id,
            });
            if (touchError) {
              touchFailed = true;
            } else {
              nextServerTouchAt = nowMs;
            }
          } catch {
            // Preserve the previous serverTouchAt so the next request retries the DB heartbeat.
            touchFailed = true;
          }
          if (touchFailed && isActivityPing) {
            return NextResponse.json(
              { data: null, error: { code: 'AUTHORIZATION_UNAVAILABLE', message: 'Unable to record staff activity' } },
              { status: 503 },
            );
          }
        }
        supabaseResponse.cookies.set(
          STAFF_ACTIVE_COOKIE,
          issueStaffActiveValue(nowMs, process.env, nextServerTouchAt),
          staffActiveCookieOptions(),
        );
      }
    } catch {
      supabaseResponse = request.nextUrl.pathname.startsWith('/api/')
        ? NextResponse.json({ data: null, error: { code: 'AUTHORIZATION_UNAVAILABLE', message: 'Staff verification unavailable' } }, { status: 503 })
        : NextResponse.redirect(new URL(staffVerificationDestination(request.nextUrl.pathname + request.nextUrl.search), request.url));
    }
    supabaseResponse.headers.set('Cache-Control', 'private, no-store');
  }
  // `/` is redirected here rather than with redirect() in app/page.tsx: the root
  // loading.tsx makes a page redirect a streamed client-side meta refresh, while
  // this is a 307 sent before any HTML or JavaScript.
  if (isRootEntry) {
    const isSignedIn = typeof claims?.sub === 'string' && claims.sub.length > 0;
    let roleRows: Array<{ role_name?: string | null }> | null = null;
    if (isSignedIn) {
      const { data, error } = await supabase.rpc('get_my_roles');
      roleRows = error ? null : (data ?? []) as Array<{ role_name?: string | null }>;
    }
    const destination = rootEntryDestination(isSignedIn, roleRows);
    if (destination) {
      supabaseResponse = NextResponse.redirect(new URL(destination, request.url));
      // The destination depends on the session cookie; never let a shared cache keep it.
      supabaseResponse.headers.set('Cache-Control', 'private, no-store');
    }
  }


  responseHeaders.forEach((value, key) => supabaseResponse.headers.set(key, value));
  pendingCookies.forEach(({ name, value, options }) =>
    supabaseResponse.cookies.set(name, value, options as Parameters<typeof supabaseResponse.cookies.set>[2]),
  );
  // Background responses may finish after /api/locale saves a newer preference.
  // Only full document navigations initialize/sync this cookie; RSC and API
  // reads still receive x-app-locale without persisting an older request snapshot.
  if (isDocumentNavigation && cookieLocale !== locale) {
    supabaseResponse.cookies.set(LOCALE_COOKIE, locale, localeCookieOptions);
  }

  return supabaseResponse;
}
