import { beforeEach, describe, expect, it, vi } from 'vitest';

const GUEST_SUBJECT_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '22222222-2222-4222-8222-222222222222';
const SESSION_ID = '33333333-3333-4333-8333-333333333333';
const ORDER_ID = '44444444-4444-4444-8444-444444444444';

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  readGuestCookie: vi.fn(),
  resolveGuestSession: vi.fn(),
  capabilityDecision: vi.fn(),
  serviceFrom: vi.fn(),
  serviceRpc: vi.fn(),
  toyyibpayConfigured: vi.fn(() => true),
  toyyibpayEvidence: vi.fn(),
  toyyibpayDeactivate: vi.fn(async (_billCode: string): Promise<'deactivated' | 'unavailable'> => 'deactivated'),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: mocks.getUser },
  })),
}));

vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: vi.fn(() => ({
    from: mocks.serviceFrom,
    rpc: mocks.serviceRpc,
  })),
}));

vi.mock('@/lib/auth/customer-capabilities.server', () => ({
  resolveServerCustomerCapability: mocks.capabilityDecision,
  customerCapabilityFailure: () => null,
}));

vi.mock('@/lib/checkout/guest-session', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/checkout/guest-session')>();
  return {
    ...actual,
    readGuestCookie: mocks.readGuestCookie,
    resolveGuestSession: mocks.resolveGuestSession,
  };
});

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

vi.mock('@/lib/rate-limit/sliding-window', () => ({
  reserveSlidingWindowRateLimit: vi.fn(async () => true),
}));

import { resolveCheckoutSubject } from '../subject';

function makeQuery(data: unknown) {
  const builder: Record<string, unknown> = {};
  for (const method of ['select', 'eq', 'is', 'in', 'gt', 'order', 'limit', 'update']) {
    builder[method] = vi.fn(() => builder);
  }
  builder.limit = vi.fn(() => {
    const resolved = Promise.resolve({ data, error: null });
    return Object.assign(resolved, builder);
  });
  builder.maybeSingle = vi.fn(async () => ({ data, error: null }));
  return builder;
}

describe('resolveCheckoutSubject guest ToyyibPay hold protection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getUser.mockResolvedValue({ data: { user: { id: USER_ID, email: 'buyer@example.com' } }, error: null });
    mocks.capabilityDecision.mockResolvedValue({ allowed: true });
    mocks.readGuestCookie.mockReturnValue('guest-cookie');
    mocks.resolveGuestSession.mockResolvedValue({ guestSubjectId: GUEST_SUBJECT_ID });
    mocks.serviceRpc.mockResolvedValue({ data: {}, error: null });
  });

  function setupGuestHold(paymentOverrides: Record<string, unknown>) {
    mocks.serviceFrom.mockImplementation((table: string) => {
      if (table === 'checkout_sessions') {
        return makeQuery([{ id: SESSION_ID, order_id: ORDER_ID, payment_method: 'bank_transfer' }]);
      }
      if (table === 'payments') {
        return makeQuery({
          id: 'pay-1',
          provider: 'toyyibpay',
          provider_payment_id: 'bill1234',
          provider_create_status: 'created',
          provider_create_attempted_at: new Date(Date.now() - 10_000).toISOString(),
          amount: 120,
          ...paymentOverrides,
        });
      }
      return makeQuery(null);
    });
  }

  it('skips cancelling a guest ToyyibPay hold when live bill evidence confirms paid', async () => {
    setupGuestHold({});
    mocks.toyyibpayEvidence.mockResolvedValue({
      status: 'succeeded',
      externalReference: SESSION_ID,
      amountSen: 12000,
    });

    await resolveCheckoutSubject(new Request('https://app.example/api/checkout/prepare', { method: 'POST' }));

    expect(mocks.serviceRpc).not.toHaveBeenCalledWith('guest_cancel_checkout', expect.anything());
  });

  it('skips cancelling a guest ToyyibPay hold during an active 30s bill-creation lease', async () => {
    setupGuestHold({
      provider_payment_id: null,
      provider_create_status: 'creating',
      provider_create_attempted_at: new Date(Date.now() - 5_000).toISOString(),
    });

    await resolveCheckoutSubject(new Request('https://app.example/api/checkout/prepare', { method: 'POST' }));

    expect(mocks.serviceRpc).not.toHaveBeenCalledWith('guest_cancel_checkout', expect.anything());
  });

  it('skips cancelling a guest ToyyibPay hold if live verification throws', async () => {
    setupGuestHold({});
    mocks.toyyibpayEvidence.mockRejectedValue(new Error('toyyibpay_timeout'));

    await resolveCheckoutSubject(new Request('https://app.example/api/checkout/prepare', { method: 'POST' }));

    expect(mocks.serviceRpc).not.toHaveBeenCalledWith('guest_cancel_checkout', expect.anything());
  });

  it('skips cancelling a guest ToyyibPay hold when live bill evidence confirms pending (2 or 4)', async () => {
    setupGuestHold({});
    mocks.toyyibpayEvidence.mockResolvedValue({
      status: 'pending',
      rawStatus: '4',
      externalReference: SESSION_ID,
      amountSen: 12000,
    });

    await resolveCheckoutSubject(new Request('https://app.example/api/checkout/prepare', { method: 'POST' }));

    expect(mocks.serviceRpc).not.toHaveBeenCalledWith('guest_cancel_checkout', expect.anything());
  });

  it('skips cancelling a guest ToyyibPay hold when ToyyibPay is unconfigured or evidence mismatches', async () => {
    setupGuestHold({});
    mocks.toyyibpayConfigured.mockReturnValueOnce(false);

    await resolveCheckoutSubject(new Request('https://app.example/api/checkout/prepare', { method: 'POST' }));
    expect(mocks.serviceRpc).not.toHaveBeenCalledWith('guest_cancel_checkout', expect.anything());

    mocks.toyyibpayConfigured.mockReturnValue(true);
    mocks.toyyibpayEvidence.mockResolvedValueOnce({
      status: 'failed',
      rawStatus: '3',
      externalReference: 'wrong-session',
      amountSen: 12000,
    });

    await resolveCheckoutSubject(new Request('https://app.example/api/checkout/prepare', { method: 'POST' }));
    expect(mocks.serviceRpc).not.toHaveBeenCalledWith('guest_cancel_checkout', expect.anything());
  });

  it('skips cancelling a guest ToyyibPay hold when bill deactivation is unavailable', async () => {
    setupGuestHold({});
    mocks.toyyibpayEvidence.mockResolvedValue(null);
    mocks.toyyibpayDeactivate.mockResolvedValueOnce('unavailable');

    await resolveCheckoutSubject(new Request('https://app.example/api/checkout/prepare', { method: 'POST' }));

    expect(mocks.toyyibpayDeactivate).toHaveBeenCalledWith('bill1234');
    expect(mocks.serviceRpc).not.toHaveBeenCalledWith('guest_cancel_checkout', expect.anything());
  });

  it('deactivates and cancels a guest ToyyibPay hold once bill verification confirms unpaid', async () => {
    setupGuestHold({});
    mocks.toyyibpayEvidence.mockResolvedValue(null);

    await resolveCheckoutSubject(new Request('https://app.example/api/checkout/prepare', { method: 'POST' }));

    expect(mocks.toyyibpayDeactivate).toHaveBeenCalledWith('bill1234');
    expect(mocks.serviceRpc).toHaveBeenCalledWith('guest_cancel_checkout', {
      p_checkout_session_id: SESSION_ID,
      p_guest_subject_id: GUEST_SUBJECT_ID,
      p_outcome: 'cancelled',
    });
  });
});
