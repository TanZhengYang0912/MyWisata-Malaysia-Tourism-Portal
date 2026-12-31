import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  constructEvent: vi.fn(),
  rpc: vi.fn(),
  enqueueUserTransactionEmail: vi.fn(),
}));

vi.mock('next/headers', () => ({ headers: vi.fn(async () => new Headers({ 'stripe-signature': 'sig_test' })) }));
vi.mock('@/lib/stripe', () => ({ stripe: { webhooks: { constructEvent: mocks.constructEvent } } }));
vi.mock('@/lib/stripe/live-mode', () => ({ isStripeLiveDeployment: () => false }));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: vi.fn(() => ({ rpc: mocks.rpc })) }));
vi.mock('@/lib/email/events', () => ({
  enqueueUserTransactionEmail: mocks.enqueueUserTransactionEmail,
  scheduleReceiptDelivery: vi.fn(),
}));
vi.mock('@/lib/email/payment', () => ({ getPaymentEmailType: () => ({ eventType: 'checkout_succeeded', keyPrefix: 'wallet_topup' }) }));
vi.mock('@/lib/vendor-notifications/order-events', () => ({ emitOrderVendorEvent: vi.fn() }));
vi.mock('@/lib/refunds/process-queued-event-refunds', () => ({ processQueuedEventRefunds: vi.fn() }));
vi.mock('@/lib/cache/revalidate-catalogue', () => ({ revalidatePublicCatalogue: vi.fn() }));
vi.mock('@/lib/log', () => ({ log: vi.fn() }));
vi.mock('@/lib/request-id', () => ({ getRequestId: () => 'request-test' }));

import { POST } from '../route';

describe('Stripe webhook late terminal top-up recovery', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('STRIPE_WEBHOOK_SECRET', 'whsec_test');
    mocks.constructEvent.mockReturnValue({
      id: 'evt_late_topup_paid',
      type: 'checkout.session.completed',
      created: 1_791_408_000,
      data: { object: {
        id: 'cs_late_topup',
        payment_status: 'paid',
        amount_total: 5000,
        currency: 'myr',
        livemode: false,
        payment_intent: 'pi_late_topup',
        metadata: {
          user_id: 'user-late',
          payment_kind: 'topup',
          topup_operation_id: '11111111-1111-4111-8111-111111111111',
        },
      } },
    });
    mocks.rpc.mockImplementation(async (name: string) => name === 'apply_wallet_topup_payment'
      ? { data: { credited: true }, error: null }
      : { data: true, error: null });
    mocks.enqueueUserTransactionEmail.mockResolvedValue(undefined);
  });

  afterEach(() => vi.unstubAllEnvs());

  it('passes a paid session from a cancelled operation to the guarded settlement RPC', async () => {
    const response = await POST(new Request('http://localhost/api/stripe/webhook', {
      method: 'POST',
      body: '{"id":"evt_late_topup_paid"}',
    }));

    expect(response.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith('apply_wallet_topup_payment', expect.objectContaining({
      p_operation_id: '11111111-1111-4111-8111-111111111111',
      p_session_id: 'cs_late_topup',
      p_payment_status: 'paid',
      p_amount_sen: 5000,
    }));
    expect(mocks.enqueueUserTransactionEmail).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'user-late',
      reference: 'cs_late_topup',
      amountRm: 50,
    }));
  });
});
