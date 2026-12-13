import { beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const mocks = vi.hoisted(() => ({
  authorizeVendor: vi.fn(),
  authorizeOutlet: vi.fn(),
  isHotelOutlet: vi.fn(),
  revalidatePublicCatalogue: vi.fn(),
}));

vi.mock('@/lib/vendor-authorization', () => ({
  authorizeVendor: mocks.authorizeVendor,
  authorizeOutlet: mocks.authorizeOutlet,
}));
vi.mock('@/lib/customer/hotel-outlet', () => ({
  isHotelOutlet: mocks.isHotelOutlet,
}));
vi.mock('@/lib/cache/revalidate-catalogue', () => ({
  revalidatePublicCatalogue: mocks.revalidatePublicCatalogue,
}));

import { GET as getBookings } from '../bookings/route';
import { GET as getSlots } from '../slots/route';
import { GET as getVoucherAnalytics } from '../vouchers/analytics/route';
import { POST as bulkVouchers } from '../vouchers/bulk/route';
import { GET as getVouchers } from '../vouchers/route';
import { GET as getOutlets } from '../outlets/route';
import { GET as getSingleOutlet } from '../outlets/[outletId]/route';

const VENDOR_ID = '11111111-1111-4111-8111-111111111111';
const OUTLET_ID = '22222222-2222-4222-8222-222222222222';
const SEEDED_BOOKING_ID = '00000000-0000-0000-0000-000000000042';

function makeQueryChain(result: unknown, hooks?: { onGte?: (c: string, v: unknown) => void; onLte?: (c: string, v: unknown) => void; onRange?: (from: number, to: number) => void; onEq?: (c: string, v: unknown) => void; onIn?: (c: string, v: unknown) => void }) {
  const chain: Record<string, unknown> = {};
  chain.select = vi.fn(() => chain);
  chain.eq = vi.fn((col: string, val: unknown) => { hooks?.onEq?.(col, val); return chain; });
  chain.neq = vi.fn(() => chain);
  chain.not = vi.fn(() => chain);
  chain.in = vi.fn((col: string, val: unknown) => { hooks?.onIn?.(col, val); return chain; });
  chain.or = vi.fn(() => chain);
  chain.ilike = vi.fn(() => chain);
  chain.gte = vi.fn((col: string, val: unknown) => { hooks?.onGte?.(col, val); return chain; });
  chain.lte = vi.fn((col: string, val: unknown) => { hooks?.onLte?.(col, val); return chain; });
  chain.order = vi.fn(() => chain);
  chain.limit = vi.fn(() => chain);
  chain.range = vi.fn((from: number, to: number) => { hooks?.onRange?.(from, to); return chain; });
  chain.single = vi.fn(async () => result);
  chain.maybeSingle = vi.fn(async () => result);
  chain.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(result).then(res, rej);
  return chain;
}

describe('Pre-launch Batch 3: multi-outlet scale, voucher pagination/bulk cap, date validation, tenant search & error boundaries', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isHotelOutlet.mockResolvedValue(false);
  });

  it('preserves full activeOutletIds array in AuthProvider instead of truncating to index 0', () => {
    const authSource = readFileSync(resolve(process.cwd(), 'components/providers/auth.tsx'), 'utf8');
    expect(authSource).toContain('setActiveOutletIds(Array.isArray(row.activeOutletIds) ? row.activeOutletIds : [])');
    expect(authSource).toContain('activeOutletIds.length > 0 ? activeOutletIds');
  });

  it('allows outlets route pageSize up to 100 and returns isAccommodationOutlet on single-outlet GET', async () => {
    let capturedRange: [number, number] | null = null;
    const outletsDb = {
      from: vi.fn((table: string) => {
        if (table === 'outlets') {
          return makeQueryChain(
            { data: [], error: null, count: 0 },
            { onRange: (from, to) => { capturedRange = [from, to]; } },
          );
        }
        return makeQueryChain({ data: [], error: null });
      }),
    };
    mocks.authorizeVendor.mockResolvedValue({
      ok: true,
      access: { userId: 'owner-1', vendorId: VENDOR_ID, outletIds: [OUTLET_ID], serviceDb: outletsDb },
    });

    const listRes = await getOutlets(
      new Request(`http://localhost/api/vendors/${VENDOR_ID}/outlets?page=1&pageSize=100`),
      { params: Promise.resolve({ vendorId: VENDOR_ID }) },
    );
    expect(listRes.status).toBe(200);
    expect(capturedRange).toEqual([0, 99]);

    const singleOutletDb = {
      from: vi.fn(() => makeQueryChain({ data: { id: OUTLET_ID, name: 'Heritage Suite', vendor_id: VENDOR_ID }, error: null })),
    };
    mocks.authorizeOutlet.mockResolvedValue({
      ok: true,
      access: { userId: 'owner-1', vendorId: VENDOR_ID, outletIds: [OUTLET_ID], serviceDb: singleOutletDb },
    });
    mocks.isHotelOutlet.mockResolvedValueOnce(true);

    const singleRes = await getSingleOutlet(
      new Request(`http://localhost/api/vendors/${VENDOR_ID}/outlets/${OUTLET_ID}`),
      { params: Promise.resolve({ vendorId: VENDOR_ID, outletId: OUTLET_ID }) },
    );
    expect(singleRes.status).toBe(200);
    await expect(singleRes.json()).resolves.toMatchObject({
      data: { id: OUTLET_ID, isAccommodationOutlet: true },
    });
  });

  it('computes voucher status stats before applying the active status filter at runtime', async () => {
    const past = '2020-01-01T00:00:00.000Z';
    const future = '2030-01-01T00:00:00.000Z';
    const voucherRows = [
      { id: 'v1', code: 'ACT1', name: 'Active Deal', is_active: true, review_status: 'approved', vendor_review_status: 'approved', valid_from: null, valid_until: future, uses_count: 0, max_uses: 10 },
      { id: 'v2', code: 'EXP1', name: 'Expired Deal', is_active: true, review_status: 'approved', vendor_review_status: 'approved', valid_from: null, valid_until: past, uses_count: 0, max_uses: 10 },
      { id: 'v3', code: 'OFF1', name: 'Inactive Deal', is_active: false, review_status: 'approved', vendor_review_status: 'approved', valid_from: null, valid_until: future, uses_count: 0, max_uses: 10 },
    ];
    const vouchersDb = {
      from: vi.fn(() => makeQueryChain({ data: voucherRows, error: null })),
    };
    mocks.authorizeVendor.mockResolvedValue({
      ok: true,
      access: { userId: 'owner-1', vendorId: VENDOR_ID, outletIds: [OUTLET_ID], isOutletManager: false, serviceDb: vouchersDb },
    });

    const res = await getVouchers(
      new Request(`http://localhost/api/vendors/${VENDOR_ID}/vouchers?status=expired`),
      { params: Promise.resolve({ vendorId: VENDOR_ID }) },
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.items).toHaveLength(1);
    expect(json.data.items[0].code).toBe('EXP1');
    expect(json.data.stats).toMatchObject({ active: 1, expired: 1, inactive: 1 });
  });

  it('caps bulk voucher CSV imports at 500 rows and surfaces chunk query DB errors instead of swallowing them', async () => {
    mocks.authorizeVendor.mockResolvedValue({
      ok: true,
      access: { userId: 'owner-1', vendorId: VENDOR_ID, outletIds: [OUTLET_ID], isOutletManager: false, serviceDb: { from: vi.fn() } },
    });

    const header = 'code,name,voucherType,discountValue,minSpend';
    const tooManyRows = [header, ...Array.from({ length: 501 }, (_, idx) => `CODE${idx},Deal ${idx},fixed,5,0`)].join('\n');
    const capRes = await bulkVouchers(
      new Request(`http://localhost/api/vendors/${VENDOR_ID}/vouchers/bulk`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ csv: tooManyRows }),
      }),
      { params: Promise.resolve({ vendorId: VENDOR_ID }) },
    );
    expect(capRes.status).toBe(400);
    await expect(capRes.json()).resolves.toMatchObject({ error: { code: 'CSV_TOO_LARGE' } });

    // Chunk query error must return 500 instead of silently marking valid outlets as unowned
    const failingChunkDb = {
      from: vi.fn((table: string) => {
        if (table === 'vouchers') return makeQueryChain({ data: [], error: null });
        if (table === 'outlets') return makeQueryChain({ data: null, error: { message: 'connection reset' } });
        return makeQueryChain({ data: [], error: null });
      }),
    };
    mocks.authorizeVendor.mockResolvedValue({
      ok: true,
      access: { userId: 'owner-1', vendorId: VENDOR_ID, outletIds: [OUTLET_ID], isOutletManager: false, serviceDb: failingChunkDb },
    });

    const singleRowCsv = `code,name,voucherType,discountValue,minSpend,outletId\nPROMO1,Launch Deal,fixed,10,0,${OUTLET_ID}`;
    const chunkErrRes = await bulkVouchers(
      new Request(`http://localhost/api/vendors/${VENDOR_ID}/vouchers/bulk`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ csv: singleRowCsv }),
      }),
      { params: Promise.resolve({ vendorId: VENDOR_ID }) },
    );
    expect(chunkErrRes.status).toBe(500);
    await expect(chunkErrRes.json()).resolves.toMatchObject({ error: { code: 'DB_ERROR' } });
  });

  it('validates MYT date filters, prevents [' + "'none'" + '] UUID crashes, and accepts seeded canonical UUIDs in bookings/slots/voucher analytics', async () => {
    const gteCalls: Array<[string, unknown]> = [];
    const lteCalls: Array<[string, unknown]> = [];
    const eqCalls: Array<[string, unknown]> = [];
    const bookingDb = {
      from: vi.fn(() => makeQueryChain(
        { data: [], error: null, count: 0 },
        {
          onGte: (c, v) => gteCalls.push([c, v]),
          onLte: (c, v) => lteCalls.push([c, v]),
          onEq: (c, v) => eqCalls.push([c, v]),
        },
      )),
    };
    mocks.authorizeVendor.mockResolvedValue({
      ok: true,
      access: { userId: 'owner-1', vendorId: VENDOR_ID, outletIds: [OUTLET_ID], serviceDb: bookingDb },
    });

    // Impossible calendar date must return 422 instead of throwing RangeError
    const invalidDateBookings = await getBookings(
      new Request(`http://localhost/api/vendors/${VENDOR_ID}/bookings?from=2026-02-31`),
      { params: Promise.resolve({ vendorId: VENDOR_ID }) },
    );
    expect(invalidDateBookings.status).toBe(422);

    const invalidTextSlots = await getSlots(
      new Request(`http://localhost/api/vendors/${VENDOR_ID}/slots?to=not-a-date`),
      { params: Promise.resolve({ vendorId: VENDOR_ID }) },
    );
    expect(invalidTextSlots.status).toBe(422);

    const invalidVoucherAnalytics = await getVoucherAnalytics(
      new Request(`http://localhost/api/vendors/${VENDOR_ID}/vouchers/analytics?from=2026-02-30`),
      { params: Promise.resolve({ vendorId: VENDOR_ID }) },
    );
    expect(invalidVoucherAnalytics.status).toBe(422);

    // Valid MYT date filter + canonical non-v4 seeded bookingId
    const validBookingRes = await getBookings(
      new Request(`http://localhost/api/vendors/${VENDOR_ID}/bookings?from=2026-08-16&to=2026-08-16&bookingId=${SEEDED_BOOKING_ID}`),
      { params: Promise.resolve({ vendorId: VENDOR_ID }) },
    );
    expect(validBookingRes.status).toBe(200);
    expect(gteCalls).toContainEqual(['booking_slots.starts_at', '2026-08-15T16:00:00.000Z']);
    expect(lteCalls).toContainEqual(['booking_slots.starts_at', '2026-08-16T15:59:59.999Z']);
    expect(eqCalls).toContainEqual(['id', SEEDED_BOOKING_ID]);

    // Empty outletIds on slots must short-circuit without calling .from('booking_slots')
    const emptySlotsDb = { from: vi.fn() };
    mocks.authorizeVendor.mockResolvedValue({
      ok: true,
      access: { userId: 'owner-1', vendorId: VENDOR_ID, outletIds: [], serviceDb: emptySlotsDb },
    });
    const emptySlotsRes = await getSlots(
      new Request(`http://localhost/api/vendors/${VENDOR_ID}/slots`),
      { params: Promise.resolve({ vendorId: VENDOR_ID }) },
    );
    expect(emptySlotsRes.status).toBe(200);
    expect(emptySlotsDb.from).not.toHaveBeenCalled();

    // Zero vouchers on voucher analytics must short-circuit without querying voucher_events with ['none']
    const queriedTables: string[] = [];
    const emptyVouchersDb = {
      from: vi.fn((table: string) => {
        queriedTables.push(table);
        return makeQueryChain({ data: [], error: null });
      }),
    };
    mocks.authorizeVendor.mockResolvedValue({
      ok: true,
      access: { userId: 'owner-1', vendorId: VENDOR_ID, outletIds: [OUTLET_ID], serviceDb: emptyVouchersDb },
    });
    const emptyAnalyticsRes = await getVoucherAnalytics(
      new Request(`http://localhost/api/vendors/${VENDOR_ID}/vouchers/analytics`),
      { params: Promise.resolve({ vendorId: VENDOR_ID }) },
    );
    expect(emptyAnalyticsRes.status).toBe(200);
    expect(queriedTables).toEqual(['vouchers']);
  });

  it('provides route-level error boundaries for vendor portal, customer outlet pages, and manager invitations', () => {
    const boundaries = [
      'app/vendor/error.tsx',
      'app/customer/outlets/[outletId]/error.tsx',
      'app/customer/outlet/[outletId]/error.tsx',
      'app/customer/vendor/[vendorId]/outlet/[outletId]/error.tsx',
      'app/outlet-manager-invitations/[token]/error.tsx',
    ];
    for (const file of boundaries) {
      expect(existsSync(resolve(process.cwd(), file)), `${file} should exist`).toBe(true);
    }
  });
});
