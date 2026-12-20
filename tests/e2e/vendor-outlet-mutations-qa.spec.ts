import { readFileSync } from 'node:fs';
import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { expect, test, type APIRequestContext } from '@playwright/test';
import { signVoucherStoreToken } from '../../lib/vouchers/store-token';

const OWNER_EMAIL = 'vendor.owner@demo.local';
const MANAGER_EMAIL = 'outlet.manager@demo.local';
const CUSTOMER_EMAIL = 'customer1@demo.local';
const OTHER_VENDOR_OUTLET_FAKE = '00000000-0000-4000-8000-000000000099';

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

async function resolveOwnerScope(db: SupabaseClient, ownerUserId: string) {
  const { data: owned } = await db
    .from('vendors')
    .select('id')
    .eq('owner_id', ownerUserId)
    .eq('status', 'approved')
    .limit(1);
  const vendorId = owned?.[0]?.id as string | undefined;
  expect(vendorId, 'No approved vendor found for vendor.owner@demo.local').toBeTruthy();

  const { data: outlets } = await db
    .from('outlets')
    .select('id, status, operating_hours')
    .eq('vendor_id', vendorId as string)
    .eq('status', 'active')
    .limit(5);
  expect(outlets && outlets.length > 0, 'No active outlets found for owner vendor').toBeTruthy();
  return { vendorId: vendorId as string, outlet: outlets![0] };
}

async function resolveManagerScope(db: SupabaseClient, managerUserId: string, preferredVendorId?: string) {
  const { data: rows } = await db
    .from('outlet_managers')
    .select('outlet_id, outlets!inner(id, vendor_id, status, operating_hours)')
    .eq('user_id', managerUserId);
  const list = (rows ?? []) as Array<{
    outlet_id: string;
    outlets: { id: string; vendor_id: string; status: string; operating_hours: unknown } | Array<{ id: string; vendor_id: string; status: string; operating_hours: unknown }>;
  }>;
  const flattened = list.map((r) => {
    const o = Array.isArray(r.outlets) ? r.outlets[0] : r.outlets;
    return { outletId: r.outlet_id, vendorId: o.vendor_id, status: o.status, operatingHours: o.operating_hours };
  });
  const chosen = (preferredVendorId
    ? flattened.find((item) => item.vendorId === preferredVendorId && item.status === 'active')
    : undefined)
    ?? flattened.find((item) => item.status === 'active')
    ?? flattened[0];
  expect(chosen, 'No managed outlet found for outlet.manager@demo.local').toBeTruthy();
  return chosen;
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

test.describe('Vendor & Outlet Self-Cleaning Real Mutations & Concurrency QA', () => {
  test.setTimeout(180_000);

  test('M1. Outlet Soft-Close & Reopen State Machine (with strict restore)', async ({ request }) => {
    const db = getServiceDb();
    const owner = await createAuthCookieHeader(OWNER_EMAIL);
    const { vendorId, outlet } = await resolveOwnerScope(db, owner.userId);
    const originalStatus = outlet.status as string;

    try {
      // 1. Soft close outlet
      const closeRes = await req(request, 'DELETE', `/api/vendors/${vendorId}/outlets/${outlet.id}`, owner.cookieHeader);
      expect(closeRes.status(), 'Owner DELETE outlet should soft-close with 200').toBe(200);
      const closeJson = await closeRes.json();
      expect(closeJson.data?.status ?? closeJson.status).toBe('closed');

      const { data: closedRow } = await db.from('outlets').select('status').eq('id', outlet.id).single();
      expect(closedRow?.status).toBe('closed');

      // 2. Reopen via batch activate
      const reopenRes = await req(request, 'POST', `/api/vendors/${vendorId}/batch`, owner.cookieHeader, {
        entity: 'outlets',
        action: 'activate',
        ids: [outlet.id],
      });
      expect(reopenRes.status(), 'Owner batch activate outlet should return 200').toBe(200);

      const { data: reopenedRow } = await db.from('outlets').select('status').eq('id', outlet.id).single();
      expect(reopenedRow?.status).toBe('active');
    } finally {
      await db.from('outlets').update({ status: originalStatus }).eq('id', outlet.id);
    }
  });

  test('M2. Operating Hours Write RBAC (Manager 200 Persisted vs Owner 403)', async ({ request }) => {
    const db = getServiceDb();
    const owner = await createAuthCookieHeader(OWNER_EMAIL);
    const manager = await createAuthCookieHeader(MANAGER_EMAIL);
    const ownerScope = await resolveOwnerScope(db, owner.userId);
    const mgrScope = await resolveManagerScope(db, manager.userId, ownerScope.vendorId);
    const originalHours = mgrScope.operatingHours;

    try {
      const nextHours = {
        monday: { open: '09:30', close: '18:30', closed: false },
        tuesday: { open: '09:30', close: '18:30', closed: false },
      };

      // Manager CAN update operating hours
      const mgrPatch = await req(
        request,
        'PATCH',
        `/api/vendors/${mgrScope.vendorId}/outlets/${mgrScope.outletId}`,
        manager.cookieHeader,
        { operatingHours: nextHours },
      );
      expect(mgrPatch.status(), 'Outlet Manager PATCH operatingHours must succeed with 200').toBe(200);

      const { data: persisted } = await db
        .from('outlets')
        .select('operating_hours')
        .eq('id', mgrScope.outletId)
        .single();
      expect((persisted?.operating_hours as Record<string, { open?: string }>)?.monday?.open).toBe('09:30');

      // Manager CANNOT update owner-only fields like outlet name
      const mgrForbidden = await req(
        request,
        'PATCH',
        `/api/vendors/${mgrScope.vendorId}/outlets/${mgrScope.outletId}`,
        manager.cookieHeader,
        { name: 'Unauthorized Rename Attempt' },
      );
      expect(mgrForbidden.status(), 'Outlet Manager PATCH name must return 403').toBe(403);

      // Owner CANNOT update operating hours (Manager-only boundary)
      if (mgrScope.vendorId === ownerScope.vendorId) {
        const ownerForbidden = await req(
          request,
          'PATCH',
          `/api/vendors/${mgrScope.vendorId}/outlets/${mgrScope.outletId}`,
          owner.cookieHeader,
          { operatingHours: { monday: { open: '10:00', close: '19:00', closed: false } } },
        );
        expect(ownerForbidden.status(), 'Vendor Owner PATCH operatingHours must return 403').toBe(403);
      }
    } finally {
      await db.from('outlets').update({ operating_hours: originalHours }).eq('id', mgrScope.outletId);
    }
  });

  test('M3. Products CRUD + Batch Archive/Restore + Owner Write Guard (self-cleaning)', async ({ request }) => {
    const db = getServiceDb();
    const owner = await createAuthCookieHeader(OWNER_EMAIL);
    const manager = await createAuthCookieHeader(MANAGER_EMAIL);
    const ownerScope = await resolveOwnerScope(db, owner.userId);
    const mgrScope = await resolveManagerScope(db, manager.userId, ownerScope.vendorId);

    const { data: cat } = await db.from('categories').select('id').eq('slug', 'retail').maybeSingle();
    const fallbackCat = cat ?? (await db.from('categories').select('id').limit(1).single()).data;
    expect(fallbackCat?.id, 'At least one category must exist').toBeTruthy();

    const uniqueName = `E2E-QA Temp Product ${Date.now()}`;
    const createPayload = {
      name: uniqueName,
      description: 'Automated E2E verification product — auto-deleted after test.',
      basePrice: 25,
      productType: 'product',
      requiresBooking: false,
      categoryId: fallbackCat!.id,
      outletId: mgrScope.outletId,
      availableStock: 10,
      submissionMode: 'draft',
    };

    // Owner cannot create products when outlet manager boundary applies on approved vendor
    if (mgrScope.vendorId === ownerScope.vendorId) {
      const ownerCreate = await req(
        request,
        'POST',
        `/api/vendors/${mgrScope.vendorId}/products`,
        owner.cookieHeader,
        createPayload,
      );
      expect(ownerCreate.status(), 'Vendor Owner POST /products must be blocked with 403').toBe(403);
    }

    let createdProductId: string | undefined;
    try {
      // Manager creates product
      const createRes = await req(
        request,
        'POST',
        `/api/vendors/${mgrScope.vendorId}/products`,
        manager.cookieHeader,
        createPayload,
      );
      expect(createRes.status(), `Manager POST /products failed: ${await createRes.text()}`).toBe(201);
      const createJson = await createRes.json();
      createdProductId = createJson.data?.id ?? createJson.id;
      expect(createdProductId, 'Created product ID missing').toBeTruthy();

      // Manager updates price
      const patchRes = await req(
        request,
        'PATCH',
        `/api/vendors/${mgrScope.vendorId}/products/${createdProductId}`,
        manager.cookieHeader,
        { basePrice: 32.5 },
      );
      expect(patchRes.status(), 'Manager PATCH /products/[id] must return 200').toBe(200);

      // Manager archives via batch
      const archiveRes = await req(
        request,
        'POST',
        `/api/vendors/${mgrScope.vendorId}/batch`,
        manager.cookieHeader,
        { entity: 'products', action: 'archive', ids: [createdProductId] },
      );
      expect(archiveRes.status(), 'Manager batch archive product must return 200').toBe(200);
      const { data: archivedRow } = await db.from('products').select('status').eq('id', createdProductId!).single();
      expect(archivedRow?.status).toBe('archived');

      // Manager cannot batch-restore an unapproved draft product directly to active (moderation guard)
      const draftRestoreRes = await req(
        request,
        'POST',
        `/api/vendors/${mgrScope.vendorId}/batch`,
        manager.cookieHeader,
        { entity: 'products', action: 'restore', ids: [createdProductId] },
      );
      expect(draftRestoreRes.status(), 'Batch restore on unapproved draft must return 200 with skipped=1').toBe(200);
      const draftRestoreJson = await draftRestoreRes.json();
      expect(draftRestoreJson.data?.updated ?? draftRestoreJson.updated).toBe(0);
      expect(draftRestoreJson.data?.skipped ?? draftRestoreJson.skipped).toBe(1);

      // Once approved, batch restore transitions archived -> active cleanly
      await db.from('products').update({ review_status: 'approved' }).eq('id', createdProductId!);
      const restoreRes = await req(
        request,
        'POST',
        `/api/vendors/${mgrScope.vendorId}/batch`,
        manager.cookieHeader,
        { entity: 'products', action: 'restore', ids: [createdProductId] },
      );
      expect(restoreRes.status(), 'Manager batch restore approved product must return 200').toBe(200);
      const { data: restoredRow } = await db.from('products').select('status').eq('id', createdProductId!).single();
      expect(restoredRow?.status).toBe('active');
    } finally {
      if (createdProductId) {
        const { data: variants } = await db.from('product_variants').select('id').eq('product_id', createdProductId);
        const variantIds = (variants ?? []).map((v) => v.id as string);
        if (variantIds.length) {
          await db.from('inventory').delete().in('variant_id', variantIds);
          await db.from('product_variants').delete().in('id', variantIds);
        }
        await db.from('outlet_offers').delete().eq('product_id', createdProductId);
        await db.from('media_assets').delete().eq('product_id', createdProductId);
        await db.from('products').delete().eq('id', createdProductId);
      }
    }
  });

  test('M4. Voucher Store Redemption Atomic Concurrency & Resolve Read-Only Parity', async ({ request }) => {
    const db = getServiceDb();
    const manager = await createAuthCookieHeader(MANAGER_EMAIL);
    const customer = await createAuthCookieHeader(CUSTOMER_EMAIL);
    const mgrScope = await resolveManagerScope(db, manager.userId);

    const tokenSecret = localEnv('VOUCHER_STORE_TOKEN_SECRET') || localEnv('TICKET_QR_SECRET');
    test.skip(!tokenSecret, 'VOUCHER_STORE_TOKEN_SECRET / TICKET_QR_SECRET not set in runtime environment');

    const code = `E2EQA${Date.now().toString().slice(-6)}`;
    let voucherId: string | undefined;
    let claimId: string | undefined;

    try {
      const { data: voucher, error: vErr } = await db
        .from('vouchers')
        .insert({
          vendor_id: mgrScope.vendorId,
          outlet_id: mgrScope.outletId,
          code,
          name: 'E2E-QA Concurrency Test Voucher',
          voucher_type: 'fixed',
          discount_value: 5,
          min_spend: 0,
          max_uses: 5,
          uses_count: 0,
          per_customer_limit: 1,
          redemption_mode: 'both',
          is_active: true,
          review_status: 'approved',
          valid_from: new Date(Date.now() - 3600_000).toISOString(),
          valid_until: new Date(Date.now() + 86400_000).toISOString(),
        })
        .select('id')
        .single();
      expect(vErr, `Failed to seed temp voucher: ${vErr?.message}`).toBeNull();
      voucherId = voucher!.id as string;

      const { data: claim, error: cErr } = await db
        .from('customer_voucher_claims')
        .insert({
          user_id: customer.userId,
          voucher_id: voucherId,
          status: 'claimed',
          expires_at: new Date(Date.now() + 86400_000).toISOString(),
        })
        .select('id')
        .single();
      expect(cErr, `Failed to seed temp claim: ${cErr?.message}`).toBeNull();
      claimId = claim!.id as string;

      const token = signVoucherStoreToken(
        {
          claimId,
          voucherId,
          outletId: mgrScope.outletId,
          exp: Math.floor(Date.now() / 1000) + 600,
        },
        tokenSecret,
      );

      // 1. Resolve MUST return 200 and NOT consume the claim
      const resolveRes = await req(
        request,
        'POST',
        `/api/vendors/${mgrScope.vendorId}/scanner/resolve`,
        manager.cookieHeader,
        { rawValue: token, outletId: mgrScope.outletId },
      );
      expect(resolveRes.status(), `Scanner resolve failed: ${await resolveRes.text()}`).toBe(200);
      const resolveJson = await resolveRes.json();
      expect(resolveJson.data?.kind ?? resolveJson.kind).toBe('voucher');

      const { data: afterResolve } = await db
        .from('customer_voucher_claims')
        .select('status')
        .eq('id', claimId)
        .single();
      expect(afterResolve?.status, 'Scanner resolve must NEVER consume voucher claim').toBe('claimed');

      // 2. Concurrent double-redeem race: fire 3 simultaneous redemptions
      const raceResponses = await Promise.all([
        req(request, 'POST', `/api/vendors/${mgrScope.vendorId}/scanner/redeem-voucher`, manager.cookieHeader, {
          token,
          outletId: mgrScope.outletId,
        }),
        req(request, 'POST', `/api/vendors/${mgrScope.vendorId}/scanner/redeem-voucher`, manager.cookieHeader, {
          token,
          outletId: mgrScope.outletId,
        }),
        req(request, 'POST', `/api/vendors/${mgrScope.vendorId}/scanner/redeem-voucher`, manager.cookieHeader, {
          token,
          outletId: mgrScope.outletId,
        }),
      ]);

      const statuses = raceResponses.map((r) => r.status());
      const okCount = statuses.filter((s) => s === 200).length;
      const conflictCount = statuses.filter((s) => s === 409).length;
      const serverErrors = statuses.filter((s) => s >= 500).length;

      expect(serverErrors, `Concurrent redeem must never 500; got statuses=${statuses.join(',')}`).toBe(0);
      expect(okCount, `Exactly 1 concurrent redeem must succeed; got statuses=${statuses.join(',')}`).toBe(1);
      expect(conflictCount, `Other 2 concurrent redeems must reject with 409; got statuses=${statuses.join(',')}`).toBe(2);

      const { data: afterRedeem } = await db
        .from('customer_voucher_claims')
        .select('status')
        .eq('id', claimId)
        .single();
      expect(afterRedeem?.status).toBe('redeemed');

      // 3. Cross-channel limit (migration 20261220151500): in-store redemption must block online /api/vouchers/validate
      const { data: outletProduct } = await db
        .from('products')
        .select('id')
        .eq('vendor_id', mgrScope.vendorId)
        .eq('outlet_id', mgrScope.outletId)
        .eq('status', 'active')
        .eq('review_status', 'approved')
        .limit(1)
        .maybeSingle();
      if (outletProduct?.id) {
        const validateRes = await req(request, 'POST', '/api/vouchers/validate', customer.cookieHeader, {
          code,
          cartSubtotal: 100,
          vendorId: mgrScope.vendorId,
          items: [{ productId: outletProduct.id, outletId: mgrScope.outletId, quantity: 1, unitPrice: 100 }],
          intent: 'apply',
        });
        expect(validateRes.status(), 'Online voucher validate must return 200').toBe(200);
        const validateJson = await validateRes.json();
        const payload = validateJson.data ?? validateJson;
        expect(payload.valid, 'Online validate must reject voucher already used in-store (per_customer_limit=1)').toBe(false);
        expect(String(payload.reason ?? '')).toMatch(/per-customer limit/i);
      }

      // 4. Cross-channel limit in redeem_store_voucher: a 2nd claim for the same customer must be rejected with 409
      const { data: secondClaim, error: secondClaimErr } = await db
        .from('customer_voucher_claims')
        .insert({
          user_id: customer.userId,
          voucher_id: voucherId,
          status: 'claimed',
          expires_at: new Date(Date.now() + 86400_000).toISOString(),
        })
        .select('id')
        .single();
      if (!secondClaimErr && secondClaim?.id) {
        const secondToken = signVoucherStoreToken(
          {
            claimId: secondClaim.id as string,
            voucherId,
            outletId: mgrScope.outletId,
            exp: Math.floor(Date.now() / 1000) + 600,
          },
          tokenSecret,
        );
        const secondRedeemRes = await req(
          request,
          'POST',
          `/api/vendors/${mgrScope.vendorId}/scanner/redeem-voucher`,
          manager.cookieHeader,
          { token: secondToken, outletId: mgrScope.outletId },
        );
        expect(secondRedeemRes.status(), 'Second claim for same customer must be blocked by per_customer_limit with 409').toBe(409);
        const secondBody = await secondRedeemRes.json();
        expect(secondBody.error?.code ?? secondBody.code).toBe('STORE_REDEMPTION_CUSTOMER_LIMIT_REACHED');
      }
    } finally {
      if (voucherId) {
        await db.from('voucher_store_redemptions').delete().eq('voucher_id', voucherId);
        await db.from('voucher_redemptions').delete().eq('voucher_id', voucherId);
        await db.from('voucher_events').delete().eq('voucher_id', voucherId);
        await db.from('customer_voucher_claims').delete().eq('voucher_id', voucherId);
        await db.from('vouchers').delete().eq('id', voucherId);
      }
    }
  });

  test('M5. Scanner Security Boundaries (Expired / Tampered / Foreign Outlet Token)', async ({ request }) => {
    const db = getServiceDb();
    const manager = await createAuthCookieHeader(MANAGER_EMAIL);
    const mgrScope = await resolveManagerScope(db, manager.userId);
    const tokenSecret = localEnv('VOUCHER_STORE_TOKEN_SECRET') || localEnv('TICKET_QR_SECRET');
    test.skip(!tokenSecret, 'VOUCHER_STORE_TOKEN_SECRET / TICKET_QR_SECRET not set in runtime environment');

    // Snapshot redemption count before probes
    const beforeStats = await req(request, 'GET', `/api/vendors/${mgrScope.vendorId}/redemptions`, manager.cookieHeader);
    expect(beforeStats.status()).toBe(200);
    const beforeJson = await beforeStats.json();

    // 1. Expired voucher store token
    const expiredToken = signVoucherStoreToken(
      {
        claimId: '00000000-0000-4000-8000-000000000011',
        voucherId: '00000000-0000-4000-8000-000000000012',
        outletId: mgrScope.outletId,
        exp: Math.floor(Date.now() / 1000) - 60,
      },
      tokenSecret,
    );
    const expiredRes = await req(
      request,
      'POST',
      `/api/vendors/${mgrScope.vendorId}/scanner/resolve`,
      manager.cookieHeader,
      { rawValue: expiredToken, outletId: mgrScope.outletId },
    );
    expect(expiredRes.status()).toBe(400);

    // 2. Tampered signature token
    const tamperedToken = `${expiredToken.slice(0, -4)}AAAA`;
    const tamperedRes = await req(
      request,
      'POST',
      `/api/vendors/${mgrScope.vendorId}/scanner/redeem-voucher`,
      manager.cookieHeader,
      { token: tamperedToken, outletId: mgrScope.outletId },
    );
    expect(tamperedRes.status()).toBe(400);

    // 3. Foreign outlet scope on redeem-voucher
    const foreignRes = await req(
      request,
      'POST',
      `/api/vendors/${mgrScope.vendorId}/scanner/redeem-voucher`,
      manager.cookieHeader,
      { token: expiredToken, outletId: OTHER_VENDOR_OUTLET_FAKE },
    );
    expect(foreignRes.status()).toBe(403);

    // Verify redemption stats untouched
    const afterStats = await req(request, 'GET', `/api/vendors/${mgrScope.vendorId}/redemptions`, manager.cookieHeader);
    expect(afterStats.status()).toBe(200);
    const afterJson = await afterStats.json();
    expect(afterJson.data?.summary?.total ?? afterJson.summary?.total).toBe(
      beforeJson.data?.summary?.total ?? beforeJson.summary?.total,
    );
  });

  test('M6. Outlet Manager Invitation State Guard (409 Already Assigned & Manager 403)', async ({ request }) => {
    const db = getServiceDb();
    const owner = await createAuthCookieHeader(OWNER_EMAIL);
    const manager = await createAuthCookieHeader(MANAGER_EMAIL);
    const ownerScope = await resolveOwnerScope(db, owner.userId);
    const mgrScope = await resolveManagerScope(db, manager.userId, ownerScope.vendorId);

    // Manager CANNOT send outlet manager invitations
    const mgrInvite = await req(
      request,
      'POST',
      `/api/vendors/${mgrScope.vendorId}/outlet-manager-invitations`,
      manager.cookieHeader,
      { outletId: mgrScope.outletId, email: 'new.manager@demo.local' },
    );
    expect(mgrInvite.status(), 'Outlet Manager inviting another manager must return 403').toBe(403);

    // Owner inviting to an already-assigned outlet MUST return 409 OUTLET_ALREADY_ASSIGNED
    if (mgrScope.vendorId === ownerScope.vendorId) {
      const duplicateInvite = await req(
        request,
        'POST',
        `/api/vendors/${mgrScope.vendorId}/outlet-manager-invitations`,
        owner.cookieHeader,
        { outletId: mgrScope.outletId, email: 'another.manager@demo.local' },
      );
      expect(duplicateInvite.status(), 'Inviting to an already-assigned outlet must return 409').toBe(409);
      const body = await duplicateInvite.json();
      expect(body.error?.code ?? body.code).toBe('OUTLET_ALREADY_ASSIGNED');
    }
  });
});
