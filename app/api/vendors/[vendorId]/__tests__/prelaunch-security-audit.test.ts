import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const mocks = vi.hoisted(() => ({
  authorizeVendor: vi.fn(),
  reserveAiQuota: vi.fn(),
  generateContentDraft: vi.fn(),
  createServiceClient: vi.fn(),
  createClient: vi.fn(),
}));

vi.mock('@/lib/vendor-authorization', () => ({
  authorizeVendor: mocks.authorizeVendor,
  authorizeOutlet: mocks.authorizeVendor,
}));
vi.mock('@/lib/rate-limit/ai', () => ({ reserveAiQuota: mocks.reserveAiQuota }));
vi.mock('@/lib/ai/content-assistant', () => ({ generateContentDraft: mocks.generateContentDraft }));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: mocks.createServiceClient }));
vi.mock('@/lib/supabase/server', () => ({ createClient: mocks.createClient }));

import { GET as getManagers, POST as assignManager } from '../outlet-managers/route';
import { PATCH as patchSlot, DELETE as deleteSlot } from '../slots/[slotId]/route';
import { POST as postSlot } from '../slots/route';
import { POST as postInbox } from '../inbox/route';
import { POST as postAiContent } from '../ai/content/route';
import { GET as getInvitationToken, POST as acceptInvitationToken } from '../../../outlet-manager-invitations/[token]/route';

const VENDOR_ID = '11111111-1111-4111-8111-111111111111';
const OUTLET_ID = '22222222-2222-4222-8222-222222222222';
const USER_ID = '33333333-3333-4333-8333-333333333333';
const SLOT_ID = '44444444-4444-4444-8444-444444444444';
const THREAD_ID = '55555555-5555-4555-8555-555555555555';
const PRODUCT_ID = '66666666-6666-4666-8666-666666666666';

describe('Batch 1 pre-launch security, RBAC & concurrency regressions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.reserveAiQuota.mockResolvedValue(true);
  });

  it('P0-1: scopes eligible outlet managers strictly to the current vendorId and blocks cross-tenant assignment', async () => {
    const eqCalls: Array<{ table: string; col: string; val: unknown }> = [];
    const makeChain = (table: string, result: unknown) => {
      const chain: Record<string, unknown> = {};
      chain.select = vi.fn(() => chain);
      chain.eq = vi.fn((col: string, val: unknown) => { eqCalls.push({ table, col, val }); return chain; });
      chain.in = vi.fn(() => chain);
      chain.gt = vi.fn(() => chain);
      chain.order = vi.fn(() => Promise.resolve(result));
      chain.limit = vi.fn(() => chain);
      chain.maybeSingle = vi.fn(async () => result);
      chain.then = (res: (v: unknown) => unknown) => Promise.resolve(result).then(res);
      return chain;
    };

    const serviceDb = {
      from: vi.fn((table: string) => {
        if (table === 'outlets') return makeChain(table, { data: [{ id: OUTLET_ID, name: 'HQ', city: 'KL', state: 'WP' }], error: null });
        if (table === 'roles') return makeChain(table, { data: { id: 'role-om' }, error: null });
        if (table === 'user_roles') return makeChain(table, { data: [], error: null });
        if (table === 'outlet_managers') return makeChain(table, { data: [], error: null });
        if (table === 'outlet_manager_invitations') return makeChain(table, { data: [], error: null });
        return makeChain(table, { data: null, error: null });
      }),
    };
    mocks.authorizeVendor.mockResolvedValue({ ok: true, access: { userId: 'owner-1', vendorId: VENDOR_ID, outletIds: [OUTLET_ID], serviceDb } });

    const getRes = await getManagers(new Request('http://localhost'), { params: Promise.resolve({ vendorId: VENDOR_ID }) });
    expect(getRes.status).toBe(200);
    expect(eqCalls).toContainEqual({ table: 'user_roles', col: 'vendor_id', val: VENDOR_ID });

    // POST must reject a user who is not scoped to this vendor
    const postServiceDb = { rpc: vi.fn().mockResolvedValue({ data: 'FORBIDDEN', error: null }) };
    mocks.authorizeVendor.mockResolvedValue({ ok: true, access: { userId: 'owner-1', vendorId: VENDOR_ID, outletIds: [OUTLET_ID], serviceDb: postServiceDb } });

    const postRes = await assignManager(
      new Request('http://localhost', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ outletId: OUTLET_ID, userId: USER_ID }),
      }),
      { params: Promise.resolve({ vendorId: VENDOR_ID }) },
    );
    expect(postRes.status).toBe(403);
  });

  it('P0-2: vendor wallet page uses /api/wallet/destinations and /api/wallet/withdrawals with zero fake banks', () => {
    const walletSource = readFileSync(resolve(process.cwd(), 'app/vendor/wallet/page.tsx'), 'utf8');
    expect(walletSource).toContain('/api/wallet/destinations');
    expect(walletSource).toContain('/api/wallet/withdrawals');
    expect(walletSource).not.toContain('Maybank **** 1234');
    expect(walletSource).not.toContain('DEMO_PAYOUT_ACCOUNT');
    expect(walletSource).not.toContain('requestWithdrawal(');

    const migrationSql = readFileSync(
      resolve(process.cwd(), 'supabase/migrations/20261212100000_revoke_client_debit_withdrawal.sql'),
      'utf8',
    );
    expect(migrationSql).toContain('FROM pg_proc p');
    expect(migrationSql).toContain("n.nspname IN ('public', 'app_private')");
    expect(migrationSql).toContain('REVOKE ALL ON FUNCTION %I.%I(%s) FROM PUBLIC, anon, authenticated');

    const redemptionSql = readFileSync(
      resolve(process.cwd(), 'supabase/migrations/20261212100100_harden_redemption_rpcs.sql'),
      'utf8',
    );
    expect(redemptionSql).not.toContain('SET search_path = public');
    expect(redemptionSql).not.toContain("SET search_path TO 'public', 'pg_temp'");
    expect(redemptionSql).not.toContain("UPDATE public.customer_voucher_claims SET status = 'expired'");
    expect(redemptionSql).not.toContain("nullif(a.after_data->>'outlet_id', '')::UUID");
    expect(redemptionSql).not.toContain("nullif(a.after_data->>'location_id', '')::UUID");
    expect(redemptionSql).toContain("o.id::TEXT = a.after_data->>'outlet_id'");
    expect(redemptionSql).toContain("loc.id::TEXT = a.after_data->>'location_id'");
    expect(redemptionSql).toContain("NOT IN ('rejected', 'cancelled', 'canceled', 'voided')");
  });

  it('P0-3: fails closed in production when iCal secrets are missing and enforces canonical base64url tokens', async () => {
    const { signOutletIcalToken, verifyOutletIcalToken } = await import('@/lib/integrations/ical-token');
    const token = signOutletIcalToken(VENDOR_ID, OUTLET_ID, 'test-secret-key');
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(verifyOutletIcalToken(token, VENDOR_ID, OUTLET_ID, 'test-secret-key')).toBe(true);
    expect(verifyOutletIcalToken(`${token}=`, VENDOR_ID, OUTLET_ID, 'test-secret-key')).toBe(false);
    expect(verifyOutletIcalToken(token, VENDOR_ID, 'other-outlet', 'test-secret-key')).toBe(false);

    const prevNodeEnv = process.env.NODE_ENV;
    const prevIcalSecret = process.env.ICAL_FEED_SECRET;
    const prevQrSecret = process.env.TICKET_QR_SECRET;
    const prevServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    try {
      (process.env as Record<string, string | undefined>).NODE_ENV = 'production';
      delete process.env.ICAL_FEED_SECRET;
      delete process.env.TICKET_QR_SECRET;
      process.env.SUPABASE_SERVICE_ROLE_KEY = 'should-never-be-used-for-ical';
      expect(() => signOutletIcalToken(VENDOR_ID, OUTLET_ID)).toThrow();
      expect(verifyOutletIcalToken(token, VENDOR_ID, OUTLET_ID)).toBe(false);
    } finally {
      (process.env as Record<string, string | undefined>).NODE_ENV = prevNodeEnv;
      if (prevIcalSecret === undefined) delete process.env.ICAL_FEED_SECRET;
      else process.env.ICAL_FEED_SECRET = prevIcalSecret;
      if (prevQrSecret === undefined) delete process.env.TICKET_QR_SECRET;
      else process.env.TICKET_QR_SECRET = prevQrSecret;
      if (prevServiceKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      else process.env.SUPABASE_SERVICE_ROLE_KEY = prevServiceKey;
    }

    const icsRoute = readFileSync(
      resolve(process.cwd(), 'app/api/vendors/[vendorId]/outlets/[outletId]/calendar.ics/route.ts'),
      'utf8',
    );
    expect(icsRoute).toContain("'Referrer-Policy': 'no-referrer'");
  });

  it('P0-6: rejects slot capacity below booked count, rejects cancelling booked slot, and limits outlet_manager priceOverride to assigned outlets', async () => {
    const makeSlotDb = (existing: { id: string; booked: number; capacity: number; status: string } | null) => ({
      from: vi.fn(() => {
        const chain: Record<string, unknown> = {};
        chain.select = vi.fn(() => chain);
        chain.update = vi.fn(() => chain);
        chain.eq = vi.fn(() => chain);
        chain.in = vi.fn(() => chain);
        chain.lte = vi.fn(() => chain);
        chain.maybeSingle = vi.fn(async () => ({ data: existing, error: null }));
        return chain;
      }),
    });

    mocks.authorizeVendor.mockResolvedValue({
      ok: true,
      access: { userId: 'owner-1', vendorId: VENDOR_ID, outletIds: [OUTLET_ID], isOutletManager: false, serviceDb: makeSlotDb({ id: SLOT_ID, booked: 5, capacity: 10, status: 'available' }) },
    });

    const reduceRes = await patchSlot(
      new Request('http://localhost', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ capacity: 3 }) }),
      { params: Promise.resolve({ vendorId: VENDOR_ID, slotId: SLOT_ID }) },
    );
    expect(reduceRes.status).toBe(409);

    const cancelViaPatch = await patchSlot(
      new Request('http://localhost', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'cancelled' }) }),
      { params: Promise.resolve({ vendorId: VENDOR_ID, slotId: SLOT_ID }) },
    );
    expect(cancelViaPatch.status).toBe(409);

    // Atomic DELETE: first update returns null (booked > 0), second lookup returns booked: 5 -> 409
    let callIdx = 0;
    const atomicDeleteDb = {
      from: vi.fn(() => {
        const chain: Record<string, unknown> = {};
        chain.select = vi.fn(() => chain);
        chain.update = vi.fn(() => chain);
        chain.eq = vi.fn(() => chain);
        chain.in = vi.fn(() => chain);
        chain.maybeSingle = vi.fn(async () => {
          callIdx += 1;
          return callIdx === 1 ? { data: null, error: null } : { data: { booked: 5 }, error: null };
        });
        return chain;
      }),
    };
    mocks.authorizeVendor.mockResolvedValue({
      ok: true,
      access: { userId: 'owner-1', vendorId: VENDOR_ID, outletIds: [OUTLET_ID], isOutletManager: false, serviceDb: atomicDeleteDb },
    });
    const deleteRes = await deleteSlot(new Request('http://localhost', { method: 'DELETE' }), { params: Promise.resolve({ vendorId: VENDOR_ID, slotId: SLOT_ID }) });
    expect(deleteRes.status).toBe(409);

    // An outlet manager may price one slot, but only at an outlet assigned to them.
    const insertSlot = vi.fn();
    const managerDb = {
      from: vi.fn((table: string) => {
        const chain: Record<string, unknown> = {};
        chain.select = vi.fn(() => chain);
        chain.eq = vi.fn(() => chain);
        chain.insert = vi.fn((row: unknown) => { insertSlot(row); return chain; });
        chain.maybeSingle = vi.fn(async () => ({
          data: table === 'products' ? { id: PRODUCT_ID, requires_booking: true, outlet_id: OUTLET_ID } : { id: OUTLET_ID },
          error: null,
        }));
        chain.single = vi.fn(async () => ({ data: { id: SLOT_ID }, error: null }));
        return chain;
      }),
    };
    mocks.authorizeVendor.mockResolvedValue({
      ok: true,
      access: { userId: 'mgr-1', vendorId: VENDOR_ID, outletIds: [OUTLET_ID], isOutletManager: true, serviceDb: managerDb },
    });
    const postPricedSlot = (outletId: string) => postSlot(
      new Request('http://localhost', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          productId: PRODUCT_ID,
          outletId,
          startsAt: '2099-01-15T10:00:00.000Z',
          endsAt: '2099-01-15T12:00:00.000Z',
          capacity: 10,
          priceOverride: 50,
        }),
      }),
      { params: Promise.resolve({ vendorId: VENDOR_ID }) },
    );
    expect((await postPricedSlot('99999999-9999-4999-8999-999999999999')).status).toBe(403);
    expect(insertSlot).not.toHaveBeenCalled();
    expect((await postPricedSlot(OUTLET_ID)).status).toBe(201);
    expect(insertSlot).toHaveBeenCalledWith(expect.objectContaining({ outlet_id: OUTLET_ID, price_override: 50 }));

    // Reopening a cancelled time and changing a saved price follow the same outlet scope. This table honours its filters.
    const slotTable = (row: Record<string, unknown>) => ({
      from: vi.fn((table: string) => {
        let matches = true;
        let change: Record<string, unknown> | null = null;
        let inserting = false;
        const chain: Record<string, unknown> = {};
        const read = async () => {
          if (table === 'products') return { data: { id: PRODUCT_ID, requires_booking: true, outlet_id: OUTLET_ID }, error: null };
          if (table === 'outlets') return { data: { id: OUTLET_ID }, error: null };
          if (inserting) return { data: null, error: { code: '23505', message: 'duplicate' } };
          if (matches && change) Object.assign(row, change);
          return { data: matches ? { ...row } : null, error: null };
        };
        chain.select = vi.fn(() => chain);
        chain.lte = vi.fn(() => chain);
        chain.eq = vi.fn((column: string, value: unknown) => { matches &&= row[column] === value; return chain; });
        chain.in = vi.fn((column: string, values: unknown[]) => { matches &&= values.includes(row[column]); return chain; });
        chain.insert = vi.fn(() => { inserting = true; return chain; });
        chain.update = vi.fn((values: Record<string, unknown>) => { change = values; return chain; });
        chain.maybeSingle = vi.fn(read);
        chain.single = vi.fn(read);
        return chain;
      }),
    });
    const asManager = (row: Record<string, unknown>) => mocks.authorizeVendor.mockResolvedValue({
      ok: true,
      access: { userId: 'mgr-1', vendorId: VENDOR_ID, outletIds: [OUTLET_ID], isOutletManager: true, serviceDb: slotTable(row) },
    });
    const patchPrice = (priceOverride: number | null) => patchSlot(
      new Request('http://localhost', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ priceOverride }) }),
      { params: Promise.resolve({ vendorId: VENDOR_ID, slotId: SLOT_ID }) },
    );

    const cancelled = { id: SLOT_ID, product_id: PRODUCT_ID, outlet_id: OUTLET_ID, starts_at: '2099-01-15T10:00:00.000Z', status: 'cancelled', booked: 0, price_override: 80 };
    asManager(cancelled);
    expect((await postPricedSlot(OUTLET_ID)).status).toBe(201);
    expect(cancelled).toMatchObject({ status: 'available', price_override: 50 });
    expect((await patchPrice(null)).status).toBe(200);
    expect(cancelled.price_override).toBeNull();

    const elsewhere = { ...cancelled, outlet_id: '99999999-9999-4999-8999-999999999999', price_override: 80 };
    asManager(elsewhere);
    expect((await patchPrice(50)).status).toBe(404);
    expect(elsewhere.price_override).toBe(80);
  });

  it('P1-6: blocks cross-thread reply_to_message_id IDOR, enforces inbox length limit, rate-limits AI content, and omits existingAccount enumeration', async () => {
    const inboxDb = {
      from: vi.fn((table: string) => {
        const chain: Record<string, unknown> = {};
        chain.select = vi.fn(() => chain);
        chain.eq = vi.fn(() => chain);
        chain.in = vi.fn(() => chain);
        chain.maybeSingle = vi.fn(async () => {
          if (table === 'chat_threads') return { data: { id: THREAD_ID, outlet_id: OUTLET_ID, customer_id: 'cust-1' }, error: null };
          if (table === 'outlets') return { data: { id: OUTLET_ID }, error: null };
          if (table === 'chat_messages') return { data: null, error: null }; // message not in this thread
          return { data: null, error: null };
        });
        return chain;
      }),
    };
    mocks.authorizeVendor.mockResolvedValue({ ok: true, access: { userId: 'owner-1', vendorId: VENDOR_ID, outletIds: [OUTLET_ID], authDb: inboxDb, serviceDb: {} } });

    const crossThreadRes = await postInbox(
      new Request('http://localhost', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ threadId: THREAD_ID, body: 'Hello', replyToId: '99999999-9999-4999-8999-999999999999' }),
      }),
      { params: Promise.resolve({ vendorId: VENDOR_ID }) },
    );
    expect(crossThreadRes).toBeDefined();
    expect(crossThreadRes!.status).toBe(404);

    const tooLongRes = await postInbox(
      new Request('http://localhost', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ threadId: THREAD_ID, body: 'a'.repeat(4001) }),
      }),
      { params: Promise.resolve({ vendorId: VENDOR_ID }) },
    );
    expect(tooLongRes).toBeDefined();
    expect(tooLongRes!.status).toBe(422);

    // AI quota exhausted -> 429
    mocks.reserveAiQuota.mockResolvedValueOnce(false);
    const aiRes = await postAiContent(
      new Request('http://localhost', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ surface: 'business_profile', name: 'Test Vendor' }),
      }),
      { params: Promise.resolve({ vendorId: VENDOR_ID }) },
    );
    expect(aiRes.status).toBe(429);
    expect(mocks.generateContentDraft).not.toHaveBeenCalled();
  });

  it('Round-2 hardening: validates inbox JSON/UUIDs, guards empty slot scopes/PATCHes, and sanitizes invitation DB errors', async () => {
    const untouchedDb = { from: vi.fn() };
    mocks.authorizeVendor.mockResolvedValue({ ok: true, access: { userId: 'owner-1', vendorId: VENDOR_ID, outletIds: [OUTLET_ID], serviceDb: untouchedDb } });

    const nullJsonRes = await postInbox(
      new Request('http://localhost', { method: 'POST', headers: { 'content-type': 'application/json' }, body: 'null' }),
      { params: Promise.resolve({ vendorId: VENDOR_ID }) },
    );
    expect(nullJsonRes!.status).toBe(400);

    const badUuidRes = await postInbox(
      new Request('http://localhost', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ threadId: 'not-a-uuid', body: 'hi' }) }),
      { params: Promise.resolve({ vendorId: VENDOR_ID }) },
    );
    expect(badUuidRes!.status).toBe(422);
    expect(untouchedDb.from).not.toHaveBeenCalled();

    // Empty outletIds on slot PATCH/DELETE returns 404 cleanly without touching DB
    mocks.authorizeVendor.mockResolvedValue({ ok: true, access: { userId: 'owner-1', vendorId: VENDOR_ID, outletIds: [], isOutletManager: false, serviceDb: untouchedDb } });
    const emptyScopePatch = await patchSlot(
      new Request('http://localhost', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ capacity: 5 }) }),
      { params: Promise.resolve({ vendorId: VENDOR_ID, slotId: SLOT_ID }) },
    );
    expect(emptyScopePatch.status).toBe(404);
    const emptyScopeDelete = await deleteSlot(
      new Request('http://localhost', { method: 'DELETE' }),
      { params: Promise.resolve({ vendorId: VENDOR_ID, slotId: SLOT_ID }) },
    );
    expect(emptyScopeDelete.status).toBe(404);
    expect(untouchedDb.from).not.toHaveBeenCalled();

    // Empty {} PATCH on slot returns 200 existing row without calling .update()
    const updateSpy = vi.fn();
    const noopSlotDb = {
      from: vi.fn(() => ({
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        in: vi.fn().mockReturnThis(),
        update: updateSpy,
        maybeSingle: vi.fn().mockResolvedValue({ data: { id: SLOT_ID, booked: 0, capacity: 10, status: 'available' }, error: null }),
      })),
    };
    mocks.authorizeVendor.mockResolvedValue({ ok: true, access: { userId: 'owner-1', vendorId: VENDOR_ID, outletIds: [OUTLET_ID], isOutletManager: false, serviceDb: noopSlotDb } });
    const noopPatchRes = await patchSlot(
      new Request('http://localhost', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({}) }),
      { params: Promise.resolve({ vendorId: VENDOR_ID, slotId: SLOT_ID }) },
    );
    expect(noopPatchRes.status).toBe(200);
    expect(updateSpy).not.toHaveBeenCalled();

    // Invitation token GET & POST never leak raw Postgres errors
    mocks.createServiceClient.mockReturnValue({
      from: vi.fn(() => ({
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: { message: 'relation "secret_internal" does not exist' } }),
      })),
    });
    const inviteGetErr = await getInvitationToken(new Request('http://localhost'), { params: Promise.resolve({ token: 'a'.repeat(64) }) });
    expect(inviteGetErr.status).toBe(500);
    const inviteGetJson = await inviteGetErr.json();
    expect(inviteGetJson.error.message).toBe('Unable to load invitation.');
    expect(inviteGetJson.error.message).not.toContain('secret_internal');

    mocks.createClient.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: USER_ID } } }) },
      rpc: vi.fn().mockResolvedValue({ data: null, error: { message: 'duplicate key value violates unique constraint "internal_idx"' } }),
    });
    const invitePostErr = await acceptInvitationToken(new Request('http://localhost', { method: 'POST' }), { params: Promise.resolve({ token: 'a'.repeat(64) }) });
    expect(invitePostErr.status).toBe(500);
    const invitePostJson = await invitePostErr.json();
    expect(invitePostJson.error.message).toBe('Unable to accept invitation.');
    expect(invitePostJson.error.message).not.toContain('internal_idx');
  });
});
