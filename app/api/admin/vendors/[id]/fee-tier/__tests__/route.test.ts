import { beforeEach, describe, expect, it, vi } from 'vitest';

const VENDOR_ID = '11111111-1111-4111-8111-111111111111';
const STAFF_ID = '22222222-2222-4222-8222-222222222222';

const mocks = vi.hoisted(() => ({
  requireStaffPermission: vi.fn(),
  createServiceClient: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock('@/lib/staff-permissions/server', () => ({ requireStaffPermission: mocks.requireStaffPermission }));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: mocks.createServiceClient }));

import { PATCH } from '../route';

function patchRequest(body: unknown) {
  return new Request(`http://localhost/api/admin/vendors/${VENDOR_ID}/fee-tier`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('PATCH /api/admin/vendors/[id]/fee-tier', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireStaffPermission.mockResolvedValue({ db: {}, user: { id: STAFF_ID }, response: null });
    mocks.rpc.mockResolvedValue({
      data: { rank: 2, pinnedRank: 1, salesSen: 50000, evaluatedAt: '2026-12-12T00:00:00.000Z' },
      error: null,
    });
    mocks.createServiceClient.mockReturnValue({ rpc: mocks.rpc });
  });

  it('denies before constructing a service client', async () => {
    mocks.requireStaffPermission.mockResolvedValue({ db: {}, user: null, response: new Response(null, { status: 403 }) });
    const response = await PATCH(patchRequest({ pinnedRank: 1 }), { params: Promise.resolve({ id: VENDOR_ID }) });
    expect(response.status).toBe(403);
    expect(mocks.createServiceClient).not.toHaveBeenCalled();
  });

  it('pins the fee tier atomically with optimistic concurrency through set_vendor_fee_tier_pin', async () => {
    const response = await PATCH(
      patchRequest({ pinnedRank: 1, expectedPinnedRank: null }),
      { params: Promise.resolve({ id: VENDOR_ID }) },
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith('set_vendor_fee_tier_pin', {
      p_vendor_id: VENDOR_ID,
      p_actor_id: STAFF_ID,
      p_pinned_rank: 1,
      p_has_expected_pinned_rank: true,
      p_expected_pinned_rank: null,
    });
    expect(body.data).toEqual({
      rank: 2,
      pinnedRank: 1,
      salesSen: 50000,
      evaluatedAt: '2026-12-12T00:00:00.000Z',
    });
  });

  it('returns 409 CONFLICT when another reviewer changed the pinned rank', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: 'fee_tier_changed' } });
    const response = await PATCH(
      patchRequest({ pinnedRank: 2, expectedPinnedRank: null }),
      { params: Promise.resolve({ id: VENDOR_ID }) },
    );
    expect(response.status).toBe(409);
    expect((await response.json()).error.code).toBe('FEE_TIER_CHANGED');
  });

  it('returns 404 when the vendor does not exist', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: 'vendor_not_found' } });
    const response = await PATCH(
      patchRequest({ pinnedRank: 2 }),
      { params: Promise.resolve({ id: VENDOR_ID }) },
    );
    expect(response.status).toBe(404);
  });

  it('answers 403 SELF_DEALING when the vendor belongs to the actor', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: 'self_dealing' } });
    const response = await PATCH(
      patchRequest({ pinnedRank: 2 }),
      { params: Promise.resolve({ id: VENDOR_ID }) },
    );
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: 'SELF_DEALING', message: 'You cannot change a vendor you own or manage.' },
    });
  });
});
