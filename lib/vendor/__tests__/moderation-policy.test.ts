import { describe, expect, it } from 'vitest';
import { resolveProductModerationState, resolveVoucherModerationState } from '../moderation-policy';

describe('vendor catalogue moderation', () => {
  const food = { vendorApproved: true, categorySlug: 'food', productType: 'food', requiresBooking: false, needsReview: true };

  it('publishes routine food and retail listings for approved vendors', () => {
    expect(resolveProductModerationState(food)).toEqual({ review_status: 'approved', status: 'active' });
    expect(resolveProductModerationState({ ...food, categorySlug: 'retail', productType: 'product' })).toEqual({ review_status: 'approved', status: 'active' });
    expect(resolveProductModerationState({ ...food, currentReviewStatus: 'approved', currentStatus: 'inactive' })).toEqual({ review_status: 'approved', status: 'inactive' });
  });

  it('keeps drafts, restricted vendors, and high-risk or unclassified listings off the fast track', () => {
    expect(resolveProductModerationState({ ...food, submissionMode: 'draft' })).toEqual({ review_status: 'draft', status: 'inactive' });
    for (const restriction of [
      { vendorApproved: false }, { categorySlug: 'accommodation' }, { categorySlug: null },
      { requiresBooking: true }, { productType: 'activity' }, { currentReviewStatus: 'rejected' },
    ]) {
      expect(resolveProductModerationState({ ...food, ...restriction })).toEqual({ review_status: 'pending_review', status: 'inactive' });
    }
  });

  it('preserves approved high-risk listings for price and stock changes', () => {
    expect(resolveProductModerationState({ ...food, categorySlug: 'tours', currentReviewStatus: 'approved', currentStatus: 'active', needsReview: false }))
      .toEqual({ review_status: 'approved', status: 'active' });
  });

  it('keeps manager vouchers inactive until owner approval and respects Admin decisions', () => {
    expect(resolveVoucherModerationState({ isOutletManager: false })).toEqual({ review_status: 'approved', vendor_review_status: 'approved', is_active: true });
    expect(resolveVoucherModerationState({ isOutletManager: false, requestedIsActive: false })).toMatchObject({ is_active: false });
    expect(resolveVoucherModerationState({ isOutletManager: true })).toEqual({ review_status: 'approved', vendor_review_status: 'pending', is_active: false });
    expect(resolveVoucherModerationState({ isOutletManager: false, currentReviewStatus: 'change_requested' })).toMatchObject({ review_status: 'pending_review', is_active: false });
  });
});
