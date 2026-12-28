/** One predicate for list/count and both read mutations. Owner checks stay on callers. */
const WITHDRAWAL_TASK_TYPES = 'withdrawal_overdue,withdrawal_approval_task,withdrawal_approval_cycle_restarted,withdrawal_approval_resolved,withdrawal_approval_step_completed,withdrawal_approval_unavailable,connect_payout_recovery,vendor_withdrawal_on_hold';
const KYC_TASK_TYPES = 'kyc_second_review_requested';
const VENDOR_TASK_TYPES = 'vendor_suspension_deadline,vendor_suspension_appeal,vendor_documents_received';
/** Staff work: never part of the customer feed. */
export const STAFF_NOTIFICATION_TYPES = `${WITHDRAWAL_TASK_TYPES},${KYC_TASK_TYPES},${VENDOR_TASK_TYPES}`;
/** What each kind of staff work may show, by the permission that covers it. */
export const STAFF_NOTIFICATION_FILTERS = {
  'admin.withdrawal.approve': `type.in.(${WITHDRAWAL_TASK_TYPES}),and(type.eq.withdrawal_submitted,link.like./admin/withdrawals*,metadata->>withdrawal_id.not.is.null)`,
  'admin.kyc.review': `type.in.(${KYC_TASK_TYPES})`,
  'admin.vendor.manage': `type.in.(${VENDOR_TASK_TYPES})`,
} as const;
export const CUSTOMER_LEGACY_NOTIFICATION_FILTER = 'type.neq.withdrawal_submitted,link.is.null,link.not.like./admin/withdrawals*,metadata->>withdrawal_id.is.null';
export const VENDOR_NOTIFICATION_CATEGORIES = 'vendor_orders,vendor_bookings,vendor_products,vendor_wallet,vendor_account';
