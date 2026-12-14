import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  rpc: vi.fn(),
  enqueueUserTransactionEmail: vi.fn(),
  emitVendorNotification: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: () => ({ from: mocks.from, rpc: mocks.rpc }),
}));
vi.mock('@/lib/email/events', () => ({
  enqueueUserTransactionEmail: mocks.enqueueUserTransactionEmail,
}));
vi.mock('@/lib/vendor-notifications/emit', () => ({
  emitVendorNotification: mocks.emitVendorNotification,
}));

import { notifyUserPayoutSetup } from '../notify-payout-setup';

const WITHDRAWAL_ID = '11111111-1111-4111-8111-111111111111';

describe('notifyUserPayoutSetup', () => {
  let claimResult: { claimed: boolean; reason?: string; retryAfterSeconds?: number };
  let vendorRow: { id: string } | null;
  let notificationUpsert: ReturnType<typeof vi.fn>;
  let withdrawalRow: Record<string, unknown> | null;

  beforeEach(() => {
    vi.clearAllMocks();
    claimResult = { claimed: true };
    vendorRow = { id: 'vendor-1' };
    withdrawalRow = {
      id: WITHDRAWAL_ID,
      user_id: 'user-1',
      amount: 280,
      status: 'approved',
      payout_provider: 'stripe_connect',
      payout_failure_code: 'PAYOUTS_DISABLED',
      payout_failure_category: 'account_disabled',
      payout_failure_message: 'Stripe payouts are disabled for this customer.',
    };
    notificationUpsert = vi.fn().mockResolvedValue({ error: null });
    mocks.enqueueUserTransactionEmail.mockResolvedValue(undefined);
    mocks.emitVendorNotification.mockResolvedValue({ notificationIds: ['n-v1'], recipientIds: ['user-1'] });
    mocks.rpc.mockImplementation(async (name: string) => {
      if (name === 'claim_payout_setup_nudge_slot') {
        return { data: claimResult, error: null };
      }
      if (name === 'complete_payout_setup_nudge_slot') {
        return { data: null, error: null };
      }
      throw new Error(`Unexpected RPC ${name}`);
    });

    mocks.from.mockImplementation((table: string) => {
      if (table === 'withdrawal_requests') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: withdrawalRow, error: null }),
        };
      }
      if (table === 'vendors') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          limit: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: vendorRow, error: null }),
        };
      }
      if (table === 'notifications') {
        return { upsert: notificationUpsert };
      }
      throw new Error(`Unexpected table ${table}`);
    });
  });

  it('claims slot atomically, sends notifications and email, and records delivered audit entry', async () => {
    const result = await notifyUserPayoutSetup({
      withdrawalId: WITHDRAWAL_ID,
      actorId: 'admin-1',
      now: new Date('2026-12-14T11:00:00.000Z'),
    });

    expect(result).toEqual({
      ok: true,
      data: {
        notified: true,
        channel: 'vendor_and_customer',
        targetUserId: 'user-1',
        sentAt: '2026-12-14T11:00:00.000Z',
      },
    });
    expect(mocks.rpc).toHaveBeenCalledWith('claim_payout_setup_nudge_slot', {
      p_withdrawal_id: WITHDRAWAL_ID,
      p_cooldown_seconds: 900,
    });
    expect(notificationUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        user_id: 'user-1',
        type: 'payout_account_action_required',
        link: '/vendor/wallet',
      }),
      { onConflict: 'event_key' },
    );
    expect(mocks.emitVendorNotification).toHaveBeenCalledWith(expect.objectContaining({
      vendorId: 'vendor-1',
      category: 'vendor_wallet',
      type: 'payout_account_action_required',
      link: '/vendor/wallet',
      email: false,
    }));
    expect(mocks.enqueueUserTransactionEmail).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'user-1',
      eventType: 'payout_account_action_required',
      actionPath: '/vendor/wallet',
      amountRm: 280,
    }));
    expect(mocks.rpc).toHaveBeenCalledWith('complete_payout_setup_nudge_slot', expect.objectContaining({
      p_withdrawal_id: WITHDRAWAL_ID,
      p_actor_id: 'admin-1',
      p_delivered: true,
    }));
  });

  it('targets /customer/wallet without vendor notification when user is not an approved vendor owner', async () => {
    vendorRow = null;
    const result = await notifyUserPayoutSetup({
      withdrawalId: WITHDRAWAL_ID,
      actorId: 'admin-1',
      now: new Date('2026-12-14T11:00:00.000Z'),
    });

    expect(result).toMatchObject({ ok: true, data: { channel: 'customer' } });
    expect(mocks.emitVendorNotification).not.toHaveBeenCalled();
    expect(notificationUpsert).toHaveBeenCalledWith(
      expect.objectContaining({ link: '/customer/wallet' }),
      expect.anything(),
    );
    expect(mocks.enqueueUserTransactionEmail).toHaveBeenCalledWith(
      expect.objectContaining({ actionPath: '/customer/wallet' }),
    );
  });

  it('enforces 15-minute cooldown from atomic slot RPC without sending duplicate notifications', async () => {
    claimResult = { claimed: false, reason: 'rate_limited', retryAfterSeconds: 600 };
    const result = await notifyUserPayoutSetup({
      withdrawalId: WITHDRAWAL_ID,
      actorId: 'admin-1',
      now: new Date('2026-12-14T11:00:00.000Z'),
    });

    expect(result).toMatchObject({ ok: false, status: 429, code: 'NOTIFICATION_COOLDOWN' });
    expect(notificationUpsert).not.toHaveBeenCalled();
    expect(mocks.enqueueUserTransactionEmail).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalledWith('complete_payout_setup_nudge_slot', expect.anything());
  });

  it('releases slot without locking 15-minute cooldown when all delivery channels fail', async () => {
    notificationUpsert.mockResolvedValueOnce({ error: { message: 'notifications unavailable' } });

    const result = await notifyUserPayoutSetup({
      withdrawalId: WITHDRAWAL_ID,
      actorId: 'admin-1',
      now: new Date('2026-12-14T11:00:00.000Z'),
    });

    expect(result).toMatchObject({ ok: false, status: 500, code: 'NOTIFICATION_FAILED' });
    expect(mocks.enqueueUserTransactionEmail).not.toHaveBeenCalled();
    expect(mocks.rpc).toHaveBeenCalledWith('complete_payout_setup_nudge_slot', expect.objectContaining({
      p_withdrawal_id: WITHDRAWAL_ID,
      p_actor_id: 'admin-1',
      p_delivered: false,
    }));
  });

  it('rejects non-account failures with 409', async () => {
    withdrawalRow = {
      ...withdrawalRow,
      payout_failure_code: 'STRIPE_UNAVAILABLE',
      payout_failure_category: 'timeout',
    };
    const result = await notifyUserPayoutSetup({ withdrawalId: WITHDRAWAL_ID, actorId: 'admin-1' });
    expect(result).toMatchObject({ ok: false, status: 409, code: 'INVALID_STATE' });
  });
});
