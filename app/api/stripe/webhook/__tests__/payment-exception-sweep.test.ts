import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ORDER_ID = '1d4057cf-c821-4b05-a454-61dbdc42d32c';

const mocks = vi.hoisted(() => ({
  constructEvent: vi.fn(),
  rpc: vi.fn(),
  from: vi.fn(),
  insert: vi.fn(),
  processQueuedEventRefunds: vi.fn(),
  log: vi.fn(),
}));

vi.mock('next/headers', () => ({ headers: vi.fn(async () => new Headers({ 'stripe-signature': 'sig_test' })) }));
vi.mock('@/lib/stripe', () => ({ stripe: { webhooks: { constructEvent: mocks.constructEvent } } }));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: vi.fn(() => ({ rpc: mocks.rpc, from: mocks.from })) }));
vi.mock('@/lib/email/events', () => ({ enqueueUserTransactionEmail: vi.fn(), scheduleReceiptDelivery: vi.fn() }));
vi.mock('@/lib/email/payment', () => ({ getPaymentEmailType: vi.fn(() => ({ eventType: 'checkout_succeeded', keyPrefix: 'order_paid' })) }));
vi.mock('@/lib/vendor-notifications/order-events', () => ({ emitOrderVendorEvent: vi.fn() }));
vi.mock('@/lib/refunds/process-queued-event-refunds', () => ({ processQueuedEventRefunds: mocks.processQueuedEventRefunds }));
vi.mock('@/lib/log', () => ({ log: mocks.log }));
vi.mock('@/lib/request-id', () => ({ getRequestId: vi.fn(() => 'request-test') }));

import { POST } from '../route';

describe('POST /api/stripe/webhook payment_exception refund sweep failures', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('STRIPE_WEBHOOK_SECRET', 'whsec_test');
    mocks.insert.mockResolvedValue({ error: null });
    mocks.from.mockReturnValue({ insert: mocks.insert });
    mocks.constructEvent.mockReturnValue({
      id: 'evt_exception_1',
      type: 'checkout.session.completed',
      created: 1_791_408_000,
      livemode: false,
      data: {
        object: {
          id: 'cs_test_exception',
          payment_status: 'paid',
          amount_total: 5000,
          currency: 'myr',
          livemode: false,
          metadata: {
            user_id: '7df122f8-afae-4249-8504-bdd465a78f31',
            payment_kind: 'order',
            checkout_session_id: 'cs_checkout_exception',
          },
        },
      },
    });
    mocks.rpc.mockImplementation(async (name: string) => (
      name === 'settle_provider_checkout'
        ? { data: { idempotent: false, order_id: ORDER_ID, status: 'payment_exception' }, error: null }
        : { data: null, error: null }
    ));
  });

  afterEach(() => vi.unstubAllEnvs());

  it('persists an audit alert and returns 503 so Stripe retries when the refund sweep returns an error', async () => {
    mocks.processQueuedEventRefunds.mockResolvedValueOnce({
      processed: 0,
      awaitingProvider: 0,
      handedToAdmin: 0,
      error: 'refund queue unavailable',
    });

    const response = await POST(new Request('http://localhost/api/stripe/webhook', {
      method: 'POST',
      body: '{"id":"evt_exception_1"}',
    }));

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({ received: false, error: 'refund_sweep_failed' });
    expect(mocks.insert).toHaveBeenCalledWith(expect.objectContaining({
      action: 'payment.exception_refund_sweep_failed',
      entity_type: 'order',
      entity_id: ORDER_ID,
      after_data: expect.objectContaining({
        session_id: 'cs_test_exception',
        error: 'refund queue unavailable',
      }),
    }));
  });
});
