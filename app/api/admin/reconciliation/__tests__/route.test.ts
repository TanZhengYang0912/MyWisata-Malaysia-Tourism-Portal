import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  serviceRpc: vi.fn(),
  serviceFrom: vi.fn(),
  getUser: vi.fn(),
  rpc: vi.fn(),
  getOrderMoneyReconciliation: vi.fn(),
  getEventReservationOperations: vi.fn(),
  getIndeterminateToyyibPayPayments: vi.fn(),
  getPaymentEvidence: vi.fn(),
  deactivateBill: vi.fn(),
  toyyibpayConfigured: vi.fn(() => true),
  isToyyibPayProduction: vi.fn(() => false),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({ auth: { getUser: mocks.getUser }, rpc: mocks.rpc })),
}));
vi.mock('@/lib/auth/staff-assurance', () => ({
  requireStaffAssurance: vi.fn(async () => null),
}));
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: vi.fn(() => ({ rpc: mocks.serviceRpc, from: mocks.serviceFrom })),
}));
vi.mock('@/lib/admin/reconciliation', () => ({
  getOrderMoneyReconciliation: mocks.getOrderMoneyReconciliation,
  getEventReservationOperations: mocks.getEventReservationOperations,
  getIndeterminateToyyibPayPayments: mocks.getIndeterminateToyyibPayPayments,
}));
vi.mock('@/lib/payments/toyyibpay', () => ({
  isToyyibPayProduction: () => mocks.isToyyibPayProduction(),
  ToyyibPayProvider: class {
    isConfigured() {
      return mocks.toyyibpayConfigured();
    }
    getPaymentEvidence(billCode: string) {
      return mocks.getPaymentEvidence(billCode);
    }
    deactivateBill(billCode: string) {
      return mocks.deactivateBill(billCode);
    }
  },
}));

import { GET, POST } from '../route';

const req = (url = 'http://localhost/api/admin/reconciliation') => new Request(url);

describe('GET /api/admin/reconciliation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.toyyibpayConfigured.mockReturnValue(true);
    mocks.isToyyibPayProduction.mockReturnValue(false);
    mocks.getEventReservationOperations.mockResolvedValue({ cases: [], summary: {}, jobs: [] });
    mocks.getOrderMoneyReconciliation.mockResolvedValue({ rows: [], totals: {} });
    mocks.getIndeterminateToyyibPayPayments.mockResolvedValue([]);
  });

  it('401s when signed out', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null } });
    expect((await GET(req())).status).toBe(401);
  });

  it('403s a non-super-admin', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'u1' } } });
    mocks.rpc.mockResolvedValue({ data: false, error: null });
    expect((await GET(req())).status).toBe(403);
    expect(mocks.getEventReservationOperations).not.toHaveBeenCalled();
  });

  it('binds mine to the authenticated actor and validates filters before reading', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'admin' } } });
    mocks.rpc.mockResolvedValue({ data: true, error: null });
    expect((await GET(req('http://localhost/api/admin/reconciliation?caseOwner=mine&casePage=2'))).status).toBe(200);
    expect(mocks.getEventReservationOperations).toHaveBeenCalledWith(expect.anything(), { actorId: 'admin', filters: expect.objectContaining({ caseOwner: 'mine', casePage: 2 }) });
    mocks.getEventReservationOperations.mockClear();
    for (const query of ['actor=other', 'casePage=0', 'caseOwner=some-uid', 'caseHandling=invalid']) {
      expect((await GET(req(`http://localhost/api/admin/reconciliation?${query}`))).status).toBe(422);
    }
    expect(mocks.getEventReservationOperations).not.toHaveBeenCalled();
  });

  it('422s an invalid period', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'admin' } } });
    mocks.rpc.mockResolvedValue({ data: true, error: null });
    expect((await GET(req('http://localhost/api/admin/reconciliation?period=2026-13'))).status).toBe(422);
  });

  it('returns the report for a super admin, deriving a UTC month range', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'admin' } } });
    mocks.rpc.mockResolvedValue({ data: true, error: null });
    const res = await GET(req('http://localhost/api/admin/reconciliation?period=2026-03'));
    expect(res.status).toBe(200);
    expect(mocks.getOrderMoneyReconciliation).toHaveBeenCalledWith(
      expect.anything(),
      { fromISO: '2026-03-01T00:00:00.000Z', toISO: '2026-04-01T00:00:00.000Z' },
    );
  });
});

it('refreshes overdue work only for Super Admin and never accepts a browser actor', async () => {
 const refresh = (body = { action: 'refresh_overdue' }) => new Request('http://localhost/api/admin/reconciliation', {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
 mocks.getUser.mockResolvedValue({data:{user:{id:'server-admin'}}});
 mocks.rpc.mockResolvedValue({data:false,error:null});
 expect((await POST(refresh())).status).toBe(403);
 expect(mocks.serviceRpc).not.toHaveBeenCalled();
 mocks.rpc.mockResolvedValue({data:true,error:null});
 expect((await POST(refresh({action:'refresh_overdue',actor:'fake'} as {action:string}))).status).toBe(422);
 mocks.serviceRpc.mockResolvedValue({data:{opened:1,closed:0},error:null});
 expect((await POST(refresh())).status).toBe(200);
 expect(mocks.serviceRpc).toHaveBeenCalledWith('refresh_overdue_event_pickups');
});

describe('ToyyibPay indeterminate-create reconciliation', () => {
  const paymentId = '11111111-1111-4111-8111-111111111111';
  const orderId = '22222222-2222-4222-8222-222222222222';
  const sessionId = '33333333-3333-4333-8333-333333333333';

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'server-admin' } } });
    mocks.rpc.mockResolvedValue({ data: true, error: null });
    mocks.toyyibpayConfigured.mockReturnValue(true);
    mocks.isToyyibPayProduction.mockReturnValue(false);
    mocks.deactivateBill.mockResolvedValue('deactivated');
    mocks.getEventReservationOperations.mockResolvedValue({ cases: [], summary: {}, jobs: [] });
    mocks.getOrderMoneyReconciliation.mockResolvedValue({ rows: [], totals: {} });
    mocks.getIndeterminateToyyibPayPayments.mockResolvedValue([]);
  });

  function mockPaymentAndSessionLookup(status = 'requires_action', expiresAt = '2099-01-01T00:00:00.000Z') {
    mocks.serviceFrom.mockImplementation((table: string) => {
      if (table === 'payments') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: {
                  id: paymentId,
                  order_id: orderId,
                  provider: 'toyyibpay',
                  provider_create_status: 'creating',
                  amount: 120.5,
                },
                error: null,
              }),
            }),
          }),
        };
      }
      return {
        select: () => ({
          eq: () => ({
            order: () => ({
              limit: () => ({
                maybeSingle: async () => ({
                  data: { id: sessionId, currency: 'MYR', total_amount: 120.5, status, expires_at: expiresAt },
                  error: null,
                }),
              }),
            }),
          }),
        }),
      };
    });
  }

  it('includes pending ToyyibPay creation records on GET when present', async () => {
    mocks.getIndeterminateToyyibPayPayments.mockResolvedValue([
      {
        paymentId,
        orderId,
        checkoutSessionId: sessionId,
        amount: 120.5,
        createdAt: '2026-12-16T00:00:00.000Z',
        updatedAt: '2026-12-16T00:01:00.000Z',
      },
    ]);
    const res = await GET(req());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.toyyibpayPendingCreation).toHaveLength(1);
    expect(body.data.toyyibpayPendingCreation[0].paymentId).toBe(paymentId);
  });

  it('409s attach_bill when ToyyibPay evidence externalReference or amount mismatches', async () => {
    mockPaymentAndSessionLookup();
    mocks.getPaymentEvidence.mockResolvedValue({
      status: 'succeeded',
      billCode: 'abcd1234',
      externalReference: 'wrong-session-id',
      amountSen: 12050,
      providerEventReference: 'ref-1',
      rawStatus: '1',
    });

    const res = await POST(
      new Request('http://localhost/api/admin/reconciliation', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'reconcile_toyyibpay_creating',
          paymentId,
          resolution: 'attach_bill',
          billCode: 'abcd1234',
          note: 'Matched from merchant dashboard',
        }),
      }),
    );

    expect(res.status).toBe(409);
    expect(mocks.serviceRpc).not.toHaveBeenCalled();
  });

  it('attaches and settles a verified ToyyibPay bill via attach_bill', async () => {
    mockPaymentAndSessionLookup();
    mocks.getPaymentEvidence.mockResolvedValue({
      status: 'succeeded',
      billCode: 'abcd1234',
      externalReference: sessionId,
      amountSen: 12050,
      providerEventReference: 'tp_tx_99',
      rawStatus: '1',
    });
    mocks.serviceRpc
      .mockResolvedValueOnce({ data: { payment_id: paymentId, status: 'attached' }, error: null })
      .mockResolvedValueOnce({ data: { status: 'paid' }, error: null });

    const res = await POST(
      new Request('http://localhost/api/admin/reconciliation', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'reconcile_toyyibpay_creating',
          paymentId,
          resolution: 'attach_bill',
          billCode: 'abcd1234',
          note: 'Recovered timed-out ToyyibPay bill',
        }),
      }),
    );

    expect(res.status).toBe(200);
    expect(mocks.serviceRpc).toHaveBeenNthCalledWith(
      1,
      'reconcile_indeterminate_toyyibpay_payment',
      {
        p_payment_id: paymentId,
        p_actor_id: 'server-admin',
        p_resolution: 'attach_bill',
        p_bill_code: 'abcd1234',
        p_note: 'Recovered timed-out ToyyibPay bill',
      },
    );
    expect(mocks.serviceRpc).toHaveBeenNthCalledWith(
      2,
      'settle_provider_checkout',
      expect.objectContaining({
        p_checkout_session_id: sessionId,
        p_provider: 'toyyibpay',
        p_outcome: 'succeeded',
        p_provider_payment_id: 'abcd1234',
        p_amount_sen: 12050,
      }),
    );
  });

  it('releases an indeterminate record via mark_not_created', async () => {
    mocks.serviceRpc.mockResolvedValue({
      data: { payment_id: paymentId, status: 'marked_not_created' },
      error: null,
    });

    const res = await POST(
      new Request('http://localhost/api/admin/reconciliation', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'reconcile_toyyibpay_creating',
          paymentId,
          resolution: 'mark_not_created',
          note: 'Confirmed absent in ToyyibPay portal',
        }),
      }),
    );

    expect(res.status).toBe(200);
    expect(mocks.serviceRpc).toHaveBeenCalledWith(
      'reconcile_indeterminate_toyyibpay_payment',
      {
        p_payment_id: paymentId,
        p_actor_id: 'server-admin',
        p_resolution: 'mark_not_created',
        p_bill_code: null,
        p_note: 'Confirmed absent in ToyyibPay portal',
      },
    );
  });

  it('deactivates an unpaid attached bill when the checkout session has already expired', async () => {
    mockPaymentAndSessionLookup('expired', '2020-01-01T00:00:00.000Z');
    mocks.getPaymentEvidence.mockResolvedValue(null);
    mocks.serviceRpc.mockResolvedValue({ data: { payment_id: paymentId, status: 'attached' }, error: null });

    const res = await POST(
      new Request('http://localhost/api/admin/reconciliation', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'reconcile_toyyibpay_creating',
          paymentId,
          resolution: 'attach_bill',
          billCode: 'abcd1234',
          note: 'Expired locally before deactivation',
        }),
      }),
    );

    expect(res.status).toBe(200);
    expect(mocks.deactivateBill).toHaveBeenCalledWith('abcd1234');
    await expect(res.json()).resolves.toMatchObject({ data: { billDeactivated: true } });
  });
});
