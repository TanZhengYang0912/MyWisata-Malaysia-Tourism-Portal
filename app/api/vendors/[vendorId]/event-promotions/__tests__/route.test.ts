import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ authorizeVendor: vi.fn() }));
vi.mock('@/lib/vendor-authorization', () => ({ authorizeVendor: mocks.authorizeVendor }));

import { GET, POST } from '../route';

const vendorId = 'vendor-1';
function params() { return { params: Promise.resolve({ vendorId }) }; }

function jsonRequest(body: unknown) {
  return new Request('http://localhost/api/vendors/vendor-1/event-promotions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

const validSubmission = {
  title: 'Penang Food Fair',
  details: 'Our stall will be at the Penang Food Fair this weekend.',
  startDate: '2027-01-15',
  endDate: '2027-01-17',
  posterUrl: 'https://storage.example/event-posters/vendor-1/poster.png',
};

describe('/api/vendors/[vendorId]/event-promotions', () => {
  let select: ReturnType<typeof vi.fn>;
  let eq: ReturnType<typeof vi.fn>;
  let order: ReturnType<typeof vi.fn>;
  let maybeSingle: ReturnType<typeof vi.fn>;
  let insertSingle: ReturnType<typeof vi.fn>;
  let from: ReturnType<typeof vi.fn>;
  let ilike: ReturnType<typeof vi.fn>;
  let limit: ReturnType<typeof vi.fn>;

  afterEach(() => vi.useRealTimers());

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ now: new Date('2027-01-10T04:00:00Z'), toFake: ['Date'] });
    maybeSingle = vi.fn().mockResolvedValue({ data: { status: 'approved' }, error: null });
    order = vi.fn().mockResolvedValue({ data: [], error: null });
    insertSingle = vi.fn().mockResolvedValue({
      data: {
        id: 'promo-1', vendor_id: vendorId, title: validSubmission.title, details: validSubmission.details,
        starts_on: validSubmission.startDate, ends_on: validSubmission.endDate, poster_url: validSubmission.posterUrl, status: 'pending',
        rejection_reason: null, changes_requested_reason: null,
        amount_sen: null, payment_method: null, paid_at: null,
        created_at: '2027-01-01T00:00:00.000Z', updated_at: '2027-01-01T00:00:00.000Z',
      },
      error: null,
    });
    eq = vi.fn().mockReturnThis();
    select = vi.fn().mockReturnThis();
    ilike = vi.fn().mockReturnThis();
    limit = vi.fn().mockResolvedValue({ data: [], error: null });
    const query = {
      select,
      eq,
      ilike,
      in: vi.fn().mockReturnThis(),
      lte: vi.fn().mockReturnThis(),
      gte: vi.fn().mockReturnThis(),
      limit,
      order,
      maybeSingle,
      insert: vi.fn().mockReturnValue({ select: vi.fn().mockReturnValue({ single: insertSingle }) }),
    };
    from = vi.fn(() => query);
    mocks.authorizeVendor.mockResolvedValue({
      ok: true,
      access: { userId: 'user-1', vendorId, serviceDb: { from, storage: { from: (bucket: string) => ({ getPublicUrl: (path: string) => ({ data: { publicUrl: `https://storage.example/${bucket}/${path}` } }) }) } } },
    });
  });

  describe('GET', () => {
    it('lists the vendor\'s own promotions after authorization', async () => {
      const response = await GET(new Request('http://localhost'), params());
      expect(response.status).toBe(200);
      expect(mocks.authorizeVendor).toHaveBeenCalledWith(vendorId, ['vendor_owner'], { allowSuspended: true });
      expect(from).toHaveBeenCalledWith('vendor_event_promotions');
    });

    it('propagates an authorization failure', async () => {
      mocks.authorizeVendor.mockResolvedValue({ ok: false, response: Response.json({ error: { code: 'FORBIDDEN' } }, { status: 403 }) });
      const response = await GET(new Request('http://localhost'), params());
      expect(response.status).toBe(403);
      expect(from).not.toHaveBeenCalled();
    });
  });

  describe('POST', () => {
    it.each([
      ['a first day that has passed', { startDate: '2027-01-09' }],
      ['more than 90 days', { startDate: '2027-01-10', endDate: '2027-04-10' }],
      ['a poster from another site', { posterUrl: 'https://example.com/x.jpg' }],
      ['a poster of another shop', { posterUrl: 'https://storage.example/event-posters/vendor-2/poster.png' }],
      ['a script as poster', { posterUrl: 'javascript:alert(1)' }],
    ])('refuses %s', async (_name, change) => {
      const response = await POST(jsonRequest({ ...validSubmission, ...change }), params());
      expect(response.status).toBe(422);
      expect(insertSingle).not.toHaveBeenCalled();
    });

    it('submits a new event promotion for an approved vendor', async () => {
      const response = await POST(jsonRequest(validSubmission), params());
      const body = await response.json();
      expect(response.status).toBe(201);
      expect(body.data.promotion.status).toBe('pending');
      expect(insertSingle).toHaveBeenCalled();
    });

    it('rejects submission when the vendor is not approved', async () => {
      maybeSingle.mockResolvedValueOnce({ data: { status: 'pending' }, error: null });
      const response = await POST(jsonRequest(validSubmission), params());
      expect(response.status).toBe(403);
      expect(insertSingle).not.toHaveBeenCalled();
    });

    it('rejects a title the vendor already promotes for overlapping dates, ignoring letter case', async () => {
      limit.mockResolvedValueOnce({ data: [{ id: 'promo-other' }], error: null });
      const response = await POST(jsonRequest({ ...validSubmission, title: 'PENANG FOOD FAIR' }), params());
      const body = await response.json();
      expect(response.status).toBe(409);
      expect(body.error.code).toBe('DUPLICATE_EVENT_PROMOTION');
      expect(ilike).toHaveBeenCalledWith('title', 'PENANG FOOD FAIR');
      expect(eq).toHaveBeenCalledWith('vendor_id', vendorId);
      expect(insertSingle).not.toHaveBeenCalled();
    });

    it('matches title wildcards literally', async () => {
      await POST(jsonRequest({ ...validSubmission, title: '100% Fun_Fair' }), params());
      expect(ilike).toHaveBeenCalledWith('title', '100\\% Fun\\_Fair');
    });

    it('rejects an invalid payload before touching the database', async () => {
      const response = await POST(jsonRequest({ ...validSubmission, title: 'ab' }), params());
      expect(response.status).toBe(422);
      expect(insertSingle).not.toHaveBeenCalled();
    });
  });
});
