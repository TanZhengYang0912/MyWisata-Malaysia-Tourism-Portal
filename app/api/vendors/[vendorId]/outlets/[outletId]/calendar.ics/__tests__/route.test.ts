import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { signOutletIcalToken } from '@/lib/integrations/ical-token';

const mocks = vi.hoisted(() => ({
  authorizeOutlet: vi.fn(),
  createServiceClient: vi.fn(),
  slotsFrom: vi.fn(),
}));
const { slotsFrom } = mocks;

vi.mock('@/lib/vendor-authorization', () => ({ authorizeOutlet: mocks.authorizeOutlet }));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: mocks.createServiceClient }));

import { GET } from '../route';

function makeMockDb(outletRow: unknown, slotsData: unknown[] = []) {
  return {
    from: vi.fn().mockImplementation((table: string) => {
      if (table === 'outlets') {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                maybeSingle: vi.fn().mockResolvedValue({ data: outletRow, error: null }),
              }),
            }),
          }),
        };
      }
      if (table === 'booking_slots') {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              neq: vi.fn().mockReturnValue({
                gte: slotsFrom.mockReturnValue({
                  order: vi.fn().mockReturnValue({
                    limit: vi.fn().mockResolvedValue({ data: slotsData, error: null }),
                  }),
                }),
              }),
            }),
          }),
        };
      }
      return { select: vi.fn() };
    }),
  } as unknown as SupabaseClient;
}

describe('GET /api/vendors/[vendorId]/outlets/[outletId]/calendar.ics', () => {
  const vendorId = '11111111-1111-4111-8111-111111111111';
  const outletId = '22222222-2222-4222-8222-222222222222';
  const activeOutlet = { id: outletId, name: 'Heritage Walk Outlet', vendor_id: vendorId, status: 'active', vendors: { status: 'approved' } };
  const sampleSlots = [
    {
      id: 'slot-100',
      starts_at: '2026-09-12T09:00:00.000Z',
      ends_at: '2026-09-12T11:00:00.000Z',
      capacity: 20,
      booked: 12,
      status: 'available',
      products: { name: 'Old Town Heritage Tour' },
    },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('rejects unauthenticated requests without a signed token', async () => {
    mocks.authorizeOutlet.mockResolvedValue({
      ok: false,
      response: Response.json({ error: { code: 'UNAUTHORIZED' } }, { status: 401 }),
    });

    const response = await GET(new Request('http://localhost:3000/api/vendors/v/outlets/o/calendar.ics'), {
      params: Promise.resolve({ vendorId, outletId }),
    });

    expect(response.status).toBe(401);
  });

  it('rejects requests with an invalid signed token', async () => {
    const response = await GET(new Request('http://localhost:3000/api/vendors/v/outlets/o/calendar.ics?token=forged-token'), {
      params: Promise.resolve({ vendorId, outletId }),
    });

    expect(response.status).toBe(401);
    expect(mocks.authorizeOutlet).not.toHaveBeenCalled();
  });

  it('generates an RFC 5545 iCalendar stream for an authorized outlet user with private no-store headers', async () => {
    mocks.authorizeOutlet.mockResolvedValue({
      ok: true,
      access: { serviceDb: makeMockDb(activeOutlet, sampleSlots) },
    });

    const response = await GET(new Request('http://localhost:3000/api/vendors/v/outlets/o/calendar.ics'), {
      params: Promise.resolve({ vendorId, outletId }),
    });

    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toContain('text/calendar');
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    const text = await response.text();
    expect(text).toContain('BEGIN:VCALENDAR');
    expect(text).toContain('Old Town Heritage Tour (12/20 Booked)');
    expect(text).toContain('UID:slot-100@mylawatan.my');
    // Past slots must not use up the feed: only slots that have not ended are read.
    expect(slotsFrom).toHaveBeenCalledWith('ends_at', expect.any(String));
    expect(Math.abs(Date.parse(slotsFrom.mock.calls[0][1]) - Date.now())).toBeLessThan(60_000);
  });

  it('allows calendar subscription clients presenting a valid signed token for an active outlet', async () => {
    mocks.createServiceClient.mockReturnValue(makeMockDb(activeOutlet, sampleSlots));
    const token = signOutletIcalToken(vendorId, outletId);

    const response = await GET(new Request(`http://localhost:3000/api/vendors/v/outlets/o/calendar.ics?token=${token}`), {
      params: Promise.resolve({ vendorId, outletId }),
    });

    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(mocks.authorizeOutlet).not.toHaveBeenCalled();
  });

  it('returns 404 when the outlet is inactive, vendor is suspended, or vendor relation is missing (fail-closed)', async () => {
    mocks.createServiceClient.mockReturnValue(
      makeMockDb({ id: outletId, name: 'Closed Outlet', vendor_id: vendorId, status: 'closed', vendors: { status: 'approved' } }),
    );
    const token = signOutletIcalToken(vendorId, outletId);

    const closedRes = await GET(new Request(`http://localhost:3000/api/vendors/v/outlets/o/calendar.ics?token=${token}`), {
      params: Promise.resolve({ vendorId, outletId }),
    });
    expect(closedRes.status).toBe(404);

    mocks.createServiceClient.mockReturnValue(
      makeMockDb({ id: outletId, name: 'Orphaned Outlet', vendor_id: vendorId, status: 'active', vendors: null }),
    );
    const missingVendorRes = await GET(new Request(`http://localhost:3000/api/vendors/v/outlets/o/calendar.ics?token=${token}`), {
      params: Promise.resolve({ vendorId, outletId }),
    });
    expect(missingVendorRes.status).toBe(404);
  });

  it('falls back to a clean filename slug when outlet name has only non-ASCII characters', async () => {
    mocks.createServiceClient.mockReturnValue(
      makeMockDb({ id: outletId, name: '茶楼 🍜', vendor_id: vendorId, status: 'active', vendors: { status: 'approved' } }, sampleSlots),
    );
    const token = signOutletIcalToken(vendorId, outletId);

    const response = await GET(new Request(`http://localhost:3000/api/vendors/v/outlets/o/calendar.ics?token=${token}`), {
      params: Promise.resolve({ vendorId, outletId }),
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Disposition')).toBe('inline; filename="outlet_calendar.ics"');
  });

  it('returns 404 when outlet is not found', async () => {
    mocks.authorizeOutlet.mockResolvedValue({
      ok: true,
      access: { serviceDb: makeMockDb(null) },
    });

    const response = await GET(new Request('http://localhost:3000/api/vendors/v/outlets/missing/calendar.ics'), {
      params: Promise.resolve({ vendorId, outletId: 'missing' }),
    });

    expect(response.status).toBe(404);
  });
});
