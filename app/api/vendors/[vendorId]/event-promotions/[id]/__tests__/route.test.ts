import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ authorizeVendor: vi.fn(), expirePendingPromotionCheckout: vi.fn() }));
vi.mock('@/lib/vendor-authorization', () => ({ authorizeVendor: mocks.authorizeVendor }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/stripe', () => ({ stripe: {} }));
vi.mock('@/lib/vendor/event-promotion-checkout', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/vendor/event-promotion-checkout')>();
  return { ...actual, expirePendingPromotionCheckout: mocks.expirePendingPromotionCheckout };
});

import { PATCH } from '../route';

const vendorId = 'vendor-1';
const promotionId = 'promo-1';
function params() { return { params: Promise.resolve({ vendorId, id: promotionId }) }; }

const resubmission = {
  title: 'Penang Food Fair (corrected)',
  details: 'Our stall will be at the Penang Food Fair this weekend, booth 12.',
  startDate: '2027-01-15',
  endDate: '2027-01-17',
  posterUrl: 'https://storage.example/event-posters/vendor-1/poster-v2.png',
};

function patchRequest(body: unknown = resubmission) {
  return new Request('http://localhost/api/vendors/vendor-1/event-promotions/promo-1', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('/api/vendors/[vendorId]/event-promotions/[id]', () => {
  let rpc: ReturnType<typeof vi.fn>;
  let neq: ReturnType<typeof vi.fn>;
  let limit: ReturnType<typeof vi.fn>;

  afterEach(() => vi.useRealTimers());

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ now: new Date('2027-01-10T04:00:00Z'), toFake: ['Date'] });
    rpc = vi.fn().mockResolvedValue({ error: null });
    neq = vi.fn().mockReturnThis();
    limit = vi.fn().mockResolvedValue({ data: [], error: null });
    const duplicateQuery = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      ilike: vi.fn().mockReturnThis(),
      in: vi.fn().mockReturnThis(),
      lte: vi.fn().mockReturnThis(),
      gte: vi.fn().mockReturnThis(),
      neq,
      limit,
      maybeSingle: vi.fn().mockResolvedValue({ data: { poster_url: 'https://old.example/poster.jpg' }, error: null }),
    };
    mocks.authorizeVendor.mockResolvedValue({
      ok: true,
      access: { userId: 'user-1', vendorId, authDb: { rpc }, serviceDb: { from: vi.fn(() => duplicateQuery), storage: { from: (bucket: string) => ({ getPublicUrl: (path: string) => ({ data: { publicUrl: `https://storage.example/${bucket}/${path}` } }) }) } } },
    });
    mocks.expirePendingPromotionCheckout.mockResolvedValue({ ok: true });
  });

  it('accepts the poster the promotion already has, but no other outside picture', async () => {
    expect((await PATCH(patchRequest({ ...resubmission, posterUrl: 'https://old.example/poster.jpg' }), params())).status).toBe(200);
    expect((await PATCH(patchRequest({ ...resubmission, posterUrl: 'https://example.com/x.jpg' }), params())).status).toBe(422);
  });

  it('says that the dates have passed', async () => {
    rpc.mockResolvedValue({ error: { message: 'dates_passed' } });
    const response = await PATCH(patchRequest(), params());
    expect(response.status).toBe(409);
    expect((await response.json()).error.code).toBe('PROMOTION_DATES_PASSED');
  });

  it('closes an open Checkout before resubmitting, so the old price cannot be paid', async () => {
    const response = await PATCH(patchRequest(), params());
    expect(response.status).toBe(200);
    expect(mocks.expirePendingPromotionCheckout).toHaveBeenCalledWith(expect.anything(), vendorId, promotionId);
    expect(mocks.expirePendingPromotionCheckout.mock.invocationCallOrder[0]).toBeLessThan(rpc.mock.invocationCallOrder[0]);
  });

  it('does not resubmit while a card payment for the old details is completing', async () => {
    mocks.expirePendingPromotionCheckout.mockResolvedValue({ ok: false, reason: 'completed' });
    const response = await PATCH(patchRequest(), params());
    expect(response.status).toBe(409);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('resubmits via the auth-bound client, not a service client', async () => {
    const response = await PATCH(patchRequest(), params());
    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('resubmit_vendor_event_promotion', {
      p_promotion_id: promotionId,
      p_title: resubmission.title,
      p_details: resubmission.details,
      p_starts_on: resubmission.startDate,
      p_ends_on: resubmission.endDate,
      p_poster_url: resubmission.posterUrl,
    });
  });

  it('maps a not_editable RPC error to 409 — cannot edit outside changes_requested', async () => {
    rpc.mockResolvedValue({ error: { message: 'not_editable' } });
    const response = await PATCH(patchRequest(), params());
    expect(response.status).toBe(409);
  });

  it('rejects a title another live promotion of the same vendor uses for overlapping dates, excluding itself', async () => {
    limit.mockResolvedValueOnce({ data: [{ id: 'promo-other' }], error: null });
    const response = await PATCH(patchRequest(), params());
    expect(response.status).toBe(409);
    expect(neq).toHaveBeenCalledWith('id', promotionId);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('maps a not_found RPC error to 404', async () => {
    rpc.mockResolvedValue({ error: { message: 'not_found' } });
    const response = await PATCH(patchRequest(), params());
    expect(response.status).toBe(404);
  });

  it('maps a forbidden RPC error to 403', async () => {
    rpc.mockResolvedValue({ error: { message: 'forbidden' } });
    const response = await PATCH(patchRequest(), params());
    expect(response.status).toBe(403);
  });

  it('rejects an invalid payload before calling the RPC', async () => {
    const response = await PATCH(patchRequest({ ...resubmission, title: 'ab' }), params());
    expect(response.status).toBe(422);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('propagates an authorization failure', async () => {
    mocks.authorizeVendor.mockResolvedValue({ ok: false, response: Response.json({ error: { code: 'FORBIDDEN' } }, { status: 403 }) });
    const response = await PATCH(patchRequest(), params());
    expect(response.status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('answers 409 PAYMENT_IN_PROGRESS when a payment opened after the checkout was closed', async () => {
    rpc.mockResolvedValue({ error: { message: 'payment_in_progress' } });
    const response = await PATCH(patchRequest(), params());
    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: 'PAYMENT_IN_PROGRESS', message: 'A card payment for this promotion is being confirmed. Refresh in a moment.' },
    });
  });
});
