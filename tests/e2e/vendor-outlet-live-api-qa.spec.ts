import { readFileSync } from 'node:fs';
import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { createClient } from '@supabase/supabase-js';
import { expect, test, type APIRequestContext } from '@playwright/test';

const OWNER_EMAIL = 'vendor.owner@demo.local';
const MANAGER_EMAIL = 'outlet.manager@demo.local';
const FAKE_UUID = '00000000-0000-4000-8000-000000000000';
const OTHER_VENDOR_UUID = 'bbbbbbbb-0000-0000-0000-000000000002';
const NON_UUID = 'not-a-valid-uuid-!@#';
const XSS_PAYLOAD = `<script>window.__xss=1</script>' OR 1=1 --`;
const POSTGREST_ATTACK = 'x%,user_id.neq.null),and(status.eq.paid';
const EXTREME_LONG_STR = 'A'.repeat(300);

function localEnv(key: string): string | undefined {
  if (process.env[key]) return process.env[key];
  try {
    const line = readFileSync('.env.local', 'utf8').split(/\r?\n/).find((e) => e.startsWith(`${key}=`));
    return line?.slice(key.length + 1).trim().replace(/^["']|["']$/g, '');
  } catch {
    return undefined;
  }
}

async function createAuthCookieHeader(email: string): Promise<{ cookieHeader: string; userId: string }> {
  const supabaseUrl = localEnv('NEXT_PUBLIC_SUPABASE_URL')!;
  const serviceKey = localEnv('SUPABASE_SERVICE_ROLE_KEY')!;
  const anonKey = localEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY')!;
  expect(supabaseUrl && serviceKey && anonKey, 'Supabase env vars required in .env.local').toBeTruthy();

  const service = createClient(supabaseUrl, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const generated = await service.auth.admin.generateLink({ type: 'magiclink', email });
  expect(generated.error, `generateLink failed for ${email}: ${generated.error?.message}`).toBeNull();
  const tokenHash = generated.data.properties?.hashed_token;
  expect(tokenHash, 'Supabase did not return a one-time session token').toBeTruthy();

  const cookies = new Map<string, { value: string; options: CookieOptions }>();
  const ssr = createServerClient(supabaseUrl, anonKey, {
    cookies: {
      getAll: () => [...cookies].map(([name, c]) => ({ name, value: c.value })),
      setAll: (list) => {
        for (const { name, value, options } of list) cookies.set(name, { value, options });
      },
    },
  });
  const verified = await ssr.auth.verifyOtp({ token_hash: tokenHash!, type: 'magiclink' });
  expect(verified.error, `verifyOtp failed for ${email}: ${verified.error?.message}`).toBeNull();

  const cookieHeader = [...cookies].map(([name, c]) => `${name}=${c.value}`).join('; ');
  return { cookieHeader, userId: verified.data.user!.id };
}

async function resolveVendorAndOutlet(userId: string): Promise<{ vendorId: string; outletId?: string }> {
  const supabaseUrl = localEnv('NEXT_PUBLIC_SUPABASE_URL')!;
  const serviceKey = localEnv('SUPABASE_SERVICE_ROLE_KEY')!;
  const service = createClient(supabaseUrl, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });

  const { data: owned } = await service.from('vendors').select('id').eq('owner_id', userId).limit(1);
  if (owned?.[0]?.id) {
    const { data: outlets } = await service.from('outlets').select('id').eq('vendor_id', owned[0].id).limit(1);
    return { vendorId: owned[0].id, outletId: outlets?.[0]?.id };
  }
  const { data: managed } = await service.from('outlet_managers').select('outlet_id, outlets(vendor_id)').eq('user_id', userId).limit(1);
  const row = managed?.[0] as { outlet_id?: string; outlets?: { vendor_id?: string } | Array<{ vendor_id?: string }> } | undefined;
  const vendorId = Array.isArray(row?.outlets) ? row?.outlets[0]?.vendor_id : row?.outlets?.vendor_id;
  expect(vendorId, `No vendor found for user ${userId}`).toBeTruthy();
  return { vendorId: vendorId!, outletId: row?.outlet_id };
}

async function req(
  request: APIRequestContext,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  path: string,
  cookieHeader?: string,
  data?: unknown,
) {
  const headers: Record<string, string> = {};
  if (cookieHeader) headers.cookie = cookieHeader;
  if (data !== undefined) headers['content-type'] = 'application/json';
  return request.fetch(path, {
    method,
    headers,
    data: data !== undefined ? JSON.stringify(data) : undefined,
    maxRedirects: 0,
  });
}

test.describe('Vendor & Outlet Live E2E QA (Normal / Abnormal / Extreme)', () => {
  test.setTimeout(180_000);

  test('1. Guest & Unauthenticated Boundary + Injection Resilience', async ({ request }) => {
    // Abnormal: unauthenticated SSR vendor routes must redirect to /login (302/307 or RSC NEXT_REDIRECT) and never render vendor shell
    for (const route of ['/vendor/dashboard', '/vendor/outlets', '/vendor/scanner', '/vendor/vouchers']) {
      const res = await req(request, 'GET', route);
      if ([302, 307].includes(res.status())) {
        expect(res.headers().location ?? '').toMatch(/\/login/);
      } else {
        const html = await res.text();
        expect(html, `Unauthenticated ${route} must emit NEXT_REDIRECT to /login`).toMatch(/NEXT_REDIRECT;replace;\/login|url=\/login/i);
        expect(html, `Unauthenticated ${route} must not render vendor-portal shell`).not.toContain('data-vp-shell');
      }
    }

    // Abnormal: unauthenticated private vendor APIs must reject
    for (const endpoint of [
      `/api/vendors/${FAKE_UUID}/outlets`,
      `/api/vendors/${FAKE_UUID}/products`,
      `/api/vendors/${FAKE_UUID}/vouchers`,
      '/api/vendor/share-analytics',
      '/api/internal/email-outbox/process',
    ]) {
      const method = endpoint.includes('email-outbox') ? 'POST' : 'GET';
      const res = await req(request, method, endpoint, undefined, method === 'POST' ? { limit: 1 } : undefined);
      expect([401, 403], `Unauthenticated ${method} ${endpoint} must be blocked`).toContain(res.status());
    }

    // Normal: Public vendor catalogue returns 200
    const pub = await req(request, 'GET', '/api/vendors');
    expect(pub.status()).toBe(200);

    // Extreme: PostgREST filter injection & XSS query params must not 500
    for (const q of [XSS_PAYLOAD, POSTGREST_ATTACK, EXTREME_LONG_STR]) {
      const res = await req(request, 'GET', `/api/vendors?q=${encodeURIComponent(q)}`);
      expect(res.status(), `Public search with extreme payload must return 200 (not 500)`).toBe(200);
    }
  });

  test('2. Vendor Owner: Full SSR sweep, Normal API, BVA/Abnormal & Extreme probes', async ({ request }) => {
    const { cookieHeader, userId } = await createAuthCookieHeader(OWNER_EMAIL);
    const { vendorId, outletId } = await resolveVendorAndOutlet(userId);

    // Normal: SSR render of all 11 core vendor pages returns 200 with zero server crash
    const ownerPages = [
      '/vendor/dashboard',
      '/vendor/outlets',
      '/vendor/products',
      '/vendor/bookings',
      '/vendor/vouchers',
      '/vendor/orders',
      '/vendor/event-orders',
      '/vendor/scanner',
      '/vendor/redemptions',
      '/vendor/wallet',
      '/vendor/analytics',
    ];
    for (const route of ownerPages) {
      const res = await req(request, 'GET', route, cookieHeader);
      expect(res.status(), `Owner SSR ${route} should return 200`).toBe(200);
      const html = await res.text();
      expect(html).not.toMatch(/__next_error__|Internal Server Error/i);
    }

    // Normal: Owner can read own outlets, products, redemptions, voucher analytics, share analytics
    expect((await req(request, 'GET', `/api/vendors/${vendorId}/outlets`, cookieHeader)).status()).toBe(200);
    expect((await req(request, 'GET', `/api/vendors/${vendorId}/products`, cookieHeader)).status()).toBe(200);
    expect((await req(request, 'GET', `/api/vendors/${vendorId}/vouchers/analytics`, cookieHeader)).status()).toBe(200);
    expect((await req(request, 'GET', `/api/vendors/${vendorId}/redemptions`, cookieHeader)).status()).toBe(200);
    expect((await req(request, 'GET', '/api/vendor/share-analytics', cookieHeader)).status()).toBe(200);

    // RBAC Rule: Owner CANNOT modify operating hours (Outlet Manager-only)
    if (outletId) {
      const opHours = await req(request, 'PATCH', `/api/vendors/${vendorId}/outlets/${outletId}`, cookieHeader, {
        operatingHours: { monday: { open: '09:00', close: '18:00', closed: false } },
      });
      expect(opHours.status(), 'Owner updating operatingHours must be rejected with 403').toBe(403);
    }

    // Abnormal & Extreme: Close non-existent / malformed outlet (never fake 200 or 500)
    expect([400, 404]).toContain((await req(request, 'DELETE', `/api/vendors/${vendorId}/outlets/${FAKE_UUID}`, cookieHeader)).status());
    expect([400, 404]).toContain((await req(request, 'DELETE', `/api/vendors/${vendorId}/outlets/${NON_UUID}`, cookieHeader)).status());

    // Abnormal: Remove manager on non-existent outlet
    expect([400, 404]).toContain((await req(request, 'DELETE', `/api/vendors/${vendorId}/outlet-managers/${FAKE_UUID}`, cookieHeader)).status());

    // Abnormal & Extreme: Scanner resolve with empty, whitespace, garbage, XSS, 300-char payloads
    for (const badCode of ['', '   ', 'GARBAGE-9999', XSS_PAYLOAD, EXTREME_LONG_STR]) {
      const scanRes = await req(request, 'POST', `/api/vendors/${vendorId}/scanner/resolve`, cookieHeader, { code: badCode });
      expect(scanRes.status(), `Scanner resolve bad code (${badCode.slice(0, 20)}) must be 4xx`).toBeGreaterThanOrEqual(400);
      expect(scanRes.status(), `Scanner resolve bad code (${badCode.slice(0, 20)}) must not 500`).toBeLessThan(500);
    }

    // Abnormal & Extreme: Voucher BVA validation (negative, >100%, zero, inverted dates, 300 chars, XSS)
    const badVouchers = [
      { name: 'negative discount', code: 'E2ENEG', discountType: 'percentage', discountValue: -10 },
      { name: 'over 100% discount', code: 'E2E101', discountType: 'percentage', discountValue: 101 },
      { name: 'zero fixed', code: 'E2EZERO', discountType: 'fixed', discountValue: 0 },
      { name: 'inverted dates', code: 'E2EDATE', discountType: 'fixed', discountValue: 5, validFrom: '2027-01-10', validUntil: '2026-01-01' },
      { name: 'extreme long code', code: EXTREME_LONG_STR, discountType: 'fixed', discountValue: 5 },
      { name: 'xss payload', code: XSS_PAYLOAD, discountType: 'fixed', discountValue: 5 },
    ];
    for (const payload of badVouchers) {
      const res = await req(request, 'POST', `/api/vendors/${vendorId}/vouchers`, cookieHeader, payload);
      expect(res.status(), `Invalid voucher "${payload.name}" must be 4xx`).toBeGreaterThanOrEqual(400);
      expect(res.status(), `Invalid voucher "${payload.name}" must not 500`).toBeLessThan(500);
    }
  });

  test('3. Outlet Manager: Scoped access, Owner-only 403 blocks & Cross-tenant IDOR', async ({ request }) => {
    const { cookieHeader, userId } = await createAuthCookieHeader(MANAGER_EMAIL);
    const { vendorId } = await resolveVendorAndOutlet(userId);

    // Normal: Manager can access scoped dashboard, outlets (shop mode), products, scanner
    for (const route of ['/vendor/dashboard', '/vendor/outlets', '/vendor/products', '/vendor/scanner']) {
      const res = await req(request, 'GET', route, cookieHeader);
      expect(res.status(), `Manager SSR ${route} should return 200`).toBe(200);
    }
    expect((await req(request, 'GET', `/api/vendors/${vendorId}/outlets`, cookieHeader)).status()).toBe(200);
    expect((await req(request, 'GET', `/api/vendors/${vendorId}/products`, cookieHeader)).status()).toBe(200);

    // Abnormal (RBAC): Owner-only endpoints MUST return 403
    expect((await req(request, 'GET', '/api/vendor/share-analytics', cookieHeader)).status()).toBe(403);
    expect((await req(request, 'GET', `/api/vendors/${vendorId}/vouchers/analytics`, cookieHeader)).status()).toBe(403);
    expect((await req(request, 'DELETE', `/api/vendors/${vendorId}/outlets/${FAKE_UUID}`, cookieHeader)).status()).toBe(403);
    expect((await req(request, 'DELETE', `/api/vendors/${vendorId}/outlet-managers/${FAKE_UUID}`, cookieHeader)).status()).toBe(403);

    // Abnormal (Cross-tenant IDOR): Accessing another vendor's outlets or notifications MUST return 403/404
    const otherVendorId = vendorId === OTHER_VENDOR_UUID ? FAKE_UUID : OTHER_VENDOR_UUID;
    expect([403, 404]).toContain((await req(request, 'GET', `/api/vendors/${otherVendorId}/outlets`, cookieHeader)).status());
    expect((await req(request, 'GET', `/api/notifications?scope=vendor&vendorId=${otherVendorId}&page=1&pageSize=15`, cookieHeader)).status()).toBe(403);
  });
});
