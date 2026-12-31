import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  from: vi.fn(),
  serviceFrom: vi.fn(),
  select: vi.fn(),
  eq: vi.fn(),
  order: vi.fn(),
  serviceRpc: vi.fn(),
  userRpc: vi.fn(),
  retrieveConnectAccountStatus: vi.fn(),
  verifyDestination: vi.fn(),
  capabilities: vi.fn(),
  resolveTngIdentity: vi.fn(),
  tngMatches: vi.fn(),
  resolveCapability: vi.fn(),
}));
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(async () => ({ auth: { getUser: mocks.getUser }, from: mocks.from, rpc: mocks.userRpc })) }));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: vi.fn(() => ({ rpc: mocks.serviceRpc, from: mocks.serviceFrom })) }));
vi.mock('@/lib/payouts/providers/tng-direct-credit', () => ({
  createTngDirectCreditProvider: vi.fn(() => ({ verifyDestination: mocks.verifyDestination })),
}));
vi.mock('@/lib/payouts/destinations', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/payouts/destinations')>();
  return { ...original, getPayoutDestinationCapabilities: mocks.capabilities };
});
vi.mock('@/lib/stripe/connect-status', () => ({ retrieveConnectAccountStatus: mocks.retrieveConnectAccountStatus }));
vi.mock('@/lib/payouts/tng-identity', () => ({
  resolveVerifiedTngIdentity: mocks.resolveTngIdentity,
  tngDestinationMatchesIdentity: mocks.tngMatches,
}));
vi.mock('@/lib/auth/customer-capabilities.server', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/auth/customer-capabilities.server')>();
  return {
    ...original,
    resolveServerCustomerCapability: mocks.resolveCapability,
  };
});

import { DELETE, GET, PATCH, POST } from '../route';

describe('GET /api/wallet/destinations', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null });
    mocks.from.mockReturnValue({ select: mocks.select });
    mocks.serviceFrom.mockReturnValue({ select: mocks.select });
    mocks.select.mockReturnValue({ eq: mocks.eq });
    mocks.eq.mockReturnValue({ order: mocks.order });
    mocks.order.mockImplementationOnce(() => ({ order: mocks.order }));
    mocks.order.mockResolvedValue({ data: [{ id: 'dest-1', dest_type: 'bank', provider: 'stripe_connect', label: 'Bank ****1234', masked_ref: '****1234', verification_status: 'verified', is_default: true }], error: null });
    mocks.capabilities.mockReturnValue({ bank_account: { enabled: true, provider: 'stripe_connect' }, e_wallet: { enabled: false, provider: 'tng_direct_credit' } });
    mocks.resolveTngIdentity.mockResolvedValue({ ok: false, code: 'PAYOUT_PROVIDER_UNSUPPORTED', message: 'unsupported', status: 422 });
    mocks.tngMatches.mockReturnValue(false);
    mocks.resolveCapability.mockResolvedValue({
      allowed: true,
      blockerCode: null,
      nextAction: 'none',
    });
  });

  it('returns masked destinations and disables unsupported E-wallets', async () => {
    const response = await GET();

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ data: { destinations: [{ id: 'dest-1', type: 'bank_account', status: 'verified' }], capabilities: { e_wallet: { enabled: false } } } });
  });

  it('persists a provider-verified TNG destination through the service-only RPC', async () => {
    mocks.capabilities.mockReturnValue({ bank_account: { enabled: true, provider: 'stripe_connect' }, e_wallet: { enabled: true, provider: 'tng_direct_credit' } });
    mocks.resolveTngIdentity.mockResolvedValue({
      ok: true,
      identity: { providerReference: 'tng_dest_opaque', maskedReference: '+60••••6789' },
    });
    mocks.serviceRpc.mockResolvedValue({
      data: {
        id: 'dest-tng', dest_type: 'ewallet', provider: 'tng_direct_credit', label: 'TNG eWallet',
        masked_ref: '+60••••6789', verification_status: 'verified', is_default: false, cooldown_until: null,
      },
      error: null,
    });

    const response = await POST(new Request('http://localhost/api/wallet/destinations', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost' },
      body: JSON.stringify({ type: 'e_wallet' }),
    }));

    expect(response.status).toBe(201);
    expect(mocks.serviceRpc).toHaveBeenCalledWith('save_verified_payout_destination', {
      p_user_id: 'user-1',
      p_dest_type: 'ewallet',
      p_provider: 'tng_direct_credit',
      p_provider_reference: 'tng_dest_opaque',
      p_label: 'TNG eWallet',
      p_masked_ref: '+60••••6789',
      p_is_default: false,
    });
    expect(mocks.serviceFrom).not.toHaveBeenCalledWith('payout_destinations');
  });

  it('writes bank payout status with the service client for the account stored on the signed-in user', async () => {
    const maybeSingle = vi.fn().mockResolvedValue({ data: { stripe_connect_account_id: 'acct_own', stripe_payouts_enabled: false }, error: null });
    mocks.eq.mockReturnValue({ maybeSingle });
    mocks.userRpc.mockResolvedValue({ data: null, error: null });
    mocks.retrieveConnectAccountStatus.mockResolvedValue({ accountId: 'acct_own', payoutsEnabled: true });
    mocks.serviceRpc.mockImplementation(async (name: string) => name === 'update_connect_status'
      ? { data: null, error: null }
      : {
          data: {
            id: 'dest-bank', dest_type: 'bank', provider: 'stripe_connect', label: 'Main account',
            masked_ref: 'Bank account on file', verification_status: 'verified', is_default: true, cooldown_until: null,
          },
          error: null,
        });

    const response = await POST(new Request('http://localhost/api/wallet/destinations', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost' },
      body: JSON.stringify({ type: 'bank_account', isDefault: true }),
    }));

    expect(response.status).toBe(201);
    expect(mocks.eq).toHaveBeenCalledWith('id', 'user-1');
    expect(mocks.serviceRpc).toHaveBeenCalledWith('update_connect_status', {
      p_connect_account_id: 'acct_own',
      p_payouts_enabled: true,
    });
    expect(mocks.userRpc).not.toHaveBeenCalled();
  });

  it('rejects a browser-supplied payout account before any write', async () => {
    const response = await POST(new Request('http://localhost/api/wallet/destinations', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost' },
      body: JSON.stringify({ type: 'bank_account', accountId: 'acct_other' }),
    }));

    expect(response.status).toBe(422);
    expect(mocks.serviceRpc).not.toHaveBeenCalled();
  });

  it('rejects browser-supplied TNG identity and label fields before resolving the verified phone', async () => {
    mocks.capabilities.mockReturnValue({ bank_account: { enabled: true, provider: 'stripe_connect' }, e_wallet: { enabled: true, provider: 'tng_direct_credit' } });

    const response = await POST(new Request('http://localhost/api/wallet/destinations', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost' },
      body: JSON.stringify({ type: 'e_wallet', label: '+60123456789' }),
    }));
    const body = await response.json();

    expect(response.status).toBe(422);
    expect(body.error).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(mocks.resolveTngIdentity).not.toHaveBeenCalled();
    expect(mocks.serviceRpc).not.toHaveBeenCalled();
  });

  it('disables historical TNG destinations that do not match the current verified phone', async () => {
    mocks.capabilities.mockReturnValue({ bank_account: { enabled: true, provider: 'stripe_connect' }, e_wallet: { enabled: true, provider: 'tng_direct_credit' } });
    mocks.resolveTngIdentity.mockResolvedValue({
      ok: true,
      identity: { providerReference: 'tng_dest_current', maskedReference: '+60••••3951' },
    });
    mocks.tngMatches.mockImplementation((reference: string) => reference === 'tng_dest_current');
    mocks.order.mockReset();
    mocks.order.mockImplementationOnce(() => ({ order: mocks.order }));
    mocks.order.mockResolvedValue({
      data: [
        { id: 'current', dest_type: 'ewallet', provider: 'tng_direct_credit', label: '+60177143951', masked_ref: '+60••••3951', provider_reference: 'tng_dest_current', verification_status: 'verified', is_default: true },
        { id: 'old', dest_type: 'ewallet', provider: 'tng_direct_credit', label: '+60120000000', masked_ref: '+60••••0000', provider_reference: 'tng_dest_old', verification_status: 'verified', is_default: false },
      ],
      error: null,
    });

    const response = await GET();
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data).toMatchObject({
      destinations: [
        { id: 'current', status: 'verified', displayLabel: 'TNG eWallet +60••••3951' },
        { id: 'old', status: 'disabled', displayLabel: 'TNG eWallet +60••••0000' },
      ],
      tngIdentity: { maskedPhone: '+60••••3951' },
    });
    expect(JSON.stringify(body)).not.toContain('tng_dest_current');
    expect(JSON.stringify(body)).not.toContain('tng_dest_old');
    expect(JSON.stringify(body)).not.toContain('+60177143951');
    expect(JSON.stringify(body)).not.toContain('+60120000000');
    expect(mocks.serviceFrom).toHaveBeenCalledWith('payout_destinations');
  });

  it('requires withdrawal capability before saving a destination', async () => {
    mocks.resolveCapability.mockResolvedValue({
      allowed: false,
      blockerCode: 'KYC_REQUIRED',
      nextAction: 'submit_kyc',
    });

    const response = await POST(new Request('http://localhost/api/wallet/destinations', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost' },
      body: JSON.stringify({ type: 'e_wallet' }),
    }));

    expect(response.status).toBe(403);
    expect(mocks.serviceRpc).not.toHaveBeenCalled();
  });

  it('switches the default destination on same-origin PATCH and blocks cooled-down targets', async () => {
    const destUuid = '33333333-3333-4333-8333-333333333333';
    mocks.serviceRpc.mockResolvedValueOnce({
      data: {
        id: destUuid,
        dest_type: 'ewallet',
        provider: 'tng_direct_credit',
        label: 'TNG eWallet',
        masked_ref: '+60••••3951',
        verification_status: 'verified',
        is_default: true,
        cooldown_until: null,
      },
      error: null,
    });

    const okResponse = await PATCH(new Request('http://localhost/api/wallet/destinations', {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        origin: 'http://localhost',
        'sec-fetch-site': 'same-origin',
      },
      body: JSON.stringify({ destinationId: destUuid }),
    }));
    expect(okResponse.status).toBe(200);
    expect(mocks.serviceRpc).toHaveBeenCalledWith('set_default_payout_destination', {
      p_user_id: 'user-1',
      p_destination_id: destUuid,
    });

    mocks.serviceRpc.mockResolvedValueOnce({
      data: null,
      error: { message: 'payout_destination_cooldown' },
    });
    const cooldownResponse = await PATCH(new Request('http://localhost/api/wallet/destinations', {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        origin: 'http://localhost',
        'sec-fetch-site': 'same-origin',
      },
      body: JSON.stringify({ destinationId: destUuid }),
    }));
    expect(cooldownResponse.status).toBe(409);
  });

  it('removes an unused destination on DELETE and blocks destinations with active withdrawals', async () => {
    const destUuid = '44444444-4444-4444-8444-444444444444';
    mocks.serviceRpc.mockResolvedValueOnce({ data: { removed: true, id: destUuid, mode: 'deleted' }, error: null });

    const okResponse = await DELETE(new Request(`http://localhost/api/wallet/destinations?destinationId=${destUuid}`, {
      method: 'DELETE',
      headers: {
        origin: 'http://localhost',
        'sec-fetch-site': 'same-origin',
      },
    }));
    expect(okResponse.status).toBe(200);
    expect(mocks.serviceRpc).toHaveBeenCalledWith('remove_payout_destination', {
      p_user_id: 'user-1',
      p_destination_id: destUuid,
    });

    mocks.serviceRpc.mockResolvedValueOnce({ data: null, error: { message: 'active_withdrawal_exists' } });
    const conflictResponse = await DELETE(new Request(`http://localhost/api/wallet/destinations?destinationId=${destUuid}`, {
      method: 'DELETE',
      headers: {
        origin: 'http://localhost',
        'sec-fetch-site': 'same-origin',
      },
    }));
    expect(conflictResponse.status).toBe(409);
  });
});
