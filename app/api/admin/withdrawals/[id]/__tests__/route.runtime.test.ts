vi.mock("@/lib/auth/staff-assurance", () => ({ requireStaffAssurance: vi.fn(async () => null) }));
import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('@/lib/auth/staff-assurance', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/auth/staff-assurance')>()), requireStaffAssurance: vi.fn(async () => null) }));

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  createServiceClient: vi.fn(),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: mocks.createClient,
}));
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: mocks.createServiceClient,
}));

import { GET } from '../route';

const WITHDRAWAL_ID = '7256ca68-4e80-4ef4-91f3-7ccbad0e3934';
const USER_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const APPROVER_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

function request() {
  return new Request(`http://localhost/api/admin/withdrawals/${WITHDRAWAL_ID}`);
}

function params() {
  return { params: Promise.resolve({ id: WITHDRAWAL_ID }) };
}

function withdrawalQuery() {
  const query = {
    select: vi.fn(),
    eq: vi.fn(),
    order: vi.fn(),
    limit: vi.fn(),
    single: vi.fn(),
  };
  query.select.mockReturnValue(query);
  query.eq.mockReturnValue(query);
  query.order.mockReturnValue(query);
  query.limit.mockReturnValue(query);
  query.single.mockResolvedValue({
    data: {
      id: WITHDRAWAL_ID,
      user_id: USER_ID,
      amount: 100,
      status: 'pending',
      requires_dual_approval: false,
      approval_cycle: 2,
      destination_label: 'Stripe Connect',
      destination_provider: 'stripe_connect',
      destination_masked_ref: '···1234',
      payout_provider: null,
      payout_provider_event_id: null,
      payout_failure_code: null,
      payout_failure_message: null,
      payout_failure_category: null,
      payout_failure_at: null,
      payout_failure_retryable: null,
      payout_execution_claim_token: '11111111-1111-4111-8111-111111111111',
      payout_execution_claimed_at: '2026-07-22T00:01:00.000Z',
      customer_reason: null,
      created_at: '2026-07-22T00:00:00.000Z',
      updated_at: '2026-07-22T00:00:00.000Z',
      users: {
        full_name: 'Customer',
        email: 'customer@example.com',
        kyc_status: 'approved',
        tier: 'kyc_verified',
        stripe_connect_account_id: 'acct_test123',
        kyc_submissions: [],
      },
      wallets: {
        topup_sen: 0,
        earnings_sen: 10000,
        pending_earnings_sen: 0,
        reserved_earnings_sen: 0,
        withdrawn_earnings_sen: 0,
      },
      withdrawal_approvals: [
        { approver_id: APPROVER_ID, action: 'approve', note: 'Earlier round', actioned_at: '2026-07-22T01:00:00.000Z', approval_cycle: 1, users: { full_name: 'Approver' } },
        { approver_id: APPROVER_ID, action: 'approve', note: 'Current round', actioned_at: '2026-07-22T02:00:00.000Z', approval_cycle: 2, users: { full_name: 'Approver' } },
      ],
      withdrawal_risk_assessments: [],
    },
    error: null,
  });
  return query;
}

describe('GET /api/admin/withdrawals/:id runtime behavior', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const rpc = vi.fn((name: string) => {
      if (name === 'staff_withdrawal_authorization_version') return Promise.resolve({ data: 'a'.repeat(32), error: null });
      if (name === 'has_staff_permission') return Promise.resolve({ data: true, error: null });
      if (name === 'is_super_admin') return Promise.resolve({ data: false, error: null });
      if (name === 'is_approver') return Promise.resolve({ data: true, error: null });
      if (name === 'get_withdrawal_settlement_proof') return Promise.resolve({
        data: {
          state: 'processing', provider: 'tng_direct_credit', providerPayoutReference: '••••••••cdef',
          event: null,
          moneyMovement: { amountSen: 10000, from: 'reserved_earnings', to: null },
          ledger: [],
          delivery: { status: 'pending', attempts: 0, deliveredAt: null, lastErrorCode: null, needsReconciliation: false },
          notification: null,
        },
        error: null,
      });
      return Promise.resolve({ data: null, error: { message: 'function get_withdrawal_review_sources does not exist' } });
    });
    mocks.createClient.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: APPROVER_ID } }, error: null }) },
      rpc,
    });
    mocks.createServiceClient.mockReturnValue({ from: vi.fn(() => withdrawalQuery()) });
  });

  it('does not use service-role reads when the caller lacks withdrawal permission', async () => {
    mocks.createClient.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: APPROVER_ID } }, error: null }) },
      rpc: vi.fn().mockResolvedValue({ data: false, error: null }),
    });

    const response = await GET(request(), params());

    expect(response.status).toBe(403);
    expect(mocks.createServiceClient).not.toHaveBeenCalled();
  });

  it('still opens the withdrawal detail when the optional review-source RPC is unavailable', async () => {
    const response = await GET(request(), params());
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data.reviewSources).toEqual({
      rewardSources: [],
      affiliateSources: [],
      walletTransactions: [],
      fraudFlags: [],
    });
    expect(body.data.reviewSourcesStatus).toBe('unavailable');
    expect(body.data.payoutExecution).toEqual({ locked: true, claimedAt: '2026-07-22T00:01:00.000Z' });
    expect(body.data.approvalCycle).toBe(2);
    expect(body.data.approvalCount).toBe(1);
    expect(body.data.approvals.map((approval: { approvalCycle: number | null }) => approval.approvalCycle)).toEqual([1, 2]);
    expect(body.data.settlementProof).toMatchObject({
      provider: 'tng_direct_credit',
      delivery: { status: 'pending', attempts: 0 },
    });
  });

  it('marks a successful empty source projection as ready rather than unavailable', async () => {
    const rpc = vi.fn((name: string) => {
      if (name === 'staff_withdrawal_authorization_version') return Promise.resolve({ data: 'a'.repeat(32), error: null });
      if (name === 'has_staff_permission' || name === 'is_approver') return Promise.resolve({ data: true, error: null });
      if (name === 'get_withdrawal_settlement_proof') return Promise.resolve({ data: null, error: null });
      return Promise.resolve({ data: { rewardSources: [], affiliateSources: [], walletTransactions: [], fraudFlags: [] }, error: null });
    });
    mocks.createClient.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: APPROVER_ID } }, error: null }) },
      rpc,
    });

    const response = await GET(request(), params());
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data.reviewSourcesStatus).toBe('ready');
    expect(body.data.reviewSources.rewardSources).toEqual([]);
  });

  it('exposes retry-payout on approved withdrawal with retryable failure and unlocked execution', async () => {
    const query = withdrawalQuery();
    query.single.mockResolvedValueOnce({
      data: {
        id: WITHDRAWAL_ID,
        user_id: USER_ID,
        amount: 100,
        status: 'approved',
        requires_dual_approval: false,
        approval_cycle: 1,
        destination_label: 'Stripe Connect',
        destination_provider: 'stripe_connect',
        destination_masked_ref: '···1234',
        payout_provider: 'stripe_connect',
        payout_provider_event_id: null,
        payout_failure_code: 'PAYOUTS_DISABLED',
        payout_failure_message: 'Stripe payouts are disabled for this customer.',
        payout_failure_category: 'account_disabled',
        payout_failure_at: '2026-07-22T02:05:00.000Z',
        payout_failure_retryable: true,
        payout_execution_claim_token: null,
        payout_execution_claimed_at: null,
        customer_reason: null,
        created_at: '2026-07-22T00:00:00.000Z',
        updated_at: '2026-07-22T02:05:00.000Z',
        users: { full_name: 'Customer', email: 'customer@example.com', kyc_status: 'approved', tier: 'kyc_verified', stripe_connect_account_id: 'acct_test123', kyc_submissions: [] },
        wallets: { topup_sen: 0, earnings_sen: 10000, pending_earnings_sen: 0, reserved_earnings_sen: 10000, withdrawn_earnings_sen: 0 },
        withdrawal_approvals: [{ approver_id: APPROVER_ID, action: 'approve', note: 'Approved', actioned_at: '2026-07-22T02:00:00.000Z', approval_cycle: 1, users: { full_name: 'Approver' } }],
        withdrawal_risk_assessments: [],
      },
      error: null,
    });
    const rpc = vi.fn((name: string) => {
      if (name === 'staff_withdrawal_authorization_version') return Promise.resolve({ data: 'a'.repeat(32), error: null });
      if (name === 'has_staff_permission' || name === 'is_approver') return Promise.resolve({ data: true, error: null });
      if (name === 'get_withdrawal_settlement_proof') return Promise.resolve({ data: null, error: null });
      return Promise.resolve({ data: { rewardSources: [], affiliateSources: [], walletTransactions: [], fraudFlags: [] }, error: null });
    });
    mocks.createServiceClient.mockReturnValue({ from: vi.fn(() => query), rpc });
    mocks.createClient.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: APPROVER_ID } }, error: null }) }, rpc });

    const response = await GET(request(), params());
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data.availableActions).toEqual(['retry-payout', 'hold', 'reject']);
  });

  it('exposes reconcile-payout instead of hold/reject on locked approved withdrawals for Super Admin', async () => {
    const query = withdrawalQuery();
    query.single.mockResolvedValueOnce({
      data: {
        id: WITHDRAWAL_ID,
        user_id: USER_ID,
        amount: 100,
        status: 'approved',
        requires_dual_approval: false,
        approval_cycle: 1,
        destination_label: 'Stripe Connect',
        destination_provider: 'stripe_connect',
        destination_masked_ref: '···1234',
        payout_provider: 'stripe_connect',
        payout_provider_event_id: null,
        payout_failure_code: null,
        payout_failure_message: null,
        payout_failure_category: null,
        payout_failure_at: null,
        payout_failure_retryable: null,
        payout_execution_claim_token: 'claim-1',
        payout_execution_claimed_at: '2026-07-22T02:05:00.000Z',
        customer_reason: null,
        created_at: '2026-07-22T00:00:00.000Z',
        updated_at: '2026-07-22T02:05:00.000Z',
        users: { full_name: 'Customer', email: 'customer@example.com', kyc_status: 'approved', tier: 'kyc_verified', stripe_connect_account_id: 'acct_test123', kyc_submissions: [] },
        wallets: { topup_sen: 0, earnings_sen: 10000, pending_earnings_sen: 0, reserved_earnings_sen: 10000, withdrawn_earnings_sen: 0 },
        withdrawal_approvals: [{ approver_id: APPROVER_ID, action: 'approve', note: 'Approved', actioned_at: '2026-07-22T02:00:00.000Z', approval_cycle: 1, users: { full_name: 'Approver' } }],
        withdrawal_risk_assessments: [],
      },
      error: null,
    });
    const rpc = vi.fn((name: string) => {
      if (name === 'is_super_admin' || name === 'has_staff_permission' || name === 'is_approver') return Promise.resolve({ data: true, error: null });
      if (name === 'staff_withdrawal_authorization_version') return Promise.resolve({ data: 'a'.repeat(32), error: null });
      if (name === 'get_withdrawal_settlement_proof') return Promise.resolve({ data: null, error: null });
      return Promise.resolve({ data: { rewardSources: [], affiliateSources: [], walletTransactions: [], fraudFlags: [] }, error: null });
    });
    mocks.createServiceClient.mockReturnValue({ from: vi.fn(() => query), rpc });
    mocks.createClient.mockResolvedValue({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: APPROVER_ID } }, error: null }) }, rpc });

    const response = await GET(request(), params());
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data.availableActions).toEqual(['reconcile-payout']);
  });
});
