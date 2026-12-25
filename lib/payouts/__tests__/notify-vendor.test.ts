import { beforeEach, describe, expect, it, vi } from 'vitest';

const emit = vi.hoisted(() => vi.fn());
vi.mock('@/lib/vendor-notifications/emit', () => ({ emitVendorNotification: emit }));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: () => { throw new Error('no service key'); } }));

import { notifyApprovedVendorsForWithdrawal } from '../notify-vendor';
import { localizeNotification } from '@/lib/notifications/localize';

const db = { from: () => ({ select: () => ({ eq: () => ({ eq: async () => ({ data: [{ id: 'shop-1' }], error: null }) }) }) }) };
const input = {
  userId: 'owner-1', eventKeyPrefix: 'vendor_payout_submitted:w-1', type: 'vendor_payout_submitted' as const, status: 'submitted' as const,
  title: 'Withdrawal request submitted', body: 'Pending review', reference: 'w-1', amountRm: 12, logTag: 'test', email: false,
};

describe('shop bell notices for a withdrawal', () => {
  beforeEach(() => { emit.mockReset(); emit.mockResolvedValue({ notificationIds: ['n'], recipientIds: ['owner-1'] }); });

  it('writes an owner-only wallet notice without a second e-mail', async () => {
    await expect(notifyApprovedVendorsForWithdrawal({ ...input, db: db as never })).resolves.toBe(1);
    expect(emit).toHaveBeenCalledWith(expect.objectContaining({
      vendorId: 'shop-1', audience: 'owner', category: 'vendor_wallet', email: false, eventKey: 'vendor_payout_submitted:w-1:shop-1',
    }));
  });

  it('never fails the withdrawal when the notice cannot be written', async () => {
    await expect(notifyApprovedVendorsForWithdrawal(input)).resolves.toBe(0);
    expect(emit).not.toHaveBeenCalled();
  });

  it('is shown in the reader language', () => {
    for (const step of ['submitted', 'approved', 'rejected']) {
      const text = localizeNotification({ type: `vendor_payout_${step}`, title: 'stored', body: 'stored body', metadata: {} } as never, ((key: string) => key) as never);
      expect(text.title).toContain('notifications.events.withdrawal');
    }
  });
});
