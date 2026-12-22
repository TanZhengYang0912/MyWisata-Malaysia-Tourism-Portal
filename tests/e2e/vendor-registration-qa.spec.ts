import { readFileSync } from 'node:fs';
import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { expect, test, type APIRequestContext } from '@playwright/test';

const CUSTOMER_EMAIL = 'customer1@demo.local';

function localEnv(key: string): string | undefined {
  if (process.env[key]) return process.env[key];
  try {
    const line = readFileSync('.env.local', 'utf8').split(/\r?\n/).find((e) => e.startsWith(`${key}=`));
    return line?.slice(key.length + 1).trim().replace(/^["']|["']$/g, '');
  } catch {
    return undefined;
  }
}

function getServiceDb(): SupabaseClient {
  const supabaseUrl = localEnv('NEXT_PUBLIC_SUPABASE_URL');
  const serviceKey = localEnv('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceKey) {
    throw new Error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required');
  }
  return createClient(supabaseUrl, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
}

async function createAuthCookieHeader(email: string): Promise<{ cookieHeader: string; userId: string }> {
  const supabaseUrl = localEnv('NEXT_PUBLIC_SUPABASE_URL');
  const serviceKey = localEnv('SUPABASE_SERVICE_ROLE_KEY');
  const anonKey = localEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY');
  expect(supabaseUrl && serviceKey && anonKey, 'Supabase env vars required in .env.local').toBeTruthy();

  const service = createClient(supabaseUrl as string, serviceKey as string, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  let tokenHash: string | undefined;
  let lastError = '';
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const generated = await service.auth.admin.generateLink({ type: 'magiclink', email });
    if (!generated.error && generated.data.properties?.hashed_token) {
      tokenHash = generated.data.properties.hashed_token;
      break;
    }
    lastError = generated.error?.message ?? 'missing hashed_token';
    if (attempt < 3) await new Promise((r) => setTimeout(r, 1200 * attempt));
  }
  expect(tokenHash, `generateLink failed for ${email}: ${lastError}`).toBeTruthy();

  const cookies = new Map<string, { value: string; options: CookieOptions }>();
  const ssr = createServerClient(supabaseUrl as string, anonKey as string, {
    cookies: {
      getAll: () => [...cookies].map(([name, c]) => ({ name, value: c.value })),
      setAll: (list) => {
        for (const { name, value, options } of list) cookies.set(name, { value, options });
      },
    },
  });

  let userId: string | undefined;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const verified = await ssr.auth.verifyOtp({ token_hash: tokenHash as string, type: 'magiclink' });
    if (!verified.error && verified.data.user?.id) {
      userId = verified.data.user.id;
      break;
    }
    lastError = verified.error?.message ?? 'verifyOtp failed';
    if (attempt < 3) await new Promise((r) => setTimeout(r, 1200 * attempt));
  }
  expect(userId, `verifyOtp failed for ${email}: ${lastError}`).toBeTruthy();

  const cookieHeader = [...cookies].map(([name, c]) => `${name}=${c.value}`).join('; ');
  return { cookieHeader, userId: userId as string };
}

async function createTempCustomer(db: SupabaseClient, tag: string): Promise<{ userId: string; email: string; cookieHeader: string }> {
  const email = `e2e.${tag}.${Date.now()}.${Math.floor(Math.random() * 1000)}@demo.local`;
  const created = await db.auth.admin.createUser({
    email,
    password: 'E2eTempPassword!2026',
    email_confirm: true,
    user_metadata: { full_name: `E2E ${tag} Applicant` },
  });
  expect(created.error, `Failed to create temp user ${email}: ${created.error?.message}`).toBeNull();
  const userId = created.data.user!.id;

  // Ensure public.users row exists (trigger usually inserts it; upsert as safety net)
  await db.from('users').upsert(
    { id: userId, email, full_name: `E2E ${tag} Applicant`, role: 'customer' },
    { onConflict: 'id' },
  );

  const auth = await createAuthCookieHeader(email);
  return { userId, email, cookieHeader: auth.cookieHeader };
}

async function cleanupTempVendorAndUser(db: SupabaseClient, userId: string, vendorId?: string) {
  if (vendorId) {
    await db.from('outlet_managers').delete().eq('user_id', userId);
    await db.from('outlets').delete().eq('vendor_id', vendorId);
    await db.from('vendor_onboarding_profiles').delete().eq('vendor_id', vendorId);
    await db.from('vendors').delete().eq('id', vendorId);
  }
  await db.from('vendors').delete().eq('owner_id', userId);
  await db.from('users').delete().eq('id', userId);
  await db.auth.admin.deleteUser(userId);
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

test.describe('Shop & Event Vendor Registration E2E QA (Self-Cleaning)', () => {
  test.setTimeout(180_000);

  test('R1. Shop Vendor Registration: Validation, Atomic Vendor+Outlet Creation, Duplicate Guard & Public Isolation', async ({ request }) => {
    const db = getServiceDb();
    const customerObserver = await createAuthCookieHeader(CUSTOMER_EMAIL);

    // 1. Unauthenticated POST /api/vendors MUST return 401
    const unauth = await req(request, 'POST', '/api/vendors', undefined, {
      vendorKind: 'shop',
      name: 'Unauth Shop',
    });
    expect(unauth.status(), 'Unauthenticated vendor registration must return 401').toBe(401);

    const applicant = await createTempCustomer(db, 'shop');
    let createdVendorId: string | undefined;

    try {
      // 2. Registration pages render cleanly (200, no 500) for logged-in customer
      for (const route of ['/vendor/register', '/customer/profile/register-vendor']) {
        const pageRes = await req(request, 'GET', route, applicant.cookieHeader);
        expect([200, 302, 307], `${route} should render or redirect cleanly, not 5xx`).toContain(pageRes.status());
      }

      // 3. Abnormal / BVA: incomplete Shop Vendor payload MUST be rejected with 400/422 (never 500)
      const invalidRes = await req(request, 'POST', '/api/vendors', applicant.cookieHeader, {
        vendorKind: 'shop',
        name: 'A',
        businessTypes: [],
        contactPhone: 'invalid-phone',
      });
      expect([400, 422], 'Invalid shop registration payload must return 400 or 422').toContain(invalidRes.status());

      // 4. Normal: submit complete valid Shop Vendor application
      const uniqueName = `E2E Shop QA ${Date.now()}`;
      const validPayload = {
        vendorKind: 'shop',
        name: uniqueName,
        description: 'Automated E2E verification shop vendor — auto-deleted after test.',
        businessTypes: ['retail'],
        legalBusinessName: `${uniqueName} Sdn Bhd`,
        registrationNumber: '202601012345',
        contactName: 'E2E Shop Owner',
        contactEmail: applicant.email,
        contactPhone: '0123456789',
        businessAddress: '123 Jalan Bukit Bintang, 55100 Kuala Lumpur',
      };

      const createRes = await req(request, 'POST', '/api/vendors', applicant.cookieHeader, validPayload);
      expect(createRes.status(), `Shop registration failed: ${await createRes.text()}`).toBe(201);
      const createJson = await createRes.json();
      const vendor = createJson.data ?? createJson;
      createdVendorId = vendor.id as string;
      expect(createdVendorId, 'Created shop vendor ID missing').toBeTruthy();
      expect(vendor.status, 'New shop vendor must start in pending status').toBe('pending');
      expect(vendor.kind, 'New shop vendor kind must be shop').toBe('shop');

      // 5. Verify atomic DB state: vendor + first outlet created together
      const { data: outlets } = await db.from('outlets').select('id, status, review_status').eq('vendor_id', createdVendorId);
      expect((outlets ?? []).length, 'Shop registration must atomically create initial outlet').toBeGreaterThanOrEqual(1);

      // 6. Double-submit guard: registering a 2nd vendor with same account MUST return 409 DUPLICATE
      const dupRes = await req(request, 'POST', '/api/vendors', applicant.cookieHeader, {
        ...validPayload,
        name: `${uniqueName} Duplicate`,
      });
      expect(dupRes.status(), 'Duplicate vendor registration must return 409').toBe(409);

      // 7. Public Visibility Isolation: pending shop vendor MUST NOT appear to guests or other customers
      for (const cookie of [undefined, customerObserver.cookieHeader]) {
        const pubRes = await req(request, 'GET', `/api/vendors?q=${encodeURIComponent(uniqueName)}`, cookie);
        expect(pubRes.status()).toBe(200);
        const pubJson = await pubRes.json();
        const rows = (pubJson.data ?? pubJson) as Array<{ id: string }>;
        expect(
          rows.some((r) => r.id === createdVendorId),
          'Pending shop vendor must NEVER be visible in public /api/vendors',
        ).toBe(false);
      }

      // 8. Pending vendor owner can load vendor dashboard & profile without crashing, but cannot run approved-only batch writes
      const dashRes = await req(request, 'GET', '/vendor/dashboard', applicant.cookieHeader);
      expect([200, 302, 307], 'Pending shop vendor /vendor/dashboard must not 5xx').toContain(dashRes.status());

      const blockedBatch = await req(request, 'POST', `/api/vendors/${createdVendorId}/batch`, applicant.cookieHeader, {
        entity: 'outlets',
        action: 'activate',
        ids: [outlets![0].id],
      });
      expect(blockedBatch.status(), 'Pending vendor must be blocked from approved-only batch mutations').toBe(403);
    } finally {
      await cleanupTempVendorAndUser(db, applicant.userId, createdVendorId);
    }
  });

  test('R2. Event Vendor Registration: Phone Verification Gate, Atomic Creation, Duplicate Guard & Public Isolation', async ({ request }) => {
    const db = getServiceDb();
    const customerObserver = await createAuthCookieHeader(CUSTOMER_EMAIL);
    const applicant = await createTempCustomer(db, 'event');
    let createdVendorId: string | undefined;

    try {
      const uniqueName = `E2E Event Stall ${Date.now()}`;
      const eventPayload = {
        vendorKind: 'event',
        name: uniqueName,
        description: 'Automated E2E verification event vendor — auto-deleted after test.',
        businessTypes: ['restaurant'],
        contactName: 'E2E Event Organizer',
        contactEmail: applicant.email,
        contactPhone: '0123456789',
      };

      // 1. Abnormal Gate: unverified phone MUST be blocked with 403 PHONE_VERIFICATION_REQUIRED
      const unverifiedRes = await req(request, 'POST', '/api/vendors', applicant.cookieHeader, eventPayload);
      expect(unverifiedRes.status(), 'Event vendor without verified phone must return 403').toBe(403);
      const unverifiedJson = await unverifiedRes.json();
      expect(unverifiedJson.error?.code ?? unverifiedJson.code).toBe('PHONE_VERIFICATION_REQUIRED');

      // 2. Verify phone on applicant via server-managed RPC, then submit Event Vendor registration
      const uniquePhone = `+6019${String(Date.now()).slice(-7)}`;
      const { error: phoneErr } = await db.rpc('promote_to_phone_verified', {
        p_user_id: applicant.userId,
        p_phone: uniquePhone,
      });
      expect(phoneErr, `Failed to promote temp user phone verified: ${phoneErr?.message}`).toBeNull();

      const createRes = await req(request, 'POST', '/api/vendors', applicant.cookieHeader, eventPayload);
      expect(createRes.status(), `Event vendor registration failed: ${await createRes.text()}`).toBe(201);
      const createJson = await createRes.json();
      const vendor = createJson.data ?? createJson;
      createdVendorId = vendor.id as string;
      expect(createdVendorId, 'Created event vendor ID missing').toBeTruthy();
      expect(vendor.status, 'New event vendor must start in pending status').toBe('pending');
      expect(vendor.kind, 'New event vendor kind must be event').toBe('event');

      // 3. Verify Event Vendor creates NO physical shop outlets
      const { data: outlets } = await db.from('outlets').select('id').eq('vendor_id', createdVendorId);
      expect((outlets ?? []).length, 'Event vendor registration must not create physical shop outlets').toBe(0);

      // 4. Double-submit guard: 2nd submission MUST return 409 DUPLICATE
      const dupRes = await req(request, 'POST', '/api/vendors', applicant.cookieHeader, {
        ...eventPayload,
        name: `${uniqueName} Duplicate`,
      });
      expect(dupRes.status(), 'Duplicate event vendor registration must return 409').toBe(409);

      // 5. Public Visibility Isolation: pending event vendor MUST NOT appear to guests or other customers
      for (const cookie of [undefined, customerObserver.cookieHeader]) {
        const pubRes = await req(request, 'GET', `/api/vendors?q=${encodeURIComponent(uniqueName)}`, cookie);
        expect(pubRes.status()).toBe(200);
        const pubJson = await pubRes.json();
        const rows = (pubJson.data ?? pubJson) as Array<{ id: string }>;
        expect(
          rows.some((r) => r.id === createdVendorId),
          'Pending event vendor must NEVER be visible in public /api/vendors',
        ).toBe(false);
      }

      // 6. Pending event vendor can load /vendor/dashboard without crashing
      const dashRes = await req(request, 'GET', '/vendor/dashboard', applicant.cookieHeader);
      expect([200, 302, 307], 'Pending event vendor /vendor/dashboard must not 5xx').toContain(dashRes.status());
    } finally {
      await cleanupTempVendorAndUser(db, applicant.userId, createdVendorId);
    }
  });
});
