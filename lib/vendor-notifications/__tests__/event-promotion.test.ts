import { beforeEach, describe, expect, it, vi } from 'vitest';

const { emit } = vi.hoisted(() => ({ emit: vi.fn() }));
vi.mock('../emit', () => ({ emitVendorNotification: emit }));

import { emailReason, vendorStatusLines } from '@/lib/email/copy';
import { extractAllowedVendorEmailActionPath } from '@/lib/email/vendor-action-paths';
import { notifyEventPromotionReview, notifyEventPromotionVisibility } from '../event-promotion';

function dbWith(row: Record<string, unknown> | null) {
  const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: row, error: null }) };
  return { from: () => query } as never;
}
const row = { id: 'p1', vendor_id: 'v1', title: 'Book Fair', status: 'approved', reviewed_at: '2027-01-02', rejection_reason: null, changes_requested_reason: null, vendors: { name: 'Shop' } };

describe('notifyEventPromotionReview', () => {
  beforeEach(() => { emit.mockReset(); });

  it.each(['approved', 'rejected', 'changes_requested'])('tells the owner by bell and mail: %s', async (status) => {
    const note = status === 'approved' ? null : 'The poster is too small.';
    await notifyEventPromotionReview(dbWith({ ...row, status, rejection_reason: note }), 'p1');
    const input = emit.mock.calls[0][0];
    expect(input).toMatchObject({ vendorId: 'v1', audience: 'owner', type: `vendor_promotion_${status}`, email: true, reference: 'Book Fair', metadata: { promotionTitle: 'Book Fair', note } });
    expect(input.body).toBe(note ?? 'Pay the fee on the Promote Event page to make it go live.');
    expect(Object.keys(vendorStatusLines)).toContain(input.metadata.status);
    expect(extractAllowedVendorEmailActionPath(input.link)).toBe('/vendor/event-promotions');
  });

  it('has the payment sentence in every mail language', () => {
    const text = 'Pay the fee on the Promote Event page to make it go live.';
    expect(emailReason(text, 'zh-CN')).not.toBe(text);
    expect(emailReason(text, 'ms')).not.toBe(text);
  });

  it('stays quiet for other states and never throws', async () => {
    await notifyEventPromotionReview(dbWith({ ...row, status: 'paid' }), 'p1');
    expect(emit).not.toHaveBeenCalled();
    emit.mockRejectedValue(new Error('down'));
    vi.spyOn(console, 'error').mockImplementationOnce(() => undefined);
    await expect(notifyEventPromotionReview(dbWith(row), 'p1')).resolves.toBeUndefined();
  });
});

describe('notifyEventPromotionVisibility', () => {
  beforeEach(() => { emit.mockReset(); });

  it.each([['pause', 'vendor_promotion_paused'], ['resume', 'vendor_promotion_resumed']] as const)('tells the owner about %s in every language', async (action, type) => {
    await notifyEventPromotionVisibility(dbWith({ ...row, updated_at: '2027-01-03' }), 'p1', action);
    const input = emit.mock.calls[0][0];
    expect(input).toMatchObject({ vendorId: 'v1', audience: 'owner', type, email: true, reference: 'Book Fair', eventKey: `event:promotion:${action}:p1:2027-01-03` });
    expect(Object.keys(vendorStatusLines)).toContain(input.metadata.status);
    for (const locale of ['zh-CN', 'ms']) expect(emailReason(input.body, locale)).not.toBe(input.body);
  });
});
