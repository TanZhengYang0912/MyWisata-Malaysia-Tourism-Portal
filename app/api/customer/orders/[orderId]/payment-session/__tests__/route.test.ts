import { beforeEach, describe, expect, it, vi } from 'vitest';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const ORDER_ID = '22222222-2222-4222-8222-222222222222';
const CHECKOUT_ID = '33333333-3333-4333-8333-333333333333';
const STRIPE_SESSION_ID = 'cs_test_order123';

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  userFrom: vi.fn(),
  serviceFrom: vi.fn(),
  tables: vi.fn(),
  retrieveStripeSession: vi.fn(),
  expireStripeSession: vi.fn(),
  finalizeCheckout: vi.fn(),
  toyyibpayConfigured: vi.fn(() => false),
  toyyibpayEvidence: vi.fn(),
  toyyibpayDeactivate: vi.fn(async (_billCode: string): Promise<'deactivated' | 'unavailable'> => 'deactivated'),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: mocks.getUser },
    from: mocks.userFrom,
  })),
}));

vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: vi.fn(() => ({ from: mocks.serviceFrom, rpc: mocks.finalizeCheckout })),
}));

vi.mock('@/lib/stripe', () => ({
  stripe: { checkout: { sessions: { retrieve: mocks.retrieveStripeSession, expire: mocks.expireStripeSession } } },
}));

vi.mock('@/lib/payments/toyyibpay', () => ({
  ToyyibPayProvider: class {
    isConfigured() {
      return mocks.toyyibpayConfigured();
    }
    getPaymentEvidence(billCode: string) {
      return mocks.toyyibpayEvidence(billCode);
    }
    deactivateBill(billCode: string) {
      return mocks.toyyibpayDeactivate(billCode);
    }
  },
}));

vi.mock('@/lib/checkout/order-access', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/checkout/order-access')>();
  return { ...original, authorizeOrder: vi.fn(original.authorizeOrder) };
});

import { GET, POST } from '../route';
import { authorizeOrder } from '@/lib/checkout/order-access';

let checkoutStatus = 'requires_action';
let checkoutExpiresAt = '';

function query(result: unknown) {
  const builder: Record<string, unknown> = {};
  for (const method of ['select', 'eq', 'in', 'gt', 'order', 'limit', 'update']) {
    builder[method] = vi.fn(() => builder);
  }
  builder.maybeSingle = vi.fn(async () => ({ data: result, error: null }));
  return builder;
}

function request(method: 'GET' | 'POST' = 'GET') {
  const handler = method === 'POST' ? POST : GET;
  return handler(
    new Request(`http://localhost/api/customer/orders/${ORDER_ID}/payment-session`, { method, ...(method === 'POST' ? { headers: { origin: 'http://localhost' } } : {}) }),
    { params: Promise.resolve({ orderId: ORDER_ID }) },
  );
}

describe('GET /api/customer/orders/[orderId]/payment-session', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    checkoutStatus = 'requires_action';
    checkoutExpiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
    mocks.getUser.mockResolvedValue({ data: { user: { id: USER_ID } }, error: null });
    mocks.finalizeCheckout.mockResolvedValue({ data: { status: 'expired' }, error: null });
    mocks.userFrom.mockImplementation((table: string) => table === 'orders'
      ? query({ id: ORDER_ID, user_id: USER_ID, status: 'pending_payment' })
      : mocks.tables(table));
    // The cancel guard still reads payments with the service client.
    mocks.serviceFrom.mockImplementation((table: string) => {
      if (table === 'payments') return mocks.tables(table);
      throw new Error(`Unexpected service table ${table}`);
    });
    mocks.tables.mockImplementation((table: string) => {
      if (table === 'checkout_sessions') return query({
        id: CHECKOUT_ID,
        user_id: USER_ID,
        order_id: ORDER_ID,
        payment_method: 'stripe_card',
        status: checkoutStatus,
        currency: 'MYR',
        total_amount: 9.6,
        expires_at: checkoutExpiresAt,
      });
      if (table === 'payments') return query({
        provider: 'stripe',
        provider_payment_id: STRIPE_SESSION_ID,
        status: 'requires_action',
        amount: 9.6,
      });
      throw new Error(`Unexpected table ${table}`);
    });
    mocks.retrieveStripeSession.mockResolvedValue({
      id: STRIPE_SESSION_ID,
      mode: 'payment',
      status: 'open',
      payment_status: 'unpaid',
      amount_total: 960,
      currency: 'myr',
      url: 'https://checkout.stripe.com/c/pay/cs_test_order123',
      metadata: { user_id: USER_ID, order_id: ORDER_ID, checkout_session_id: CHECKOUT_ID },
    });
    mocks.expireStripeSession.mockResolvedValue({ id: STRIPE_SESSION_ID, status: 'expired' });
  });

  it('returns the Stripe URL only for the owner’s unexpired, still-open session', async () => {
    const response = await request();

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      data: {
        canResume: true,
        provider: 'stripe',
        url: 'https://checkout.stripe.com/c/pay/cs_test_order123',
        expiresAt: checkoutExpiresAt,
        serverNow: expect.any(String),
      },
      error: null,
    });
    expect(mocks.retrieveStripeSession).toHaveBeenCalledWith(STRIPE_SESSION_ID);
  });

  it.each(['GET', 'POST'] as const)('reads a member’s checkout and payment with their own client on %s', async (method) => {
    expect((await request(method)).status).toBe(200);
    expect(mocks.userFrom.mock.calls.map(([table]) => table)).toEqual(['orders', 'checkout_sessions', 'payments']);
    expect(mocks.userFrom.mock.results[1].value.eq).toHaveBeenCalledWith('user_id', USER_ID);
    expect(mocks.serviceFrom).not.toHaveBeenCalled();
  });

  it.each(['GET', 'POST'] as const)('keeps the service client and the guest filter for a guest on %s', async (method) => {
    const guestSubjectId = '55555555-5555-4555-8555-555555555555';
    mocks.serviceFrom.mockImplementation((table: string) => mocks.tables(table));
    vi.mocked(authorizeOrder).mockResolvedValueOnce({
      db: { from: mocks.serviceFrom }, order: { id: ORDER_ID, status: 'pending_payment' }, userId: null, guestSubjectId,
    } as never);
    mocks.retrieveStripeSession.mockResolvedValue({
      id: STRIPE_SESSION_ID, mode: 'payment', status: 'open', payment_status: 'unpaid', amount_total: 960, currency: 'myr',
      url: 'https://checkout.stripe.com/c/pay/cs_test_order123',
      metadata: { guest_subject_id: guestSubjectId, order_id: ORDER_ID, checkout_session_id: CHECKOUT_ID },
    });

    const response = await request(method);

    expect(response.status).toBe(200);
    expect((await response.json()).data).toMatchObject(method === 'GET' ? { canResume: true } : { reason: 'active' });
    expect(mocks.serviceFrom.mock.results[0].value.eq).toHaveBeenCalledWith('guest_subject_id', guestSubjectId);
    expect(mocks.userFrom).not.toHaveBeenCalled();
  });

  it.each([
    ['GET', 'checkout_sessions'], ['GET', 'payments'], ['POST', 'checkout_sessions'], ['POST', 'payments'],
  ] as const)('answers 503 on %s when the %s read fails', async (method, failing) => {
    const working = mocks.tables.getMockImplementation()!;
    mocks.tables.mockImplementation((table: string) => {
      const builder = working(table);
      if (table === failing) builder.maybeSingle = vi.fn(async () => ({ data: null, error: { message: 'read failed' } }));
      return builder;
    });

    expect((await request(method)).status).toBe(503);
    expect(mocks.finalizeCheckout).not.toHaveBeenCalled();
  });

  it('allows owner-authorized explicit cancellation through two-stage Stripe expiry and canonical finalizer', async () => {
    mocks.finalizeCheckout.mockResolvedValue({ data: { status: 'failed' }, error: null });
    const response = await POST(new Request(`http://localhost/api/customer/orders/${ORDER_ID}/payment-session?cancel=1`, {
      method: 'POST', headers: { origin: 'http://localhost' },
    }), { params: Promise.resolve({ orderId: ORDER_ID }) });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { canReviewCart: true } });
    expect(mocks.retrieveStripeSession).toHaveBeenCalledWith(STRIPE_SESSION_ID);
    expect(mocks.expireStripeSession).toHaveBeenCalledWith(STRIPE_SESSION_ID);
    expect(mocks.finalizeCheckout).toHaveBeenCalledWith('finalize_checkout', expect.objectContaining({ p_checkout_session_id: CHECKOUT_ID, p_outcome: 'cancelled' }));
  });

  it('blocks explicit cancellation with 409 while Stripe session creation is actively in-flight', async () => {
    mocks.tables.mockImplementation((table: string) => {
      if (table === 'checkout_sessions') return query({
        id: CHECKOUT_ID,
        user_id: USER_ID,
        order_id: ORDER_ID,
        payment_method: 'stripe_card',
        status: 'pending_payment',
        currency: 'MYR',
        total_amount: 9.6,
        expires_at: checkoutExpiresAt,
      });
      if (table === 'payments') return query({
        id: '44444444-4444-4444-8444-444444444444',
        provider: 'stripe',
        provider_payment_id: null,
        provider_create_status: 'creating',
        provider_create_attempted_at: new Date().toISOString(),
        status: 'pending',
        amount: 9.6,
      });
      throw new Error(`Unexpected table ${table}`);
    });

    const response = await POST(new Request(`http://localhost/api/customer/orders/${ORDER_ID}/payment-session?cancel=1`, {
      method: 'POST',
      headers: { origin: 'http://localhost' },
    }), { params: Promise.resolve({ orderId: ORDER_ID }) });
    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({ error: { code: 'PAYMENT_CREATION_IN_PROGRESS' } });
    expect(mocks.finalizeCheckout).not.toHaveBeenCalled();
  });

  it('rejects cross-origin cancellation and preserves a concurrently paid checkout', async () => {
    const context = { params: Promise.resolve({ orderId: ORDER_ID }) };
    const denied = await POST(new Request(`http://localhost/api/customer/orders/${ORDER_ID}/payment-session?cancel=1`, {
      method: 'POST', headers: { origin: 'https://other.test' },
    }), context);
    expect(denied.status).toBe(403);
    expect(mocks.finalizeCheckout).not.toHaveBeenCalled();
    mocks.finalizeCheckout.mockResolvedValue({ data: { status: 'paid' }, error: null });
    const response = await POST(new Request(`http://localhost/api/customer/orders/${ORDER_ID}/payment-session?cancel=1`, {
      method: 'POST', headers: { origin: 'http://localhost' },
    }), context);
    expect(await response.json()).toMatchObject({ data: { canResume: false, reason: 'processing' } });
  });

  it('supports a live-mode Stripe Checkout Session ID', async () => {
    const liveSessionId = 'cs_live_order123';
    mocks.tables.mockImplementation((table: string) => {
      if (table === 'checkout_sessions') return query({
        id: CHECKOUT_ID,
        user_id: USER_ID,
        order_id: ORDER_ID,
        payment_method: 'stripe_card',
        status: 'requires_action',
        currency: 'MYR',
        total_amount: 9.6,
        expires_at: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
      });
      if (table === 'payments') return query({ provider: 'stripe', provider_payment_id: liveSessionId, status: 'requires_action', amount: 9.6 });
      throw new Error(`Unexpected table ${table}`);
    });

    const response = await request();

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ data: { canResume: true, provider: 'stripe' } });
    expect(mocks.retrieveStripeSession).toHaveBeenCalledWith(liveSessionId);
  });

  it('does not return a payment URL when the Stripe session belongs to another order', async () => {
    mocks.retrieveStripeSession.mockResolvedValueOnce({
      id: STRIPE_SESSION_ID,
      mode: 'payment',
      status: 'open',
      payment_status: 'unpaid',
      amount_total: 960,
      currency: 'myr',
      url: 'https://checkout.stripe.com/c/pay/cs_test_order123',
      metadata: { user_id: USER_ID, order_id: 'another-order', checkout_session_id: CHECKOUT_ID },
    });

    const response = await request();

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ data: { canResume: false } });
  });

  it('does not query Stripe or return a URL when the internal checkout session has expired', async () => {
    mocks.tables.mockImplementation((table: string) => {
      if (table === 'checkout_sessions') return query(null);
      if (table === 'payments') return query({ provider: 'stripe', provider_payment_id: STRIPE_SESSION_ID, status: 'requires_action', amount: 9.6 });
      throw new Error(`Unexpected table ${table}`);
    });

    const response = await request();

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ data: { canResume: false, reason: 'expired' }, error: null });
    expect(mocks.retrieveStripeSession).not.toHaveBeenCalled();
  });

  it('does not reveal whether another customer’s order has a payment session', async () => {
    mocks.userFrom.mockReturnValue(query(null));

    const response = await request();

    expect(response.status).toBe(404);
    expect(mocks.serviceFrom).not.toHaveBeenCalled();
    expect(mocks.retrieveStripeSession).not.toHaveBeenCalled();
  });

  it('does not resume a completed or non-open Stripe session', async () => {
    mocks.retrieveStripeSession.mockResolvedValueOnce({
      id: STRIPE_SESSION_ID,
      mode: 'payment',
      status: 'complete',
      payment_status: 'paid',
      amount_total: 960,
      currency: 'myr',
      url: 'https://checkout.stripe.com/c/pay/cs_test_order123',
      metadata: { user_id: USER_ID, order_id: ORDER_ID, checkout_session_id: CHECKOUT_ID },
    });

    const response = await request();

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ data: { canResume: false } });
  });

  it('closes an old open Stripe session before allowing a replacement checkout', async () => {
    checkoutStatus = 'expired';
    checkoutExpiresAt = new Date(Date.now() - 60_000).toISOString();

    const response = await request('POST');

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ data: { canReviewCart: true }, error: null });
    expect(mocks.expireStripeSession).toHaveBeenCalledWith(STRIPE_SESSION_ID);
    expect(mocks.finalizeCheckout).toHaveBeenCalledWith('finalize_checkout', {
      p_checkout_session_id: CHECKOUT_ID,
      p_outcome: 'expired',
      p_provider_payment_id: null,
      p_provider_event_id: null,
    });
  });

  it('finalizes an internally active checkout when Stripe has already expired it', async () => {
    mocks.retrieveStripeSession.mockResolvedValueOnce({
      id: STRIPE_SESSION_ID,
      mode: 'payment',
      status: 'expired',
      payment_status: 'unpaid',
      amount_total: 960,
      currency: 'myr',
      url: null,
      metadata: { user_id: USER_ID, order_id: ORDER_ID, checkout_session_id: CHECKOUT_ID },
    });

    const response = await request('POST');

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ data: { canReviewCart: true }, error: null });
    expect(mocks.expireStripeSession).not.toHaveBeenCalled();
    expect(mocks.finalizeCheckout).toHaveBeenCalledWith('finalize_checkout', expect.objectContaining({
      p_checkout_session_id: CHECKOUT_ID,
      p_outcome: 'expired',
    }));
  });

  it('does not allow a new cart checkout if releasing the expired reservation fails', async () => {
    mocks.retrieveStripeSession.mockResolvedValueOnce({
      id: STRIPE_SESSION_ID,
      mode: 'payment',
      status: 'expired',
      payment_status: 'unpaid',
      amount_total: 960,
      currency: 'myr',
      url: null,
      metadata: { user_id: USER_ID, order_id: ORDER_ID, checkout_session_id: CHECKOUT_ID },
    });
    mocks.finalizeCheckout.mockResolvedValueOnce({ data: null, error: new Error('reservation_release_failed') });

    const response = await request('POST');

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({ error: 'The expired checkout could not be finalized safely' });
  });

  it('does not allow a replacement checkout when Stripe already reports payment complete', async () => {
    checkoutStatus = 'expired';
    checkoutExpiresAt = new Date(Date.now() - 60_000).toISOString();
    mocks.retrieveStripeSession.mockResolvedValueOnce({
      id: STRIPE_SESSION_ID,
      mode: 'payment',
      status: 'complete',
      payment_status: 'paid',
      amount_total: 960,
      currency: 'myr',
      url: null,
      metadata: { user_id: USER_ID, order_id: ORDER_ID, checkout_session_id: CHECKOUT_ID },
    });

    const response = await request('POST');

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ data: { canResume: false, reason: 'processing' }, error: null });
    expect(mocks.expireStripeSession).not.toHaveBeenCalled();
  });

  it('does not expire an active internal checkout session', async () => {
    mocks.retrieveStripeSession.mockResolvedValueOnce({
      id: STRIPE_SESSION_ID,
      mode: 'payment',
      status: 'open',
      payment_status: 'unpaid',
      amount_total: 960,
      currency: 'myr',
      url: 'https://checkout.stripe.com/c/pay/cs_test_order123',
      metadata: { user_id: USER_ID, order_id: ORDER_ID, checkout_session_id: CHECKOUT_ID },
    });

    const response = await request('POST');

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ data: { canReviewCart: false, reason: 'active' }, error: null });
    expect(mocks.retrieveStripeSession).toHaveBeenCalledWith(STRIPE_SESSION_ID);
    expect(mocks.expireStripeSession).not.toHaveBeenCalled();
    expect(mocks.finalizeCheckout).not.toHaveBeenCalled();
  });

  it('reports processing on GET when ToyyibPay evidence already shows succeeded', async () => {
    mocks.toyyibpayConfigured.mockReturnValue(true);
    mocks.toyyibpayEvidence.mockResolvedValueOnce({
      status: 'succeeded',
      rawStatus: '1',
      amountSen: 960,
      providerEventReference: 'TP123',
      externalReference: CHECKOUT_ID,
    });
    mocks.tables.mockImplementation((table: string) => {
      if (table === 'checkout_sessions') return query({
        id: CHECKOUT_ID,
        user_id: USER_ID,
        order_id: ORDER_ID,
        payment_method: 'bank_transfer',
        status: 'requires_action',
        currency: 'MYR',
        total_amount: 9.6,
        expires_at: checkoutExpiresAt,
      });
      if (table === 'payments') return query({
        provider: 'toyyibpay',
        provider_payment_id: 'bill1234',
        status: 'requires_action',
        amount: 9.6,
      });
      throw new Error(`Unexpected table ${table}`);
    });

    const response = await request('GET');

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ data: { canResume: false, reason: 'processing' }, error: null });
  });

  it('reports processing on GET when ToyyibPay evidence shows pending (2 or 4)', async () => {
    mocks.toyyibpayConfigured.mockReturnValue(true);
    mocks.toyyibpayEvidence.mockResolvedValueOnce({
      status: 'pending',
      rawStatus: '4',
      amountSen: 960,
      providerEventReference: 'TP126',
      externalReference: CHECKOUT_ID,
    });
    mocks.tables.mockImplementation((table: string) => {
      if (table === 'checkout_sessions') return query({
        id: CHECKOUT_ID,
        user_id: USER_ID,
        order_id: ORDER_ID,
        payment_method: 'bank_transfer',
        status: 'requires_action',
        currency: 'MYR',
        total_amount: 9.6,
        expires_at: checkoutExpiresAt,
      });
      if (table === 'payments') return query({
        provider: 'toyyibpay',
        provider_payment_id: 'bill1234',
        status: 'requires_action',
        amount: 9.6,
      });
      throw new Error(`Unexpected table ${table}`);
    });

    const response = await request('GET');

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ data: { canResume: false, reason: 'processing' }, error: null });
  });

  it('fails closed with 503 on GET when ToyyibPay is unconfigured, throws, or evidence mismatches', async () => {
    mocks.tables.mockImplementation((table: string) => {
      if (table === 'checkout_sessions') return query({
        id: CHECKOUT_ID,
        user_id: USER_ID,
        order_id: ORDER_ID,
        payment_method: 'bank_transfer',
        status: 'requires_action',
        currency: 'MYR',
        total_amount: 9.6,
        expires_at: checkoutExpiresAt,
      });
      if (table === 'payments') return query({
        provider: 'toyyibpay',
        provider_payment_id: 'bill1234',
        status: 'requires_action',
        amount: 9.6,
      });
      throw new Error(`Unexpected table ${table}`);
    });

    mocks.toyyibpayConfigured.mockReturnValue(false);
    expect((await request('GET')).status).toBe(503);

    mocks.toyyibpayConfigured.mockReturnValue(true);
    mocks.toyyibpayEvidence.mockRejectedValueOnce(new Error('timeout'));
    expect((await request('GET')).status).toBe(503);

    mocks.toyyibpayEvidence.mockResolvedValueOnce({
      status: 'succeeded',
      rawStatus: '1',
      amountSen: 960,
      providerEventReference: 'TP999',
      externalReference: 'other-checkout',
    });
    expect((await request('GET')).status).toBe(503);
  });

  it('does not expire an active or expired ToyyibPay hold on POST when bill status is pending or unconfigured', async () => {
    mocks.tables.mockImplementation((table: string) => {
      if (table === 'checkout_sessions') return query({
        id: CHECKOUT_ID,
        user_id: USER_ID,
        order_id: ORDER_ID,
        payment_method: 'bank_transfer',
        status: 'expired',
        currency: 'MYR',
        total_amount: 9.6,
        expires_at: new Date(Date.now() - 60_000).toISOString(),
      });
      if (table === 'payments') return query({
        provider: 'toyyibpay',
        provider_payment_id: 'bill1234',
        status: 'requires_action',
        amount: 9.6,
      });
      throw new Error(`Unexpected table ${table}`);
    });

    mocks.toyyibpayConfigured.mockReturnValue(true);
    mocks.toyyibpayEvidence.mockResolvedValueOnce({
      status: 'pending',
      rawStatus: '2',
      amountSen: 960,
      providerEventReference: 'TP127',
      externalReference: CHECKOUT_ID,
    });
    const pendingRes = await request('POST');
    expect(pendingRes.status).toBe(200);
    await expect(pendingRes.json()).resolves.toEqual({ data: { canResume: false, reason: 'processing' }, error: null });
    expect(mocks.finalizeCheckout).not.toHaveBeenCalled();

    mocks.toyyibpayConfigured.mockReturnValue(false);
    const unconfiguredRes = await request('POST');
    expect(unconfiguredRes.status).toBe(503);
    expect(mocks.finalizeCheckout).not.toHaveBeenCalled();
  });

  it('blocks ToyyibPay cancel during creating window and refuses cancel when ToyyibPay already succeeded', async () => {
    mocks.toyyibpayConfigured.mockReturnValue(true);
    const context = { params: Promise.resolve({ orderId: ORDER_ID }) };

    mocks.tables.mockImplementation((table: string) => {
      if (table === 'checkout_sessions') return query({
        id: CHECKOUT_ID,
        user_id: USER_ID,
        order_id: ORDER_ID,
        payment_method: 'bank_transfer',
        status: 'pending_payment',
        currency: 'MYR',
        total_amount: 9.6,
        expires_at: checkoutExpiresAt,
      });
      if (table === 'payments') return query({
        id: 'pay-1',
        provider: 'toyyibpay',
        provider_payment_id: null,
        provider_create_status: 'creating',
        provider_create_attempted_at: new Date().toISOString(),
        status: 'pending',
        amount: 9.6,
      });
      throw new Error(`Unexpected table ${table}`);
    });

    const creatingRes = await POST(new Request(`http://localhost/api/customer/orders/${ORDER_ID}/payment-session?cancel=1`, {
      method: 'POST', headers: { origin: 'http://localhost' },
    }), context);
    expect(creatingRes.status).toBe(409);
    expect(mocks.finalizeCheckout).not.toHaveBeenCalled();

    mocks.toyyibpayEvidence.mockResolvedValueOnce({
      status: 'succeeded',
      rawStatus: '1',
      amountSen: 960,
      providerEventReference: 'TP124',
      externalReference: CHECKOUT_ID,
    });
    mocks.tables.mockImplementation((table: string) => {
      if (table === 'checkout_sessions') return query({
        id: CHECKOUT_ID,
        user_id: USER_ID,
        order_id: ORDER_ID,
        payment_method: 'bank_transfer',
        status: 'requires_action',
        currency: 'MYR',
        total_amount: 9.6,
        expires_at: checkoutExpiresAt,
      });
      if (table === 'payments') return query({
        id: 'pay-1',
        provider: 'toyyibpay',
        provider_payment_id: 'bill1234',
        provider_create_status: 'created',
        provider_create_attempted_at: new Date(Date.now() - 60_000).toISOString(),
        status: 'requires_action',
        amount: 9.6,
      });
      throw new Error(`Unexpected table ${table}`);
    });

    const paidRes = await POST(new Request(`http://localhost/api/customer/orders/${ORDER_ID}/payment-session?cancel=1`, {
      method: 'POST', headers: { origin: 'http://localhost' },
    }), context);
    expect(paidRes.status).toBe(200);
    await expect(paidRes.json()).resolves.toEqual({ data: { canResume: false, reason: 'processing' }, error: null });
    expect(mocks.finalizeCheckout).not.toHaveBeenCalled();

    mocks.toyyibpayEvidence.mockResolvedValue(null);
    mocks.toyyibpayDeactivate.mockResolvedValueOnce('unavailable');
    const unavailableRes = await POST(new Request(`http://localhost/api/customer/orders/${ORDER_ID}/payment-session?cancel=1`, {
      method: 'POST', headers: { origin: 'http://localhost' },
    }), context);
    expect(unavailableRes.status).toBe(503);
    expect(mocks.finalizeCheckout).not.toHaveBeenCalled();

    mocks.toyyibpayDeactivate.mockResolvedValueOnce('deactivated');
    const cancelledRes = await POST(new Request(`http://localhost/api/customer/orders/${ORDER_ID}/payment-session?cancel=1`, {
      method: 'POST', headers: { origin: 'http://localhost' },
    }), context);
    expect(cancelledRes.status).toBe(200);
    await expect(cancelledRes.json()).resolves.toEqual({ data: { canReviewCart: true }, error: null });
    expect(mocks.toyyibpayDeactivate).toHaveBeenCalledWith('bill1234');
    expect(mocks.finalizeCheckout).toHaveBeenCalledWith('finalize_checkout', expect.objectContaining({
      p_checkout_session_id: CHECKOUT_ID,
      p_outcome: 'cancelled',
    }));
  });

  it('allows review-cart on an expired non-Stripe checkout after releasing expired hold', async () => {
    mocks.toyyibpayConfigured.mockReturnValue(true);
    mocks.toyyibpayEvidence.mockResolvedValueOnce({
      status: 'failed',
      rawStatus: '3',
      amountSen: 960,
      providerEventReference: 'TP125',
      externalReference: CHECKOUT_ID,
    });
    mocks.tables.mockImplementation((table: string) => {
      if (table === 'checkout_sessions') return query({
        id: CHECKOUT_ID,
        user_id: USER_ID,
        order_id: ORDER_ID,
        payment_method: 'bank_transfer',
        status: 'expired',
        currency: 'MYR',
        total_amount: 9.6,
        expires_at: new Date(Date.now() - 60_000).toISOString(),
      });
      if (table === 'payments') return query({
        provider: 'toyyibpay',
        provider_payment_id: 'bill1234',
        status: 'requires_action',
        amount: 9.6,
      });
      throw new Error(`Unexpected table ${table}`);
    });

    const response = await request('POST');

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ data: { canReviewCart: true }, error: null });
    expect(mocks.finalizeCheckout).toHaveBeenCalledWith('finalize_checkout', expect.objectContaining({
      p_checkout_session_id: CHECKOUT_ID,
      p_outcome: 'expired',
    }));

    mocks.finalizeCheckout.mockClear();
    mocks.toyyibpayEvidence.mockResolvedValueOnce(null);
    mocks.toyyibpayDeactivate.mockResolvedValueOnce('unavailable');
    mocks.tables.mockImplementation((table: string) => {
      if (table === 'checkout_sessions') return query({
        id: CHECKOUT_ID,
        user_id: USER_ID,
        order_id: ORDER_ID,
        payment_method: 'bank_transfer',
        status: 'expired',
        currency: 'MYR',
        total_amount: 9.6,
        expires_at: new Date(Date.now() - 5 * 60_000).toISOString(),
      });
      if (table === 'payments') return query({
        id: 'pay-expired-grace',
        provider: 'toyyibpay',
        provider_payment_id: 'bill1234',
        status: 'requires_action',
        amount: 9.6,
      });
      throw new Error(`Unexpected table ${table}`);
    });
    const expiredGraceRes = await request('POST');
    expect(expiredGraceRes.status).toBe(200);
    await expect(expiredGraceRes.json()).resolves.toEqual({ data: { canReviewCart: true }, error: null });
    expect(mocks.finalizeCheckout).toHaveBeenCalledWith('finalize_checkout', expect.objectContaining({
      p_checkout_session_id: CHECKOUT_ID,
      p_outcome: 'expired',
    }));

    mocks.finalizeCheckout.mockResolvedValueOnce({ data: { status: 'paid' }, error: null });
    const paidPaymentBuilder = query({
      id: 'pay-race-1',
      provider: 'toyyibpay',
      provider_payment_id: 'bill1234',
      status: 'requires_action',
      amount: 9.6,
    });
    mocks.toyyibpayEvidence.mockResolvedValueOnce(null);
    mocks.toyyibpayDeactivate.mockResolvedValueOnce('deactivated');
    mocks.tables.mockImplementation((table: string) => {
      if (table === 'checkout_sessions') return query({
        id: CHECKOUT_ID,
        user_id: USER_ID,
        order_id: ORDER_ID,
        payment_method: 'bank_transfer',
        status: 'expired',
        currency: 'MYR',
        total_amount: 9.6,
        expires_at: new Date(Date.now() - 5 * 60_000).toISOString(),
      });
      if (table === 'payments') return paidPaymentBuilder;
      throw new Error(`Unexpected table ${table}`);
    });
    const concurrentPaidRes = await request('POST');
    expect(concurrentPaidRes.status).toBe(200);
    await expect(concurrentPaidRes.json()).resolves.toEqual({
      data: { canResume: false, reason: 'processing' },
      error: null,
    });
    expect(paidPaymentBuilder.update).not.toHaveBeenCalled();
  });

  it('resumes a zero-external wallet_split checkout so the customer can complete wallet settlement directly', async () => {
    mocks.tables.mockImplementation((table: string) => {
      if (table === 'checkout_sessions') return query({
        id: CHECKOUT_ID,
        user_id: USER_ID,
        order_id: ORDER_ID,
        payment_method: 'wallet_split',
        status: 'pending_payment',
        currency: 'MYR',
        total_amount: 40,
        expires_at: checkoutExpiresAt,
      });
      if (table === 'payments') return query({
        provider: 'platform_wallet',
        provider_payment_id: null,
        status: 'pending',
        amount: 0,
      });
      throw new Error(`Unexpected table ${table}`);
    });

    const response = await request();

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      data: {
        canResume: true,
        provider: 'platform_wallet',
        checkoutSessionId: CHECKOUT_ID,
        expiresAt: checkoutExpiresAt,
        serverNow: expect.any(String),
      },
      error: null,
    });
  });
});
