// These business-rule fixtures represent a session that has completed staff verification.
vi.mock("@/lib/auth/staff-assurance", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/auth/staff-assurance")>()), requireStaffAssurance: vi.fn(async () => null) }));
import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('@/lib/auth/staff-assurance', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/auth/staff-assurance')>()), requireStaffAssurance: vi.fn(async () => null) }));

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  rolesSelect: vi.fn(),
  serviceRpc: vi.fn(),
  refundMaybeSingle: vi.fn(),
  adminGuard: vi.fn(),
  notifyOrderRefund: vi.fn(),
  findCollectedLines: vi.fn(),
}));

vi.mock('@/lib/vendor-notifications/order-refund', () => ({ notifyOrderRefund: mocks.notifyOrderRefund }));

vi.mock('@/lib/staff-permissions/server', () => ({ requireStaffPermission: mocks.adminGuard }));

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: mocks.getUser },
    from: () => ({ select: () => ({ eq: () => mocks.rolesSelect() }) }),
  })),
}));
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: vi.fn(() => ({
    rpc: mocks.serviceRpc,
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: mocks.refundMaybeSingle }) }),
      update: () => ({ eq: () => ({ eq: async () => ({ error: null }) }) }),
    }),
  })),
}));

vi.mock('@/lib/admin/refund-collection', () => ({ findCollectedLines: mocks.findCollectedLines }));

import { POST } from '../route';

function request(action: 'approve' | 'reject' = 'approve') {
  return new Request('http://localhost/api/admin/refunds/refund-id', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action }),
  });
}

describe('POST /api/admin/refunds/:refundId Wallet refund', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getUser.mockResolvedValue({ data: { user: { id: '11111111-1111-4111-8111-111111111111' } }, error: null });
    mocks.adminGuard.mockResolvedValue({ db: {}, user: { id: '11111111-1111-4111-8111-111111111111' }, response: null });
    mocks.notifyOrderRefund.mockResolvedValue(undefined);
    mocks.findCollectedLines.mockResolvedValue({ lines: new Map(), error: null });
    mocks.rolesSelect.mockResolvedValue({ data: [{ roles: { name: 'super_admin' } }] });
    mocks.refundMaybeSingle.mockResolvedValue({
      data: {
        id: '33333333-3333-4333-8333-333333333333',
        order_id: '44444444-4444-4444-8444-444444444444',
        payment_id: '55555555-5555-4555-8555-555555555555',
        amount: 50,
        status: 'pending',
        orders: { display_id: 'ORD-1' },
        payments: { method: 'wallet', provider: 'platform', provider_payment_id: null },
      },
    });
  });

  it('uses the atomic Wallet refund RPC instead of a direct balance write', async () => {
    mocks.serviceRpc.mockResolvedValue({ data: { status: 'processed' }, error: null });

    const response = await POST(request(), { params: Promise.resolve({ refundId: '33333333-3333-4333-8333-333333333333' }) });

    expect(response.status).toBe(200);
    expect(mocks.serviceRpc).toHaveBeenCalledWith('process_wallet_refund', {
      p_refund_id: '33333333-3333-4333-8333-333333333333',
      p_note: null,
      p_actor_id: '11111111-1111-4111-8111-111111111111',
    });
  });

  it.each([['approve', 'approved'], ['reject', 'rejected']] as const)('tells the shop when a refund is %sd, also if the notice fails', async (action, stage) => {
    mocks.serviceRpc.mockResolvedValue({ data: { status: 'processed' }, error: null });
    mocks.notifyOrderRefund.mockRejectedValue(new Error('mail down'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const response = await POST(request(action), { params: Promise.resolve({ refundId: '33333333-3333-4333-8333-333333333333' }) });

    expect(response.status).toBe(200);
    expect(mocks.notifyOrderRefund).toHaveBeenCalledWith(expect.anything(), {
      orderId: '44444444-4444-4444-8444-444444444444', refundId: '33333333-3333-4333-8333-333333333333', orderReference: 'ORD-1', stage,
    });
  });

  it('says nothing to the shop when the refund could not be made', async () => {
    mocks.serviceRpc.mockImplementation(async (name: string) => name === 'process_wallet_refund' ? { data: null, error: { message: 'boom' } } : { data: null, error: null });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const response = await POST(request(), { params: Promise.resolve({ refundId: '33333333-3333-4333-8333-333333333333' }) });
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(mocks.notifyOrderRefund).not.toHaveBeenCalled();
  });

  const collected = { lines: new Map([['44444444-4444-4444-8444-444444444444', [{ name: 'Item', quantity: 1, vendor: 'Shop', collectedAt: null }]]]), error: null };
  const approve = (note?: string) => POST(new Request('http://localhost/api/admin/refunds/refund-id', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'approve', note }),
  }), { params: Promise.resolve({ refundId: '33333333-3333-4333-8333-333333333333' }) });

  it.each([undefined, 'ok', '     '])('moves no money for collected goods without a reason (note %j)', async (note) => {
    mocks.findCollectedLines.mockResolvedValue(collected);
    const response = await approve(note);
    expect(response.status).toBe(422);
    expect((await response.json()).error.code).toBe('COLLECTED_REFUND_NOTE_REQUIRED');
    expect(mocks.serviceRpc).not.toHaveBeenCalled();
  });

  it('refunds collected goods once a reason is given, and keeps the reason', async () => {
    mocks.findCollectedLines.mockResolvedValue(collected);
    mocks.serviceRpc.mockResolvedValue({ data: { status: 'processed' }, error: null });
    expect((await approve('Food was spoiled')).status).toBe(200);
    expect(mocks.serviceRpc).toHaveBeenCalledWith('process_wallet_refund', expect.objectContaining({ p_note: 'Food was spoiled' }));
  });

  it('moves no money when the collection record cannot be read', async () => {
    mocks.findCollectedLines.mockResolvedValue({ lines: new Map(), error: { message: 'down' } });
    expect((await approve()).status).toBe(500);
    expect(mocks.serviceRpc).not.toHaveBeenCalled();
  });
});
