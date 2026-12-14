import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireStaffPermission: vi.fn(),
  notifyUserPayoutSetup: vi.fn(),
}));

vi.mock('@/lib/staff-permissions/server', () => ({
  requireStaffPermission: mocks.requireStaffPermission,
}));
vi.mock('@/lib/wallet/notify-payout-setup', () => ({
  notifyUserPayoutSetup: mocks.notifyUserPayoutSetup,
}));

import { POST } from '../route';

const WITHDRAWAL_ID = '11111111-1111-4111-8111-111111111111';

describe('POST /api/admin/withdrawals/:id/notify-payout-setup', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireStaffPermission.mockResolvedValue({
      user: { id: 'admin-1' },
      response: null,
    });
  });

  it('requires admin.withdrawal.approve permission', async () => {
    mocks.requireStaffPermission.mockResolvedValue({
      user: null,
      response: Response.json({ error: { code: 'FORBIDDEN' } }, { status: 403 }),
    });

    const response = await POST(
      new Request(`http://localhost/api/admin/withdrawals/${WITHDRAWAL_ID}/notify-payout-setup`, { method: 'POST' }),
      { params: Promise.resolve({ id: WITHDRAWAL_ID }) },
    );
    expect(response.status).toBe(403);
    expect(mocks.notifyUserPayoutSetup).not.toHaveBeenCalled();
  });

  it('rejects invalid withdrawal UUIDs cleanly', async () => {
    const response = await POST(
      new Request('http://localhost/api/admin/withdrawals/not-a-uuid/notify-payout-setup', { method: 'POST' }),
      { params: Promise.resolve({ id: 'not-a-uuid' }) },
    );
    expect(response.status).toBe(422);
    expect(mocks.notifyUserPayoutSetup).not.toHaveBeenCalled();
  });

  it('returns 200 on successful alert delivery', async () => {
    mocks.notifyUserPayoutSetup.mockResolvedValue({
      ok: true,
      data: {
        notified: true,
        channel: 'vendor_and_customer',
        targetUserId: 'user-1',
        sentAt: '2026-12-14T11:00:00.000Z',
      },
    });

    const response = await POST(
      new Request(`http://localhost/api/admin/withdrawals/${WITHDRAWAL_ID}/notify-payout-setup`, { method: 'POST' }),
      { params: Promise.resolve({ id: WITHDRAWAL_ID }) },
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data).toMatchObject({ notified: true, channel: 'vendor_and_customer', targetUserId: 'user-1' });
    expect(mocks.notifyUserPayoutSetup).toHaveBeenCalledWith({
      withdrawalId: WITHDRAWAL_ID,
      actorId: 'admin-1',
    });
  });

  it('maps cooldown 429 cleanly with retryAfterAt', async () => {
    mocks.notifyUserPayoutSetup.mockResolvedValue({
      ok: false,
      status: 429,
      code: 'NOTIFICATION_COOLDOWN',
      message: 'A payout setup reminder was recently sent',
      retryAfterAt: '2026-12-14T11:15:00.000Z',
    });

    const response = await POST(
      new Request(`http://localhost/api/admin/withdrawals/${WITHDRAWAL_ID}/notify-payout-setup`, { method: 'POST' }),
      { params: Promise.resolve({ id: WITHDRAWAL_ID }) },
    );
    expect(response.status).toBe(429);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: 'NOTIFICATION_COOLDOWN' },
    });
  });
});
