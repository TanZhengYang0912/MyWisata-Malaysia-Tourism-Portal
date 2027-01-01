// These business-rule fixtures represent a session that has completed staff verification.
vi.mock("@/lib/auth/staff-assurance", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/auth/staff-assurance")>()), requireStaffAssurance: vi.fn(async () => null) }));
import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('@/lib/auth/staff-assurance', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/auth/staff-assurance')>()), requireStaffAssurance: vi.fn(async () => null) }));

const REFUND_ID = '33333333-3333-4333-8333-333333333333';
const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  rolesSelect: vi.fn(),
  serviceFrom: vi.fn(),
  serviceRpc: vi.fn(),
  retrieveSession: vi.fn(),
  createRefund: vi.fn(),
  listRefunds: vi.fn(),
  adminGuard: vi.fn(),
}));

vi.mock('@/lib/staff-permissions/server', () => ({ requireStaffPermission: mocks.adminGuard }));

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: mocks.getUser },
    from: () => ({ select: () => ({ eq: () => mocks.rolesSelect() }) }),
    rpc: vi.fn(),
  })),
}));
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: vi.fn(() => ({ from: mocks.serviceFrom, rpc: mocks.serviceRpc })),
}));
vi.mock('@/lib/stripe', () => ({
  stripe: {
    checkout: { sessions: { retrieve: mocks.retrieveSession } },
    refunds: { create: mocks.createRefund, list: mocks.listRefunds },
  },
}));

vi.mock('@/lib/admin/refund-collection', () => ({ findCollectedLines: vi.fn(async () => ({ lines: new Map(), error: null })) }));

import { POST } from '../route';

function queryResult(data: unknown) {
  const terminal = Promise.resolve({ data, error: null });
  const builder: Record<string, unknown> = {};
  for (const method of ['select', 'eq', 'is', 'update']) builder[method] = vi.fn(() => builder);
  builder.maybeSingle = vi.fn(() => terminal);
  builder.then = terminal.then.bind(terminal);
  return builder;
}

describe('POST /api/admin/refunds/:refundId Stripe refund', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.serviceRpc.mockResolvedValue({ data: { status: 'processed' }, error: null });
    mocks.getUser.mockResolvedValue({ data: { user: { id: '11111111-1111-4111-8111-111111111111' } }, error: null });
    mocks.adminGuard.mockResolvedValue({ db: {}, user: { id: '11111111-1111-4111-8111-111111111111' }, response: null });
    mocks.rolesSelect.mockResolvedValue({ data: [{ roles: { name: 'super_admin' } }] });
    mocks.serviceFrom.mockImplementation((table: string) => queryResult(table === 'refunds' ? {
      id: REFUND_ID,
      order_id: '44444444-4444-4444-8444-444444444444',
      payment_id: '55555555-5555-4555-8555-555555555555',
      amount: 50,
      status: 'pending',
      payments: { method: 'stripe_card', provider: 'stripe', provider_payment_id: 'cs_test_session_001' },
    } : null));
    mocks.retrieveSession.mockResolvedValue({ payment_intent: { id: 'pi_test_001' } });
    mocks.createRefund.mockResolvedValue({ id: 're_test_001', status: 'succeeded', amount: 5000, currency: 'myr' });
    mocks.listRefunds.mockResolvedValue({ data: [], has_more: false });
  });

  it('ties the Stripe idempotency key to the refund request and its attempt', async () => {
    const response = await POST(new Request('http://localhost', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'approve' }),
    }), { params: Promise.resolve({ refundId: REFUND_ID }) });

    expect(response.status).toBe(200);
    expect(mocks.createRefund).toHaveBeenCalledWith(
      { payment_intent: 'pi_test_001', amount: 5000, metadata: { mylawatan_refund_id: REFUND_ID } },
      { idempotencyKey: expect.stringMatching(new RegExp(`^refund:${REFUND_ID}:[0-9a-f-]{36}$`)) },
    );
  });

  const approve = () => POST(new Request('http://localhost', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'approve' }),
  }), { params: Promise.resolve({ refundId: REFUND_ID }) });
  const released = () => mocks.serviceRpc.mock.calls.some(([name]) => name === 'release_event_refund_review_claim');
  const stripeError = (type: string, statusCode?: number, code?: string) => Object.assign(new Error('stripe'), { type, statusCode, code });

  it('releases the claim when Stripe refuses for too little balance', async () => {
    mocks.createRefund.mockRejectedValueOnce(stripeError('StripeInvalidRequestError', 400, 'balance_insufficient'));
    const response = await approve();
    expect(response.status).toBe(502);
    await expect(response.json()).resolves.toMatchObject({ error: { code: 'REFUND_REFUSED' } });
    expect(released()).toBe(true);
  });

  it.each([
    ['a timeout', stripeError('StripeConnectionError')],
    ['charge_already_refunded', stripeError('StripeInvalidRequestError', 400, 'charge_already_refunded')],
  ])('keeps the claim after %s', async (_name, error) => {
    mocks.createRefund.mockRejectedValueOnce(error);
    const response = await approve();
    await expect(response.json()).resolves.toMatchObject({ error: { code: 'REFUND_RESULT_UNKNOWN' } });
    expect(released()).toBe(false);
  });

  it('keeps the claim when the outcome cannot be saved', async () => {
    mocks.serviceRpc.mockImplementation(async (name: string) => (
      name === 'record_order_refund_provider_outcome' ? { data: null, error: { message: 'db_write_failed' } } : { data: {}, error: null }
    ));
    expect((await approve()).status).toBe(409);
    expect(released()).toBe(false);
  });
});
