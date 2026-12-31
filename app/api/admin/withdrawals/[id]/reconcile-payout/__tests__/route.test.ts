import { beforeEach, describe, expect, it, vi } from 'vitest';

const WITHDRAWAL_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '22222222-2222-4222-8222-222222222222';
const PROOF_ID = '33333333-3333-4333-8333-333333333333';

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  requireStaffAssurance: vi.fn(),
  verifyActiveGlobalRoles: vi.fn(),
  moderateWalletAction: vi.fn(),
  withdrawalSessionId: vi.fn(),
  serviceRpc: vi.fn(),
  serviceFrom: vi.fn(),
  scheduleEmailDelivery: vi.fn(),
  notifyApprovedVendorsForWithdrawal: vi.fn(),
  transfersRetrieve: vi.fn(),
  transfersList: vi.fn(),
  transfersCreateReversal: vi.fn(),
  payoutsRetrieve: vi.fn(),
  payoutsList: vi.fn(),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({ auth: { getUser: mocks.getUser } })),
}));
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: vi.fn(() => ({ rpc: mocks.serviceRpc, from: mocks.serviceFrom })),
}));
vi.mock('@/lib/stripe', () => ({
  stripe: {
    transfers: {
      retrieve: mocks.transfersRetrieve,
      list: mocks.transfersList,
      createReversal: mocks.transfersCreateReversal,
    },
    payouts: {
      retrieve: mocks.payoutsRetrieve,
      list: mocks.payoutsList,
    },
  },
}));
vi.mock('@/lib/auth/staff-assurance', () => ({ requireStaffAssurance: mocks.requireStaffAssurance }));
vi.mock('@/lib/entitlements/admin-guard', () => ({ verifyActiveGlobalRoles: mocks.verifyActiveGlobalRoles }));
vi.mock('@/lib/wallet/moderation-guard', () => ({ moderateWalletAction: mocks.moderateWalletAction }));
vi.mock('@/lib/wallet/withdrawal-authorization', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/wallet/withdrawal-authorization')>()),
  withdrawalSessionId: mocks.withdrawalSessionId,
}));
vi.mock('@/lib/email/events', () => ({ scheduleEmailDelivery: mocks.scheduleEmailDelivery }));
vi.mock('@/lib/payouts/notify-vendor', () => ({ notifyApprovedVendorsForWithdrawal: mocks.notifyApprovedVendorsForWithdrawal }));

import { POST } from '../route';

function req(body: Record<string, unknown>) {
  return new Request(`http://localhost/api/admin/withdrawals/${WITHDRAWAL_ID}/reconcile-payout`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function mockWithdrawalTables(
  withdrawalRow: Record<string, unknown> | null,
  providerEvents: Array<Record<string, unknown>> = [],
) {
  const rowWithClaim = withdrawalRow && !('payout_execution_claimed_at' in withdrawalRow)
    ? { ...withdrawalRow, payout_execution_claimed_at: new Date(Date.now() - 20 * 60_000).toISOString() }
    : withdrawalRow;
  mocks.serviceFrom.mockImplementation((table: string) => {
    if (table === 'withdrawal_requests') {
      return {
        select: vi.fn(() => ({
          eq: vi.fn(() => ({
            maybeSingle: vi.fn().mockResolvedValue({ data: rowWithClaim, error: null }),
          })),
        })),
      };
    }
    return {
      select: vi.fn(() => ({
        eq: vi.fn().mockResolvedValue({ data: providerEvents, error: null }),
      })),
    };
  });
}

describe('POST /api/admin/withdrawals/:id/reconcile-payout', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getUser.mockResolvedValue({ data: { user: { id: USER_ID } }, error: null });
    mocks.requireStaffAssurance.mockResolvedValue(null);
    mocks.verifyActiveGlobalRoles.mockResolvedValue('ok');
    mocks.moderateWalletAction.mockResolvedValue({ ok: true, categories: [] });
    mocks.withdrawalSessionId.mockResolvedValue('44444444-4444-4444-8444-444444444444');
    mocks.transfersRetrieve.mockResolvedValue({
      id: 'tr_1',
      amount: 10000,
      currency: 'myr',
      destination: 'acct_1',
      reversed: false,
    });
    mocks.transfersCreateReversal.mockResolvedValue({ id: 'trr_1' });
    mocks.transfersList.mockResolvedValue({ data: [], has_more: false });
    mocks.payoutsRetrieve.mockResolvedValue({ id: 'po_1', status: 'paid', amount: 10000, currency: 'myr' });
    mocks.payoutsList.mockResolvedValue({ data: [], has_more: false });
    mockWithdrawalTables({
      id: WITHDRAWAL_ID,
      amount: 100,
      status: 'processing',
      payout_provider: 'stripe_connect',
      stripe_transfer_id: 'tr_1',
      stripe_payout_id: 'po_1',
      payout_provider_event_id: null,
      destination_provider_reference: 'acct_1',
    });
    mocks.serviceRpc.mockImplementation(async (name: string) => {
      if (name === 'verify_staff_withdrawal_proof') {
        return { data: true, error: null };
      }
      if (name === 'record_stripe_connect_payout_event') {
        return { data: null, error: null };
      }
      return {
        data: { request_id: WITHDRAWAL_ID, status: 'paid', outcome: 'paid', user_id: '55555555-5555-4555-8555-555555555555', amount_rm: 100 },
        error: null,
      };
    });
  });

  it('requires Super Admin role, records Stripe finality proof, and delegates reconcile-payout with step-up proof', async () => {
    mocks.verifyActiveGlobalRoles.mockResolvedValueOnce('forbidden');
    const forbidden = await POST(req({
      proofId: PROOF_ID,
      outcome: 'unlock',
      note: 'Checked Stripe dashboard and confirmed no transfer exists.',
      reasonCategory: 'review_completed',
    }), { params: Promise.resolve({ id: WITHDRAWAL_ID }) });
    expect(forbidden.status).toBe(403);

    const ok = await POST(req({
      proofId: PROOF_ID,
      outcome: 'paid',
      note: 'Verified settled payout in Stripe Dashboard.',
      reasonCategory: 'review_completed',
    }), { params: Promise.resolve({ id: WITHDRAWAL_ID }) });
    expect(ok.status).toBe(200);
    expect(mocks.payoutsRetrieve).toHaveBeenCalledWith('po_1', {}, { stripeAccount: 'acct_1' });
    expect(mocks.serviceRpc).toHaveBeenCalledWith('atomic_reconcile_withdrawal_payout', expect.objectContaining({
      p_withdrawal_id: WITHDRAWAL_ID,
      p_proof_id: PROOF_ID,
      p_payload: expect.objectContaining({ outcome: 'paid' }),
      p_provider_event: expect.objectContaining({
        status: 'paid',
        verification_method: 'stripe_api_retrieve',
        ingestion_source: 'stripe_reconcile_api',
      }),
    }));
    expect(mocks.serviceRpc).not.toHaveBeenCalledWith('record_stripe_connect_payout_event', expect.anything());
    expect(mocks.scheduleEmailDelivery).toHaveBeenCalledOnce();
    expect(mocks.notifyApprovedVendorsForWithdrawal).toHaveBeenCalledOnce();
  });

  it('blocks marking Stripe payout paid or failed while payout is still in_transit without consuming proof', async () => {
    mocks.payoutsRetrieve.mockResolvedValue({ id: 'po_1', status: 'in_transit', amount: 10000, currency: 'myr' });

    const res = await POST(req({
      proofId: PROOF_ID,
      outcome: 'failed',
      note: 'Attempting to return funds while Stripe payout is in_transit.',
      reasonCategory: 'review_completed',
    }), { params: Promise.resolve({ id: WITHDRAWAL_ID }) });

    expect(res.status).toBe(409);
    expect(mocks.serviceRpc).not.toHaveBeenCalledWith('authorize_staff_withdrawal_action', expect.anything());
  });

  it.each([
    ['partly', { reversed: false, amount_reversed: 3000 }],
    ['fully', { reversed: true, amount_reversed: 10000 }],
  ])('refuses paid when the transfer was %s taken back', async (_label, override) => {
    mocks.transfersRetrieve.mockResolvedValue({ id: 'tr_1', amount: 10000, currency: 'myr', destination: 'acct_1', ...override });

    const res = await POST(req({
      proofId: PROOF_ID,
      outcome: 'paid',
      note: 'Checked this payout in the Stripe Dashboard.',
      reasonCategory: 'review_completed',
    }), { params: Promise.resolve({ id: WITHDRAWAL_ID }) });

    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe('PROVIDER_FINALITY_REQUIRED');
    expect(mocks.serviceRpc).not.toHaveBeenCalledWith('authorize_staff_withdrawal_action', expect.anything());
  });

  it('still returns the money of a failed payout whose transfer was fully reversed', async () => {
    mocks.transfersRetrieve.mockResolvedValue({ id: 'tr_1', amount: 10000, currency: 'myr', destination: 'acct_1', reversed: true, amount_reversed: 10000 });
    mocks.payoutsRetrieve.mockResolvedValue({ id: 'po_1', status: 'failed', amount: 10000, currency: 'myr' });

    const res = await POST(req({
      proofId: PROOF_ID,
      outcome: 'failed',
      note: 'Stripe shows this payout as failed and reversed.',
      reasonCategory: 'review_completed',
    }), { params: Promise.resolve({ id: WITHDRAWAL_ID }) });

    expect(res.status).toBe(200);
    expect(mocks.transfersCreateReversal).not.toHaveBeenCalled();
  });

  it('blocks unlocking when an un-reversed Stripe transfer exists', async () => {
    mockWithdrawalTables({
      id: WITHDRAWAL_ID,
      amount: 100,
      status: 'approved',
      payout_provider: 'stripe_connect',
      stripe_transfer_id: 'tr_1',
      stripe_payout_id: null,
      payout_provider_event_id: null,
      destination_provider_reference: 'acct_1',
    });
    mocks.transfersRetrieve.mockResolvedValueOnce({ id: 'tr_1', reversed: false });

    const res = await POST(req({
      proofId: PROOF_ID,
      outcome: 'unlock',
      note: 'Unlocking despite active un-reversed transfer.',
      reasonCategory: 'review_completed',
    }), { params: Promise.resolve({ id: WITHDRAWAL_ID }) });

    expect(res.status).toBe(409);
    expect(mocks.serviceRpc).not.toHaveBeenCalledWith('authorize_staff_withdrawal_action', expect.anything());
  });

  it('blocks TNG reconciliation when a payout reference exists without a verified hmac_sha256 event', async () => {
    mockWithdrawalTables({
      id: WITHDRAWAL_ID,
      amount: 100,
      status: 'processing',
      payout_provider: 'tng_direct_credit',
      stripe_transfer_id: null,
      stripe_payout_id: null,
      payout_provider_event_id: 'tng_payout_1',
      destination_provider_reference: 'tng_dest_1',
    }, []);

    const res = await POST(req({
      proofId: PROOF_ID,
      outcome: 'paid',
      note: 'Trying to mark TNG payout paid without callback proof.',
      reasonCategory: 'review_completed',
    }), { params: Promise.resolve({ id: WITHDRAWAL_ID }) });

    expect(res.status).toBe(409);
    expect(mocks.serviceRpc).not.toHaveBeenCalledWith('authorize_staff_withdrawal_action', expect.anything());
  });

  it.each([
    ['unlock', 'approved'],
    ['failed', 'processing'],
  ] as const)('blocks TNG %s after an unknown provider result without consuming proof', async (outcome, status) => {
    mockWithdrawalTables({
      id: WITHDRAWAL_ID,
      amount: 100,
      status,
      payout_provider: 'tng_direct_credit',
      stripe_transfer_id: null,
      stripe_payout_id: null,
      payout_provider_event_id: null,
      payout_failure_code: 'TNG_PAYOUT_RESULT_UNKNOWN',
      destination_provider_reference: 'tng_dest_1',
    }, []);

    const res = await POST(req({
      proofId: PROOF_ID,
      outcome,
      note: 'Provider response was lost; finality is still unknown.',
      reasonCategory: 'review_completed',
    }), { params: Promise.resolve({ id: WITHDRAWAL_ID }) });

    expect(res.status).toBe(409);
    expect(mocks.serviceRpc).not.toHaveBeenCalledWith('authorize_staff_withdrawal_action', expect.anything());
  });

  it.each([
    ['unlock', 'approved'],
    ['failed', 'processing'],
  ] as const)('blocks TNG %s when a payout claim exists but failure recording did not persist', async (outcome, status) => {
    mockWithdrawalTables({
      id: WITHDRAWAL_ID,
      amount: 100,
      status,
      payout_provider: 'tng_direct_credit',
      stripe_transfer_id: null,
      stripe_payout_id: null,
      payout_provider_event_id: null,
      payout_failure_code: null,
      payout_execution_claim_token: '99999999-9999-4999-8999-999999999999',
      destination_provider_reference: 'tng_dest_1',
    }, []);

    const res = await POST(req({
      proofId: PROOF_ID,
      outcome,
      note: 'TNG may have accepted this payout before local recording failed.',
      reasonCategory: 'review_completed',
    }), { params: Promise.resolve({ id: WITHDRAWAL_ID }) });

    expect(res.status).toBe(409);
    expect(mocks.serviceRpc).not.toHaveBeenCalledWith('authorize_staff_withdrawal_action', expect.anything());
  });

  it('rejects invalid or expired step-up proofs BEFORE reversing Stripe transfers or recording events', async () => {
    mocks.payoutsRetrieve.mockResolvedValue({ id: 'po_1', status: 'failed', failure_code: 'account_closed', amount: 10000, currency: 'myr' });
    mocks.serviceRpc.mockImplementation(async (name: string) => {
      if (name === 'verify_staff_withdrawal_proof') {
        return { data: null, error: { message: 'proof_required' } };
      }
      throw new Error(`Unexpected RPC after failed proof precheck: ${name}`);
    });

    const res = await POST(req({
      proofId: PROOF_ID,
      outcome: 'failed',
      note: 'Attempting reversal with expired step-up proof.',
      reasonCategory: 'review_completed',
    }), { params: Promise.resolve({ id: WITHDRAWAL_ID }) });

    expect(res.status).toBe(403);
    expect(mocks.transfersCreateReversal).not.toHaveBeenCalled();
    expect(mocks.serviceRpc).not.toHaveBeenCalledWith('record_stripe_connect_payout_event', expect.anything());
    expect(mocks.serviceRpc).not.toHaveBeenCalledWith('authorize_staff_withdrawal_action', expect.anything());
  });

  it('blocks unlocking when a Stripe transfer is only partially reversed', async () => {
    mockWithdrawalTables({
      id: WITHDRAWAL_ID,
      amount: 100,
      status: 'approved',
      payout_provider: 'stripe_connect',
      stripe_transfer_id: 'tr_1',
      stripe_payout_id: null,
      payout_provider_event_id: null,
      destination_provider_reference: 'acct_1',
    });
    mocks.transfersRetrieve.mockResolvedValueOnce({
      id: 'tr_1',
      amount: 10000,
      currency: 'myr',
      destination: 'acct_1',
      reversed: false,
      amount_reversed: 3000,
    });

    const res = await POST(req({
      proofId: PROOF_ID,
      outcome: 'unlock',
      note: 'Attempting unlock on a partially reversed transfer.',
      reasonCategory: 'review_completed',
    }), { params: Promise.resolve({ id: WITHDRAWAL_ID }) });

    expect(res.status).toBe(409);
    expect(mocks.serviceRpc).not.toHaveBeenCalledWith('authorize_staff_withdrawal_action', expect.anything());
  });

  it('blocks marking failed when stripe_payout_id is null but Stripe lists an active payout for the withdrawal', async () => {
    mockWithdrawalTables({
      id: WITHDRAWAL_ID,
      amount: 100,
      status: 'processing',
      payout_provider: 'stripe_connect',
      stripe_transfer_id: 'tr_1',
      stripe_payout_id: null,
      payout_provider_event_id: null,
      destination_provider_reference: 'acct_1',
    });
    mocks.transfersRetrieve.mockResolvedValueOnce({
      id: 'tr_1',
      amount: 10000,
      currency: 'myr',
      destination: 'acct_1',
      reversed: false,
      amount_reversed: 0,
    });
    mocks.payoutsList.mockResolvedValueOnce({
      data: [{ id: 'po_found_1', status: 'in_transit', metadata: { withdrawal_id: WITHDRAWAL_ID } }],
    });

    const res = await POST(req({
      proofId: PROOF_ID,
      outcome: 'failed',
      note: 'Checking missing payout before returning funds.',
      reasonCategory: 'review_completed',
    }), { params: Promise.resolve({ id: WITHDRAWAL_ID }) });

    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toMatchObject({ error: { code: 'PROVIDER_FINALITY_REQUIRED' } });
    expect(mocks.transfersCreateReversal).not.toHaveBeenCalled();
    expect(mocks.serviceRpc).not.toHaveBeenCalledWith('atomic_reconcile_withdrawal_payout', expect.anything());
  });

  it('blocks marking failed or unlocking when stripe_transfer_id is null but Stripe lists an unreversed transfer (H1)', async () => {
    mockWithdrawalTables({
      id: WITHDRAWAL_ID,
      amount: 100,
      status: 'approved',
      payout_provider: 'stripe_connect',
      stripe_transfer_id: null,
      stripe_payout_id: null,
      payout_provider_event_id: null,
      destination_provider_reference: 'acct_1',
    });
    mocks.transfersList.mockResolvedValue({
      data: [{
        id: 'tr_orphan_1',
        amount: 10000,
        currency: 'myr',
        destination: 'acct_1',
        reversed: false,
        amount_reversed: 0,
        metadata: { withdrawal_id: WITHDRAWAL_ID },
      }],
      has_more: false,
    });

    const failedRes = await POST(req({
      proofId: PROOF_ID,
      outcome: 'failed',
      note: 'Transfer timed out locally; checking Stripe before refund.',
      reasonCategory: 'review_completed',
    }), { params: Promise.resolve({ id: WITHDRAWAL_ID }) });
    expect(failedRes.status).toBe(409);
    await expect(failedRes.json()).resolves.toMatchObject({ error: { code: 'PROVIDER_FINALITY_REQUIRED' } });

    const unlockRes = await POST(req({
      proofId: PROOF_ID,
      outcome: 'unlock',
      note: 'Transfer timed out locally; checking Stripe before unlock.',
      reasonCategory: 'review_completed',
    }), { params: Promise.resolve({ id: WITHDRAWAL_ID }) });
    expect(unlockRes.status).toBe(409);
    await expect(unlockRes.json()).resolves.toMatchObject({ error: { code: 'PROVIDER_FINALITY_REQUIRED' } });
    expect(mocks.serviceRpc).not.toHaveBeenCalledWith('atomic_reconcile_withdrawal_payout', expect.anything());
  });

  it('blocks unlocking once a Stripe transfer exists even if reversed, directing to failed (H4)', async () => {
    mockWithdrawalTables({
      id: WITHDRAWAL_ID,
      amount: 100,
      status: 'approved',
      payout_provider: 'stripe_connect',
      stripe_transfer_id: 'tr_rev_1',
      stripe_payout_id: null,
      payout_provider_event_id: null,
      destination_provider_reference: 'acct_1',
    });
    mocks.transfersRetrieve.mockResolvedValueOnce({
      id: 'tr_rev_1',
      amount: 10000,
      currency: 'myr',
      destination: 'acct_1',
      reversed: true,
      amount_reversed: 10000,
    });

    const res = await POST(req({
      proofId: PROOF_ID,
      outcome: 'unlock',
      note: 'Attempting unlock after reversed transfer.',
      reasonCategory: 'review_completed',
    }), { params: Promise.resolve({ id: WITHDRAWAL_ID }) });

    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toMatchObject({ error: { code: 'INVALID_STATE' } });
    expect(mocks.serviceRpc).not.toHaveBeenCalledWith('record_stripe_connect_payout_event', expect.anything());
    expect(mocks.serviceRpc).not.toHaveBeenCalledWith('atomic_reconcile_withdrawal_payout', expect.anything());
  });

  it('consumes proof and verifies locked row BEFORE reversing a Stripe transfer on failed reconciliation (H2)', async () => {
    mocks.payoutsRetrieve.mockResolvedValueOnce({ id: 'po_1', status: 'failed', failure_code: 'account_closed', amount: 10000, currency: 'myr' });
    mocks.serviceRpc.mockImplementation(async (name: string) => {
      if (name === 'verify_staff_withdrawal_proof') return { data: true, error: null };
      if (name === 'consume_reconcile_reversal_authorization') return { data: null, error: { message: 'withdrawal_not_reconcilable' } };
      throw new Error(`Unexpected RPC after failed reversal authorization: ${name}`);
    });

    const res = await POST(req({
      proofId: PROOF_ID,
      outcome: 'failed',
      note: 'Concurrent webhook settled withdrawal before reversal.',
      reasonCategory: 'review_completed',
    }), { params: Promise.resolve({ id: WITHDRAWAL_ID }) });

    expect(res.status).toBe(409);
    expect(mocks.transfersCreateReversal).not.toHaveBeenCalled();
    expect(mocks.serviceRpc).not.toHaveBeenCalledWith('record_stripe_connect_payout_event', expect.anything());
  });

  it('blocks manual reconciliation on an approved withdrawal whose claim started less than 15 minutes ago', async () => {
    mockWithdrawalTables({
      id: WITHDRAWAL_ID,
      amount: 100,
      status: 'approved',
      payout_provider: 'stripe_connect',
      stripe_transfer_id: 'tr_inflight_1',
      stripe_payout_id: null,
      payout_provider_event_id: null,
      payout_execution_claim_token: '99999999-9999-4999-8999-999999999999',
      payout_execution_claimed_at: new Date(Date.now() - 3 * 60_000).toISOString(),
      destination_provider_reference: 'acct_1',
    });

    const res = await POST(req({
      proofId: PROOF_ID,
      outcome: 'failed',
      note: 'Attempting early manual reconciliation during active claim.',
      reasonCategory: 'review_completed',
    }), { params: Promise.resolve({ id: WITHDRAWAL_ID }) });

    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toMatchObject({ error: { code: 'INVALID_STATE' } });
    expect(mocks.transfersRetrieve).not.toHaveBeenCalled();
    expect(mocks.transfersCreateReversal).not.toHaveBeenCalled();
    expect(mocks.serviceRpc).not.toHaveBeenCalledWith('consume_reconcile_reversal_authorization', expect.anything());
    expect(mocks.serviceRpc).not.toHaveBeenCalledWith('atomic_reconcile_withdrawal_payout', expect.anything());
  });
});
