import { KYC_SECURITY_KINDS, type KycSecurityKind } from '@/lib/kyc/types';
import { REVIEW_REASON_CATEGORIES } from '@/lib/validation/review-reasons';
import { localizeStoredText } from '@/lib/notifications/stored-text';

export type NotificationMetadata = Record<string, unknown>;

export type NotificationForLocalization = {
  type?: string;
  title: string;
  body: string;
  metadata?: NotificationMetadata;
};

export type NotificationTranslator = (key: string, options?: Record<string, unknown>) => string;

type NotificationTemplate = {
  title: string;
  body?: string;
};

const TEMPLATES: Record<string, NotificationTemplate> = {
  vendor_approved: { title: 'notifications.events.vendorLifecycle.approved.title', body: 'notifications.events.vendorLifecycle.approved.body' },
  vendor_information_requested: { title: 'notifications.events.vendorLifecycle.informationRequested.title' },
  vendor_information_reminder: { title: 'notifications.events.vendorLifecycle.informationReminder.title', body: 'notifications.events.vendorLifecycle.informationReminder.body' },
  vendor_suspension_deadline: { title: 'notifications.events.staffVendor.deadline.title', body: 'notifications.events.staffVendor.deadline.body' },
  vendor_suspension_appeal: { title: 'notifications.events.staffVendor.appeal.title', body: 'notifications.events.staffVendor.appeal.body' },
  vendor_documents_received: { title: 'notifications.events.staffVendor.documents.title', body: 'notifications.events.staffVendor.documents.body' },
  vendor_withdrawal_on_hold: { title: 'notifications.events.staffVendor.withdrawal.title', body: 'notifications.events.staffVendor.withdrawal.body' },
  vendor_rejected: { title: 'notifications.events.vendorLifecycle.rejected.title' },
  vendor_suspended: { title: 'notifications.events.vendorLifecycle.suspended.title' },
  vendor_unsuspended: { title: 'notifications.events.vendorLifecycle.reactivated.title', body: 'notifications.events.vendorLifecycle.reactivated.body' },
  vendor_event_exception_payment_blocked: { title: 'notifications.events.eventException.payment_blocked.title', body: 'notifications.events.eventException.payment_blocked.body' },
  vendor_event_exception_pickup_review: { title: 'notifications.events.eventException.pickup_review.title', body: 'notifications.events.eventException.pickup_review.body' },
  vendor_event_exception_refund_pending: { title: 'notifications.events.eventException.refund_pending.title', body: 'notifications.events.eventException.refund_pending.body' },
  vendor_event_exception_refund_attention: { title: 'notifications.events.eventException.refund_attention.title', body: 'notifications.events.eventException.refund_attention.body' },
  vendor_event_exception_refunded: { title: 'notifications.events.eventException.refunded.title', body: 'notifications.events.eventException.refunded.body' },
  vendor_event_exception_collected: { title: 'notifications.events.eventException.collected.title', body: 'notifications.events.eventException.collected.body' },
  vendor_event_exception_no_show: { title: 'notifications.events.eventException.no_show.title', body: 'notifications.events.eventException.no_show.body' },
  withdrawal_approved: { title: 'notifications.events.withdrawalApproved.title', body: 'notifications.events.withdrawalApproved.body' },
  withdrawal_second_approval_pending: { title: 'notifications.events.withdrawalSecondApprovalPending.title', body: 'notifications.events.withdrawalSecondApprovalPending.body' },
  withdrawal_submitted: { title: 'notifications.events.withdrawalSubmitted.title', body: 'notifications.events.withdrawalSubmitted.body' },
  withdrawal_approval_task: { title: 'notifications.events.withdrawalApprovalTask.title', body: 'notifications.events.withdrawalApprovalTask.body' },
  withdrawal_approval_step_completed: { title: 'notifications.events.withdrawalApprovalStepCompleted.title', body: 'notifications.events.withdrawalApprovalStepCompleted.body' },
  withdrawal_approval_resolved: { title: 'notifications.events.withdrawalApprovalResolved.title', body: 'notifications.events.withdrawalApprovalResolved.body' },
  withdrawal_approval_cycle_restarted: { title: 'notifications.events.withdrawalApprovalCycleRestarted.title', body: 'notifications.events.withdrawalApprovalCycleRestarted.body' },
  withdrawal_approval_unavailable: { title: 'notifications.events.withdrawalApprovalUnavailable.title', body: 'notifications.events.withdrawalApprovalUnavailable.body' },
  withdrawal_paid: { title: 'notifications.events.withdrawalPaid.title', body: 'notifications.events.withdrawalPaid.body' },
  withdrawal_failed: { title: 'notifications.events.withdrawalFailed.title', body: 'notifications.events.withdrawalFailed.body' },
  vendor_payout_submitted: { title: 'notifications.events.withdrawalSubmitted.title', body: 'notifications.events.withdrawalSubmitted.body' },
  vendor_payout_approved: { title: 'notifications.events.withdrawalApproved.title', body: 'notifications.events.withdrawalApproved.body' },
  vendor_payout_rejected: { title: 'notifications.events.withdrawalRejected.title' },
  vendor_payout_paid: { title: 'notifications.events.withdrawalPaid.title', body: 'notifications.events.withdrawalPaid.body' },
  vendor_payout_failed: { title: 'notifications.events.withdrawalFailed.title', body: 'notifications.events.withdrawalFailed.body' },
  payout_account_connected: { title: 'notifications.events.payoutAccountConnected.title', body: 'notifications.events.payoutAccountConnected.body' },
  payout_account_disconnected: { title: 'notifications.events.payoutAccountDisconnected.title', body: 'notifications.events.payoutAccountDisconnected.body' },
  payout_account_action_required: { title: 'notifications.events.payoutAccountActionRequired.title', body: 'notifications.events.payoutAccountActionRequired.body' },
  withdrawal_risk_reviewed: { title: 'notifications.events.withdrawalRiskReviewed.title', body: 'notifications.events.withdrawalRiskReviewed.body' },
  withdrawal_overdue: { title: 'notifications.events.withdrawalOverdue.title', body: 'notifications.events.withdrawalOverdue.body' },
  withdrawal_resumed: { title: 'notifications.events.withdrawalResumed.title', body: 'notifications.events.withdrawalResumed.body' },
  withdrawal_rejected: { title: 'notifications.events.withdrawalRejected.title' },
  withdrawal_hold: { title: 'notifications.events.withdrawalHold.title', body: 'notifications.events.withdrawalHold.body' },
  wallet_adjustment: { title: 'notifications.events.walletAdjustment.title', body: 'notifications.events.walletAdjustment.body' },
  wallet_refund: { title: 'notifications.events.walletRefund.title', body: 'notifications.events.walletRefund.body' },
  recommendation_approved: { title: 'notifications.events.recommendationApprovedWithName.title', body: 'notifications.events.recommendationApprovedWithName.body' },
  recommendation_reward_pending: { title: 'notifications.events.recommendationRewardPending.title', body: 'notifications.events.recommendationRewardPending.body' },
  recommendation_reward_available: { title: 'notifications.events.recommendationRewardAvailable.title', body: 'notifications.events.recommendationRewardAvailable.body' },
  recommendation_reward_reversed: { title: 'notifications.events.recommendationRewardReversed.title', body: 'notifications.events.recommendationRewardReversed.body' },
  order_refund: { title: 'notifications.events.orderRefund.title', body: 'notifications.events.orderRefund.body' },
  order_refund_rejected: { title: 'notifications.events.orderRefundRejected.title', body: 'notifications.events.orderRefundRejected.body' },
  chat_message: { title: 'notifications.events.chatMessage.title', body: 'notifications.events.chatMessage.body' },
};

const REVIEWED_ITEM_KEYS: Partial<Record<string, string>> = { voucher: 'voucher', outlet_badges: 'badges', product_version: 'listingUpdate' };

/** Vendor feed messages and the value each one names. Rows stored before that value existed keep their own text. */
function vendorFeedTemplate(type: string | undefined, metadata: NotificationMetadata): { key: string; needs?: string } | null {
  switch (type) {
    case 'vendor_order_created': return { key: 'orderCreated', needs: 'orderReference' };
    case 'vendor_order_updated': {
      const key = { ready: 'orderReady', fulfilled: 'orderFulfilled', cancelled: 'orderCancelled' }[String(metadata.status)];
      return key ? { key, needs: 'orderReference' } : null;
    }
    case 'vendor_order_refund_requested': return { key: 'refundRequested', needs: 'orderReference' };
    case 'vendor_order_refund_approved': return { key: 'refundApproved', needs: 'orderReference' };
    case 'vendor_order_refund_rejected': return { key: 'refundRejected', needs: 'orderReference' };
    case 'vendor_booking_created': return { key: 'bookingCreated', needs: 'bookingReference' };
    case 'vendor_booking_checkin': return { key: 'bookingCheckedIn', needs: 'bookingReference' };
    case 'vendor_booking_rescheduled': return { key: 'bookingRescheduled', needs: 'bookingReference' };
    case 'vendor_listing_approve': return { key: `${REVIEWED_ITEM_KEYS[String(metadata.entityType)] ?? 'listing'}Approved`, needs: 'entityName' };
    case 'vendor_listing_reject': return { key: `${REVIEWED_ITEM_KEYS[String(metadata.entityType)] ?? 'listing'}Rejected`, needs: 'entityName' };
    case 'vendor_listing_change_requested': return { key: `${REVIEWED_ITEM_KEYS[String(metadata.entityType)] ?? 'listing'}ChangeRequested`, needs: 'entityName' };
    case 'vendor_voucher_submitted': return Number(metadata.count) > 1 ? { key: 'vouchersSubmitted' } : { key: 'voucherSubmitted', needs: 'entityName' };
    case 'vendor_voucher_returned': return { key: 'voucherReturned', needs: 'entityName' };
    case 'vendor_manager_permission_granted': return metadata.managerName ? { key: 'managerAssignedTo', needs: 'outletName' } : { key: 'managerAssigned' };
    case 'vendor_manager_permission_revoked': return metadata.managerName ? { key: 'managerRemovedFrom', needs: 'outletName' } : { key: 'managerRemoved' };
    case 'vendor_outlet_closed': return { key: 'outletClosed', needs: 'outletName' };
    case 'vendor_outlet_reopened': return { key: 'outletReopened', needs: 'outletName' };
    case 'vendor_stall_changes_requested': return { key: 'stallChangesRequested', needs: 'eventTitle' };
    case 'vendor_stall_rejected': return { key: 'stallRejected', needs: 'eventTitle' };
    case 'vendor_stall_removed': return { key: 'stallRemoved', needs: 'eventTitle' };
    case 'vendor_stall_cancelled': return { key: 'stallCancelled', needs: 'eventTitle' };
    case 'vendor_stall_event_paused': return { key: 'stallEventPaused', needs: 'eventTitle' };
    case 'vendor_stall_event_resumed': return { key: 'stallEventResumed', needs: 'eventTitle' };
    case 'vendor_promotion_approved': return { key: 'promotionApproved', needs: 'promotionTitle' };
    case 'vendor_promotion_rejected': return { key: 'promotionRejected', needs: 'promotionTitle' };
    case 'vendor_promotion_changes_requested': return { key: 'promotionChangesRequested', needs: 'promotionTitle' };
    case 'vendor_promotion_paused': return { key: 'promotionPaused', needs: 'promotionTitle' };
    case 'vendor_promotion_resumed': return { key: 'promotionResumed', needs: 'promotionTitle' };
    case 'vendor_message': return { key: 'newMessage' };
    default: return null;
  }
}

const EVENT_FIELDS = ['stallNumber', 'name', 'address', 'mapPin', 'startsOn', 'endsOn', 'opensAt', 'closesAt', 'applicationsOpen', 'applicationsCloseAt', 'approvalsCloseAt', 'setupStartsAt'];

/** 2026-12-27 -> 27/12/2026 */
function plainDate(value: unknown): string {
  return typeof value === 'string' ? value.replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$3/$2/$1') : '';
}

/** Stall approvals and changed event arrangements: the stored English text is only the fallback. */
function localizeEventUpdate(metadata: NotificationMetadata, translate: NotificationTranslator): { title: string; body: string } | null {
  const { kind, eventTitle, locationName, changes, reason } = metadata;
  if (typeof eventTitle !== 'string' || !eventTitle || typeof locationName !== 'string' || !Array.isArray(changes)) return null;
  const base = 'notifications.events.vendorFeed.eventUpdate';
  const lines = (changes as Array<{ field?: unknown; before?: unknown; after?: unknown }>).flatMap((change) => {
    if (typeof change?.field !== 'string' || !EVENT_FIELDS.includes(change.field)) return [];
    const [before, after] = [change.before, change.after].map((value) => plainDate(value));
    return [`${translate(`${base}.fields.${change.field}`)}: ${before && after ? `${before} → ${after}` : after || `${before} → –`}`];
  });
  const isApproval = kind === 'approval';
  const note = !isApproval && typeof reason === 'string' ? reason : '';
  return {
    title: translate(isApproval ? `${base}.approvedTitle` : `${base}.changedTitle`),
    body: [eventTitle, locationName, `${plainDate(metadata.startsOn)} – ${plainDate(metadata.endsOn)}`, ...lines, note].filter(Boolean).join(' · '),
  };
}

function safeMetadata(metadata: NotificationMetadata | undefined) {
  if (!metadata) return {};
  return Object.fromEntries(
    Object.entries(metadata).filter(([, value]) => ['string', 'number', 'boolean'].includes(typeof value)),
  );
}

export function localizeNotification(
  notification: NotificationForLocalization,
  translate: NotificationTranslator,
) {
  if (notification.type === 'kyc_security_alert') {
    const kind = notification.metadata?.kind;
    const count = notification.metadata?.count;
    return {
      title: translate('notifications.events.kycSecurity.title'),
      body: typeof kind === 'string' && KYC_SECURITY_KINDS.includes(kind as KycSecurityKind)
        ? translate(`notifications.events.kycSecurity.${kind}`, { count: typeof count === 'number' && Number.isSafeInteger(count) && count >= 0 ? count : 0 })
        : translate('notifications.events.kycSecurity.generic'),
    };
  }
  if (notification.type === 'vendor_event_update') {
    return localizeEventUpdate(notification.metadata ?? {}, translate) ?? { title: notification.title, body: notification.body };
  }
  if (notification.type === 'event_reservation_cancelled' && (notification.metadata?.cause === 'stall' || notification.metadata?.cause === 'organiser')) {
    const base = 'notifications.events.reservationCancelled';
    return {
      title: translate(`${base}.title`),
      body: [translate(`${base}.${notification.metadata.cause}`), notification.metadata.isPaid === true ? translate(`${base}.refund`) : ''].filter(Boolean).join(' '),
    };
  }
  const feed = vendorFeedTemplate(notification.type, notification.metadata ?? {});
  if (feed) {
    const values = safeMetadata(notification.metadata);
    const named = feed.needs ? values[feed.needs] : true;
    if (!named) return { title: notification.title, body: notification.body };
    const category = REVIEW_REASON_CATEGORIES.find((value) => value === values.reasonCategory);
    const note = `${category ? ` ${translate(`reviewReasons.${category}`)}:` : ''}${typeof values.note === 'string' ? ` ${values.note}` : ''}`;
    return {
      title: translate(`notifications.events.vendorFeed.${feed.key}.title`, values),
      body: translate(`notifications.events.vendorFeed.${feed.key}.body`, values) + note,
    };
  }

  const template = notification.type ? TEMPLATES[notification.type] : undefined;
  if (!template) return localizeStoredText(notification, translate) ?? { title: notification.title, body: notification.body };

  const metadata = safeMetadata(notification.metadata);

  if (
    ['vendor_approved', 'vendor_information_requested', 'vendor_rejected', 'vendor_suspended', 'vendor_unsuspended'].includes(notification.type ?? '')
    && typeof metadata.vendorName !== 'string'
  ) {
    return { title: notification.title, body: notification.body };
  }

  // Legacy recommendation rows only have an already-rendered English title.
  // Keep that title until the producer starts supplying the vendor name as data;
  // parsing user text to recover a name would be brittle and unsafe.
  if (
    notification.type === 'recommendation_approved' &&
    (typeof metadata.vendorName !== 'string' || metadata.vendorName.trim().length === 0)
  ) {
    return localizeStoredText(notification, translate) ?? { title: notification.title, body: notification.body };
  }

  // `withdrawal_submitted` is also used for the approver inbox. That variant
  // contains review-specific dynamic content and must not be replaced with the
  // customer-facing status copy.
  if (
    notification.type === 'withdrawal_submitted' &&
    typeof metadata.withdrawal_id === 'string' &&
    metadata.approval_cycle !== undefined
  ) {
    return { title: notification.title, body: notification.body };
  }

  if (notification.type === 'chat_message') {
    return {
      title: translate('notifications.events.chatMessage.title', metadata),
      body: metadata.attachment === true
        ? translate('notifications.events.chatMessage.attachmentBody', metadata)
        : (typeof metadata.preview === 'string' && metadata.preview.length > 0 ? metadata.preview : notification.body),
    };
  }

  if (
    ['recommendation_reward_pending', 'recommendation_reward_available', 'recommendation_reward_reversed'].includes(notification.type ?? '')
  ) {
    const amountFromBody = typeof metadata.amount === 'string' && metadata.amount.trim().length > 0
      ? metadata.amount
      : notification.body.match(/RM\s?\d[\d,]*(?:\.\d{2})?/)?.[0];
    return {
      title: translate(template.title, metadata),
      body: amountFromBody && template.body ? translate(template.body, { ...metadata, amount: amountFromBody }) : notification.body,
    };
  }

  if (
    (notification.type === 'order_refund' || notification.type === 'order_refund_rejected')
    && typeof metadata.orderReference === 'string'
    && metadata.orderReference.trim().length > 0
    && !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(metadata.orderReference.trim())
  ) {
    const baseKey = notification.type === 'order_refund' ? 'notifications.events.orderRefund' : 'notifications.events.orderRefundRejected';
    return {
      title: translate(`${baseKey}.title`, metadata),
      body: translate(`${baseKey}.bodyWithOrder`, metadata),
    };
  }

  if (notification.type === 'vendor_information_requested' || notification.type === 'vendor_rejected' || notification.type === 'vendor_suspended') {
    return { title: translate(template.title, metadata), body: notification.body };
  }

  return {
    title: translate(template.title, metadata),
    body: template.body ? translate(template.body, metadata) : notification.body,
  };
}
