function requiresAdminResubmission(reviewStatus?: string | null) {
  return reviewStatus === 'rejected' || reviewStatus === 'change_requested';
}

export function resolveVoucherModerationState(input: {
  isOutletManager: boolean;
  requestedIsActive?: boolean;
  currentReviewStatus?: string | null;
  hasPriorAdminDecision?: boolean;
}) {
  const requiresAdmin = requiresAdminResubmission(input.currentReviewStatus)
    || (input.currentReviewStatus !== 'approved' && input.hasPriorAdminDecision);
  return {
    review_status: requiresAdmin ? 'pending_review' : 'approved',
    vendor_review_status: input.isOutletManager ? 'pending' : 'approved',
    is_active: !requiresAdmin && !input.isOutletManager && (input.requestedIsActive ?? true),
  } as const;
}

export function resolveProductModerationState(input: {
  vendorApproved: boolean;
  categorySlug?: string | null;
  productType: string;
  requiresBooking: boolean;
  submissionMode?: 'draft' | 'review';
  currentReviewStatus?: string | null;
  hasPriorAdminDecision?: boolean;
  currentStatus?: string;
  requestedStatus?: string;
  needsReview: boolean;
}) {
  if (input.submissionMode === 'draft') {
    return { review_status: 'draft', status: 'inactive' };
  }

  // A routine category alone cannot fast-track a bookable listing or a ticket.
  const isRoutine = !input.requiresBooking && (
    (input.categorySlug === 'food' && ['food', 'product'].includes(input.productType))
    || (input.categorySlug === 'retail' && input.productType === 'product')
  );
  if (input.needsReview && (!input.vendorApproved || !isRoutine || requiresAdminResubmission(input.currentReviewStatus)
    || (input.currentReviewStatus !== 'approved' && input.hasPriorAdminDecision))) {
    return { review_status: 'pending_review', status: 'inactive' };
  }
  const reviewStatus = input.needsReview ? 'approved' : input.currentReviewStatus;
  const status = input.requestedStatus ?? (input.needsReview && input.currentReviewStatus !== 'approved' ? 'active' : input.currentStatus);
  return {
    review_status: reviewStatus,
    status: status === 'active' && reviewStatus !== 'approved' ? 'inactive' : status,
  };
}
