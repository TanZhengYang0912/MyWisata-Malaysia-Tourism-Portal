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
    mocks.listSessions.mockResolvedValue({ data: [{ id: 'cs_1', metadata: { order_id: 'order-1' } }] });
    mocks.rpc.mockResolvedValue({ error: null });
    mocks.audit.mockResolvedValue({ error: null });
  });
  afterEach(() => vi.unstubAllEnvs());

  it('marks the disputed order', async () => {
    expect((await send()).status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith('mark_order_financial_outcome', expect.objectContaining({ p_order_id: 'order-1', p_status: 'chargeback' }));
  });

  it('rejects a dispute whose livemode does not match this deployment', async () => {
    mocks.constructEvent.mockReturnValue({
      id: 'evt_dispute_live', type: 'charge.dispute.created', created: 1_791_408_000,
      data: { object: { id: 'dp_live', livemode: true, charge: 'ch_1', payment_intent: 'pi_1', amount: 2800, currency: 'myr' } },
    });
    expect((await send()).status).toBe(409);
    expect(mocks.listSessions).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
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

  it('keeps a deterministic audit record of a dispute that matches no order and ignores duplicate PK retries', async () => {
    mocks.listSessions.mockResolvedValue({ data: [] });
    mocks.payment.mockResolvedValue({ data: null, error: null });
    expect((await send()).status).toBe(200);
    const firstInsert = mocks.audit.mock.calls[0]?.[0] as { id?: string; entity_id?: string };
    expect(firstInsert).toMatchObject({ action: 'payment.dispute_unmatched' });
    expect(firstInsert.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(firstInsert.id).toBe(firstInsert.entity_id);

    mocks.audit.mockResolvedValueOnce({ error: { code: '23505', message: 'duplicate key' } });
    expect((await send()).status).toBe(200);
    const secondInsert = mocks.audit.mock.calls[1]?.[0] as { id?: string };
    expect(secondInsert.id).toBe(firstInsert.id);

    mocks.audit.mockResolvedValue({ error: { message: 'timeout' } });
    expect((await send()).status).toBe(500);
  });

  it('records charge.dispute.closed outcomes with deterministic id', async () => {
    mocks.constructEvent.mockReturnValue({
      id: 'evt_dispute_won', type: 'charge.dispute.closed', created: 1_791_408_000,
      data: { object: { id: 'dp_1', livemode: false, status: 'won', charge: 'ch_1', payment_intent: 'pi_1', amount: 2800, currency: 'myr' } },
    });
    expect((await send()).status).toBe(200);
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      action: 'payment.dispute_won',
      entity_type: 'order',
      entity_id: 'order-1',
    }));
  });

  it('alerts on direct Stripe Dashboard charge.refunded and skips exclusively managed refunds', async () => {
    mocks.constructEvent.mockReturnValue({
      id: 'evt_ch_ref_managed', type: 'charge.refunded', created: 1_791_408_000,
      data: { object: {
        id: 'ch_1', livemode: false, payment_intent: 'pi_1', amount: 5000, amount_refunded: 5000, currency: 'myr',
        refunds: { data: [{ metadata: { mylawatan_refund_id: 'ref-1' } }] },
      } },
    });
    expect((await send()).status).toBe(200);
    expect(mocks.audit).not.toHaveBeenCalled();

    mocks.constructEvent.mockReturnValue({
      id: 'evt_ch_ref_direct', type: 'charge.refunded', created: 1_791_408_000,
      data: { object: {
        id: 'ch_2', livemode: false, payment_intent: 'pi_2', amount: 5000, amount_refunded: 2000, currency: 'myr',
        refunds: { data: [{ metadata: {} }] },
      } },
    });
    expect((await send()).status).toBe(200);
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      action: 'payment.direct_refund_review_required',
      entity_type: 'stripe_charge',
    }));
  });
});
