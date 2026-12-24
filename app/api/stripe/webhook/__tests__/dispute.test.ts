import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ constructEvent: vi.fn(), listSessions: vi.fn(), rpc: vi.fn(), payment: vi.fn(), audit: vi.fn() }));
vi.mock('next/headers', () => ({ headers: vi.fn(async () => new Headers({ 'stripe-signature': 'sig_test' })) }));
vi.mock('@/lib/stripe', () => ({
  stripe: { webhooks: { constructEvent: mocks.constructEvent }, checkout: { sessions: { list: mocks.listSessions } } },
}));
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: vi.fn(() => ({
    rpc: mocks.rpc,
    from: (table: string) => table === 'audit_logs'
      ? { insert: mocks.audit }
      : { select: () => ({ eq: () => ({ maybeSingle: mocks.payment }) }) },
  })),
}));
vi.mock('@/lib/email/events', () => ({ enqueueUserTransactionEmail: vi.fn() }));
vi.mock('@/lib/email/payment', () => ({ getPaymentEmailType: vi.fn() }));
vi.mock('@/lib/vendor-notifications/order-events', () => ({ emitOrderVendorEvent: vi.fn() }));
vi.mock('@/lib/log', () => ({ log: vi.fn() }));
vi.mock('@/lib/request-id', () => ({ getRequestId: vi.fn(() => 'request-test') }));

import { POST } from '../route';

const send = () => POST(new Request('http://localhost/api/stripe/webhook', { method: 'POST', body: '{}' }));

describe('POST /api/stripe/webhook disputes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('STRIPE_WEBHOOK_SECRET', 'whsec_test');
    mocks.constructEvent.mockReturnValue({
      id: 'evt_dispute', type: 'charge.dispute.created', created: 1_791_408_000,
      data: { object: { id: 'dp_1', charge: 'ch_1', payment_intent: 'pi_1', amount: 2800, currency: 'myr' } },
    });
    mocks.payment.mockResolvedValue({ data: { order_id: 'order-1' }, error: null });
    mocks.listSessions.mockResolvedValue({ data: [] });
    mocks.rpc.mockResolvedValue({ error: null });
    mocks.audit.mockResolvedValue({ error: null });
  });
  afterEach(() => vi.unstubAllEnvs());

  it('marks the disputed order', async () => {
    expect((await send()).status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith('mark_order_financial_outcome', expect.objectContaining({ p_order_id: 'order-1', p_status: 'chargeback' }));
  });

  it('asks Stripe to retry when the outcome cannot be saved', async () => {
    mocks.rpc.mockResolvedValue({ error: { message: 'timeout' } });
    expect((await send()).status).toBe(500);
  });

  it('asks Stripe to retry when the payment lookup fails', async () => {
    mocks.payment.mockResolvedValue({ data: null, error: { message: 'timeout' } });
    expect((await send()).status).toBe(500);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('keeps a record of a dispute that matches no order', async () => {
    mocks.payment.mockResolvedValue({ data: null, error: null });
    expect((await send()).status).toBe(200);
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ action: 'payment.dispute_unmatched' }));
    mocks.audit.mockResolvedValue({ error: { message: 'timeout' } });
    expect((await send()).status).toBe(500);
  });
});
