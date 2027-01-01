export const AUDIT_ACTION_SUMMARY_KEYS: Readonly<Record<string, string>> = {
  "affiliate.link.disabled": "affiliateLinkDisabled",
  "affiliate.link.reenabled": "affiliateLinkReenabled",
  "badge.activated": "badgeActivated",
  "badge.created": "badgeCreated",
  "badge.deactivated": "badgeDeactivated",
  "badge.renamed": "badgeRenamed",
  "content.approve": "contentApprove",
  "content.reject": "contentReject",
  "content.request_changes": "contentRequestChanges",
  "entitlement.assignment.revoked": "entitlementAssignmentRevoked",
  "entitlement.assignment.set": "entitlementAssignmentSet",
  "entitlement.capability.updated": "entitlementCapabilityUpdated",
  "entitlement.policy.rollback_requested": "entitlementPolicyRollbackRequested",
  "entitlement.policy_version.activated": "entitlementPolicyVersionActivated",
  "entitlement.policy_version.approved": "entitlementPolicyVersionApproved",
  "entitlement.policy_version.created": "entitlementPolicyVersionCreated",
  "entitlement.shadow_evaluation": "entitlementShadowEvaluation",
  "kyc.approve": "kycApprove",
  "kyc.document_viewed": "kycDocumentViewed",
  "kyc.reject": "kycReject",
  "kyc.request_info": "kycRequestInfo",
  "outlet_badges.approve": "outletBadgesApprove",
  "outlet_badges.reject": "outletBadgesReject",
  "recommendation.approve": "recommendationApprove",
  "recommendation.converted": "recommendationConverted",
  "recommendation.reject": "recommendationReject",
  "recommendation.request_changes": "recommendationRequestChanges",
  "staff.invitation.accepted": "staffInvitationAccepted",
  "staff.invitation.claimed": "staffInvitationClaimed",
  "staff.invitation.created": "staffInvitationCreated",
  "staff.invitation.delivery_failed": "staffInvitationDeliveryFailed",
  "staff.invitation.delivery_succeeded": "staffInvitationDeliverySucceeded",
  "staff.invitation.resent": "staffInvitationResent",
  "staff.invitation.revoked": "staffInvitationRevoked",
  "staff.module.created": "staffModuleCreated",
  "staff.module.updated": "staffModuleUpdated",
  "staff.passkey_approve": "staffPasskeyApprove",
  "staff.passkey_enrollment_grant": "staffPasskeyEnrollmentGrant",
  "staff.passkey_fraud-override": "staffPasskeyFraudOverride",
  "staff.passkey_login": "staffPasskeyLogin",
  "staff.login": "staffLogin",
  "staff.login_failed": "staffLoginFailed",
  "staff.login_rate_limited": "staffLoginRateLimited",
  "staff.login_setup": "staffLoginSetup",
  "staff.passkey_manage": "staffPasskeyManage",
  "staff.passkey_recovery_grant": "staffPasskeyRecoveryGrant",
  "staff.passkey_register": "staffPasskeyRegister",
  "staff.passkey_retry-payout": "staffPasskeyRetryPayout",
  "staff.passkey_revoked": "staffPasskeyRevoked",
  "staff.step_up_approve": "staffStepUpApprove",
  "staff.step_up_fraud-override": "staffStepUpFraudOverride",
  "staff.step_up_jit-activate": "staffStepUpJitActivate",
  "staff.step_up_manage": "staffStepUpManage",
  "staff.step_up_password_failed": "staffStepUpPasswordFailed",
  "staff.step_up_retry-payout": "staffStepUpRetryPayout",
  "staff.role.assigned": "staffRoleAssigned",
  "staff.role.created": "staffRoleCreated",
  "staff.role.revoked": "staffRoleRevoked",
  "staff.role.updated": "staffRoleUpdated",
  "content.change_requested": "contentChangeRequested",
  "event_pickup.fulfilled": "eventPickupFulfilled",
  "event_pickup.scanned": "eventPickupScanned",
  "event_promotion.paid": "eventPromotionPaid",
  "event_refund.review_claimed": "eventRefundReviewClaimed",
  "event_reservations.cancelled": "eventReservationsCancelled",
  "event_staff.approved": "eventStaffApproved",
  "event_staff.joined": "eventStaffJoined",
  "event_staff.link_created": "eventStaffLinkCreated",
  "event_staff.link_rotated": "eventStaffLinkRotated",
  "event_staff.removed": "eventStaffRemoved",
  "event_staff.restored": "eventStaffRestored",
  "food_order.scanned": "foodOrderScanned",
  "refund.review_taken_over": "refundReviewTakenOver",
  "retail_pickup.fulfilled": "retailPickupFulfilled",
  "kyc.liveness_video_viewed": "kycLivenessVideoViewed",
  "kyc.liveness_video_purged": "kycLivenessVideoPurged",
  "order.refunded": "orderRefunded",
  "outlet.core_details_updated": "outletCoreDetailsUpdated",
  "promotion_campaign.created": "promotionCampaignCreated",
  "promotion_campaign.draft_updated": "promotionCampaignDraftUpdated",
  "promotion_campaign.live_updated": "promotionCampaignLiveUpdated",
  "promotion_campaign.submit": "promotionCampaignSubmit",
  "promotion_campaign.approve": "promotionCampaignApprove",
  "promotion_campaign.pause": "promotionCampaignPause",
  "promotion_campaign.resume": "promotionCampaignResume",
  "promotion_campaign.archive": "promotionCampaignArchive",
  "promotion_campaign_location.save": "promotionCampaignLocationSave",
  "promotion_campaign_location.delete": "promotionCampaignLocationDelete",
  "promotion_campaign_location.cancelled": "promotionCampaignLocationCancelled",
  "promotion_campaign_location.arrangements_changed": "promotionCampaignLocationArrangementsChanged",
  "promotion_campaign_vendor.approved": "promotionCampaignVendorApproved",
  "promotion_campaign_vendor.removed": "promotionCampaignVendorRemoved",
  "promotion_campaign_vendor.stall_changed": "promotionCampaignVendorStallChanged",
  "promotion_campaign_vendor.withdrawn": "promotionCampaignVendorWithdrawn",
  "staff.jit.requested": "staffJitRequested",
  "staff.jit.approved": "staffJitApproved",
  "staff.jit.rejected": "staffJitRejected",
  "staff.jit.activated": "staffJitActivated",
  "staff.jit.ended": "staffJitEnded",
  "staff.jit.revoked": "staffJitRevoked",
  "staff.jit.configuration.updated": "staffJitConfigurationUpdated",
  "vendor.event_invite_sent": "vendorEventInviteSent",
  "vendor.event_invite_claimed": "vendorEventInviteClaimed",
  "vendor.platform_fees_updated": "vendorPlatformFeesUpdated",
  "vendor.resubmitted": "vendorResubmitted",
  "voucher.vendor.approve": "voucherVendorApprove",
  "voucher.vendor.reject": "voucherVendorReject",
  "voucher.vendor.expired": "voucherVendorExpired",
  "wallet.adjusted": "walletAdjusted",
  "wallet.refunded": "walletRefunded",
  "withdrawal.rejected": "withdrawalRejected",
  "withdrawal.resumed": "withdrawalResumed",
  "withdrawal.escalated": "withdrawalEscalated",
  "withdrawal.payout_reconciled": "withdrawalPayoutReconciled",
  "withdrawal.paid_transfer_reversed": "withdrawalPaidTransferReversed",
  "withdrawal.risk_overridden": "withdrawalRiskOverridden",
  "tier.admin_set": "tierAdminSet",
  "vendor.approval_email_sent": "vendorApprovalEmailSent",
  "vendor.approved": "vendorApproved",
  "vendor.information_requested": "vendorInformationRequested",
  "vendor.profile_updated": "vendorProfileUpdated",
  "vendor.rejected": "vendorRejected",
  "vendor.suspended": "vendorSuspended",
  "vendor.unsuspended": "vendorUnsuspended",
  "wallet.approver_granted": "walletApproverGranted",
  "wallet.approver_revoked": "walletApproverRevoked",
  "wallet.settings_updated": "walletSettingsUpdated",
  "withdrawal.approval_recorded": "withdrawalApprovalRecorded",
  "withdrawal.approve": "withdrawalApprove",
  "withdrawal.callback_queued": "withdrawalCallbackQueued",
  "withdrawal.execution_failed": "withdrawalExecutionFailed",
  "withdrawal.hold": "withdrawalHold",
  "withdrawal.payout_retry_requested": "withdrawalPayoutRetryRequested",
  "withdrawal.processing_started": "withdrawalProcessingStarted",
  "withdrawal.reject": "withdrawalReject",
  "withdrawal.resume": "withdrawalResume",
  "withdrawal.reviewed": "withdrawalReviewed",
  "withdrawal.stripe_payout_recorded": "withdrawalStripePayoutRecorded",
  "withdrawal.submitted": "withdrawalSubmitted",
};

export type AuditPrimitive = string | number | boolean | null;

export type AuditChange = {
  field: string;
  before: AuditChangeValue | undefined;
  after: AuditChangeValue | undefined;
};

export type AuditChangeValue = AuditPrimitive | string[];

function isAuditPrimitive(value: unknown): value is AuditPrimitive {
  return value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean";
}

export function auditActionSummaryKey(action: string) {
  return AUDIT_ACTION_SUMMARY_KEYS[action] ?? "unknown";
}

export function deriveAuditChanges(
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
): AuditChange[] {
  const fields = [...new Set([
    ...Object.keys(before ?? {}),
    ...Object.keys(after ?? {}),
  ])].sort();

  const changes: AuditChange[] = [];
  for (const field of fields) {
    const previous = before?.[field];
    const next = after?.[field];
    if (field === "moduleKeys" || field === "permissionKeys") {
      const normalizedPrevious = normalizeAuditKeyList(previous, field);
      const normalizedNext = normalizeAuditKeyList(next, field);
      if (normalizedPrevious === undefined && previous !== undefined) continue;
      if (normalizedNext === undefined && next !== undefined) continue;
      if (JSON.stringify(normalizedPrevious) === JSON.stringify(normalizedNext)) continue;
      changes.push({ field, before: normalizedPrevious, after: normalizedNext });
      continue;
    }
    if ((!isAuditPrimitive(previous) && previous !== undefined)
      || (!isAuditPrimitive(next) && next !== undefined)
      || Object.is(previous, next)) continue;
    changes.push({
      field,
      before: previous as AuditPrimitive | undefined,
      after: next as AuditPrimitive | undefined,
    });
  }
  return changes;
}

function normalizeAuditKeyList(value: unknown, field: "moduleKeys" | "permissionKeys"): string[] | undefined {
  if (value === undefined) return undefined;
  const pattern = field === "moduleKeys" ? /^[a-z][a-z0-9_]{0,63}$/ : /^[a-z][a-z0-9_.:-]{0,127}$/;
  if (!Array.isArray(value) || value.length > 100
    || !value.every((item): item is string => typeof item === "string" && pattern.test(item))) return undefined;
  return [...new Set(value)].sort();
}

export function hasTechnicalAuditPayload(
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
) {
  return before !== null || after !== null;
}
