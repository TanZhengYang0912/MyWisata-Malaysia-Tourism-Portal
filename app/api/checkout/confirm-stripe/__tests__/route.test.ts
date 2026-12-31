import { beforeEach, describe, expect, it, vi } from 'vitest';

const USER_ID = '7df122f8-afae-4249-8504-bdd465a78f31';
const CHECKOUT_ID = '9e703f42-7f40-4a4f-a4a0-447eb6319931';
const ORDER_ID = '1d4057cf-c821-4b05-a454-61dbdc42d32c';

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  retrieve: vi.fn(),
  rpc: vi.fn(),
  enqueueUserTransactionEmail: vi.fn(),
  emitOrderVendorEvent: vi.fn(),
  processQueuedEventRefunds: vi.fn(),
  service: { rpc: vi.fn() },
}));

vi.mock('@/lib/checkout/order-access', () => ({ authorizeCheckoutSession: vi.fn(async () => ({userId: USER_ID,guestSubjectId:null,order:{id:ORDER_ID,user_id:USER_ID},session:{id:CHECKOUT_ID,order_id:ORDER_ID}})) }));

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({ auth: { getUser: mocks.getUser } })),
}));
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: vi.fn(() => mocks.service),
}));
vi.mock('@/lib/stripe', () => ({ stripe: { checkout: { sessions: { retrieve: mocks.retrieve } } } }));
vi.mock('@/lib/email/events', () => ({ enqueueUserTransactionEmail: mocks.enqueueUserTransactionEmail, scheduleReceiptDelivery: vi.fn() }));
vi.mock('@/lib/vendor-notifications/order-events', () => ({ emitOrderVendorEvent: mocks.emitOrderVendorEvent }));
vi.mock('@/lib/refunds/process-queued-event-refunds', () => ({ processQueuedEventRefunds: mocks.processQueuedEventRefunds }));

import { POST } from '../route';

function request() {
  return new Request('http://localhost/api/checkout/confirm-stripe', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'http://localhost' },
    body: JSON.stringify({ stripeSessionId: 'cs_test_order_001' }),
  });
}

describe('POST /api/checkout/confirm-stripe', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getUser.mockResolvedValue({ data: { user: { id: USER_ID } }, error: null });
    mocks.retrieve.mockResolvedValue({
      id: 'cs_test_order_001',
      payment_status: 'paid',
      amount_total: 5000,
      currency: 'myr',
      metadata: { user_id: USER_ID, checkout_session_id: CHECKOUT_ID, order_id: ORDER_ID, payment_kind: 'order' },
    });
    mocks.service.rpc.mockResolvedValue({
      data: { order_id: ORDER_ID, user_id: USER_ID, status: 'paid', idempotent: false },
      error: null,
    });
    mocks.enqueueUserTransactionEmail.mockResolvedValue(undefined);
    mocks.emitOrderVendorEvent.mockResolvedValue(undefined);
    mocks.processQueuedEventRefunds.mockResolvedValue(0);
  });

  it('settles from authoritative Stripe state through the provider RPC', async () => {
    const response = await POST(request());

    expect(response.status).toBe(200);
    expect(mocks.service.rpc).toHaveBeenCalledWith('settle_provider_checkout', {
      p_checkout_session_id: CHECKOUT_ID,
      p_provider: 'stripe',
      p_outcome: 'succeeded',
      p_provider_payment_id: 'cs_test_order_001',
      p_provider_event_id: 'confirm:cs_test_order_001',
      p_payload_sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
      p_amount_sen: 5000,
      p_currency: 'MYR',
    });
    expect(mocks.enqueueUserTransactionEmail).toHaveBeenCalledTimes(1);
    expect(mocks.emitOrderVendorEvent).toHaveBeenCalledTimes(1);
  });

  it('does not settle a Stripe session that is not paid', async () => {
    mocks.retrieve.mockResolvedValue({
      id: 'cs_test_order_001',
      payment_status: 'unpaid',
      amount_total: 5000,
      currency: 'myr',
      metadata: { user_id: USER_ID, checkout_session_id: CHECKOUT_ID, order_id:ORDER_ID,payment_kind:'order' },
    });

    const response = await POST(request());

    expect(response.status).toBe(409);
    expect(mocks.service.rpc).not.toHaveBeenCalled();
  });

  it('does not send duplicate notifications for an idempotent confirmation', async () => {
    mocks.service.rpc.mockResolvedValue({
      data: { order_id: ORDER_ID, user_id: USER_ID, status: 'paid', idempotent: true },
      error: null,
    });

    const response = await POST(request());

    expect(response.status).toBe(200);
    expect(mocks.enqueueUserTransactionEmail).not.toHaveBeenCalled();
    expect(mocks.emitOrderVendorEvent).not.toHaveBeenCalled();
  });
  it('retains an unfulfillable payment without emitting paid-order notifications and dispatches queued refunds', async () => {
    mocks.service.rpc.mockResolvedValue({ data: { order_id: ORDER_ID, status: 'payment_exception', idempotent: false }, error: null });
    expect((await POST(request())).status).toBe(200);
    expect(mocks.enqueueUserTransactionEmail).not.toHaveBeenCalled();
    expect(mocks.emitOrderVendorEvent).not.toHaveBeenCalled();
    expect(mocks.processQueuedEventRefunds).toHaveBeenCalledWith(mocks.service, 5);
  });

  it('rejects invalid Stripe session IDs before calling Stripe', async () => {
    const response = await POST(new Request('http://localhost/api/checkout/confirm-stripe', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost' },
      body: JSON.stringify({ stripeSessionId: 'not_a_stripe_session' }),
    }));
    expect(response.status).toBe(400);
    expect(mocks.retrieve).not.toHaveBeenCalled();
  });

  it('returns 502 without leaking SDK details when Stripe retrieval fails', async () => {
    mocks.retrieve.mockRejectedValueOnce(new Error('Invalid API Key provided: sk_live_secret'));
    const response = await POST(request());
    expect(response.status).toBe(502);
    expect(JSON.stringify(await response.json())).not.toContain('sk_live_secret');
  });

  it('sanitizes Postgres RPC errors through getCheckoutErrorMessage instead of returning raw error.message', async () => {
    mocks.service.rpc.mockImplementation(async (name: string) => (
      name === 'settle_provider_checkout'
        ? { data: null, error: { message: 'relation "app_private.ledger" violates constraint' } }
        : { data: null, error: null }
    ));
    const response = await POST(request());
    expect(response.status).toBe(503);
    const body = await response.json();
    expect(JSON.stringify(body)).not.toContain('app_private.ledger');
    expect(body.error.code).toBeDefined();
  });

  it('records an audit alert and marks refund_sweep_pending when exception refund sweep fails', async () => {
    const insert = vi.fn().mockResolvedValue({ error: null });
    (mocks.service as { from?: unknown }).from = vi.fn((table: string) => {
      if (table === 'audit_logs') return { insert };
      throw new Error(`unexpected table ${table}`);
    });
    mocks.service.rpc.mockResolvedValue({
      data: { order_id: ORDER_ID, status: 'payment_exception', idempotent: false },
      error: null,
    });
    mocks.processQueuedEventRefunds.mockResolvedValueOnce({
      processed: 0,
      awaitingProvider: 0,
      handedToAdmin: 0,
      error: 'refund queue db timeout',
    });
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const response = await POST(request());

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      data: { order_id: ORDER_ID, status: 'payment_exception', refund_sweep_pending: true },
      error: null,
    });
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({
      action: 'payment.exception_refund_sweep_failed',
      entity_type: 'order',
      entity_id: ORDER_ID,
      after_data: expect.objectContaining({
        session_id: 'cs_test_order_001',
        error: 'refund queue db timeout',
      }),
    }));
    errorSpy.mockRestore();
  });

  it('rejects a live-mode Stripe session on a test-mode deployment', async () => {
    mocks.retrieve.mockResolvedValue({
      id: 'cs_test_order_001',
      payment_status: 'paid',
      livemode: true,
      amount_total: 5000,
      currency: 'myr',
      metadata: { user_id: USER_ID, checkout_session_id: CHECKOUT_ID, order_id: ORDER_ID, payment_kind: 'order' },
    });
    const response = await POST(request());
    expect(response.status).toBe(409);
    expect(mocks.service.rpc).not.toHaveBeenCalled();
  });

});
