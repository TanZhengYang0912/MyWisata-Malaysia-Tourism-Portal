import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import {
  AUDIT_ACTION_SUMMARY_KEYS,
  auditActionSummaryKey,
  deriveAuditChanges,
  hasTechnicalAuditPayload,
} from "@/components/admin/access-control/audit-log-presentation";

const EXPECTED_ACTIONS = [
  "affiliate.link.disabled",
  "affiliate.link.reenabled",
  "badge.activated",
  "badge.created",
  "badge.deactivated",
  "badge.renamed",
  "content.approve",
  "content.change_requested",
  "content.reject",
  "content.request_changes",
  "entitlement.assignment.revoked",
  "entitlement.assignment.set",
  "entitlement.capability.updated",
  "entitlement.policy.rollback_requested",
  "entitlement.policy_version.activated",
  "entitlement.policy_version.approved",
  "entitlement.policy_version.created",
  "entitlement.shadow_evaluation",
  "event_pickup.fulfilled",
  "event_pickup.scanned",
  "event_promotion.paid",
  "event_refund.review_claimed",
  "event_reservations.cancelled",
  "event_staff.approved",
  "event_staff.joined",
  "event_staff.link_created",
  "event_staff.link_rotated",
  "event_staff.removed",
  "event_staff.restored",
  "food_order.scanned",
  "kyc.approve",
  "kyc.document_viewed",
  "kyc.liveness_video_purged",
  "kyc.liveness_video_viewed",
  "kyc.reject",
  "kyc.request_info",
  "order.refunded",
  "outlet.core_details_updated",
  "outlet_badges.approve",
  "outlet_badges.reject",
  "promotion_campaign.approve",
  "promotion_campaign.archive",
  "promotion_campaign.created",
  "promotion_campaign.draft_updated",
  "promotion_campaign.live_updated",
  "promotion_campaign.pause",
  "promotion_campaign.resume",
  "promotion_campaign.submit",
  "promotion_campaign_location.arrangements_changed",
  "promotion_campaign_location.cancelled",
  "promotion_campaign_location.delete",
  "promotion_campaign_location.save",
  "promotion_campaign_vendor.approved",
  "promotion_campaign_vendor.removed",
  "promotion_campaign_vendor.stall_changed",
  "promotion_campaign_vendor.withdrawn",
  "recommendation.approve",
  "recommendation.converted",
  "recommendation.reject",
  "recommendation.request_changes",
  "refund.review_taken_over",
  "retail_pickup.fulfilled",
  "staff.invitation.accepted",
  "staff.invitation.claimed",
  "staff.invitation.created",
  "staff.invitation.delivery_failed",
  "staff.invitation.delivery_succeeded",
  "staff.invitation.resent",
  "staff.invitation.revoked",
  "staff.jit.activated",
  "staff.jit.approved",
  "staff.jit.configuration.updated",
  "staff.jit.ended",
  "staff.jit.rejected",
  "staff.jit.requested",
  "staff.jit.revoked",
  "staff.login",
  "staff.login_failed",
  "staff.login_rate_limited",
  "staff.login_setup",
  "staff.module.created",
  "staff.module.updated",
  "staff.passkey_approve",
  "staff.passkey_enrollment_grant",
  "staff.passkey_fraud-override",
  "staff.passkey_login",
  "staff.passkey_manage",
  "staff.passkey_recovery_grant",
  "staff.passkey_register",
  "staff.passkey_retry-payout",
  "staff.passkey_revoked",
  "staff.role.assigned",
  "staff.role.created",
  "staff.role.revoked",
  "staff.role.updated",
  "staff.step_up_approve",
  "staff.step_up_fraud-override",
  "staff.step_up_jit-activate",
  "staff.step_up_manage",
  "staff.step_up_password_failed",
  "staff.step_up_retry-payout",
  "tier.admin_set",
  "vendor.approval_email_sent",
  "vendor.approved",
  "vendor.event_invite_claimed",
  "vendor.event_invite_sent",
  "vendor.information_requested",
  "vendor.platform_fees_updated",
  "vendor.profile_updated",
  "vendor.rejected",
  "vendor.resubmitted",
  "vendor.suspended",
  "vendor.unsuspended",
  "voucher.vendor.approve",
  "voucher.vendor.expired",
  "voucher.vendor.reject",
  "wallet.adjusted",
  "wallet.approver_granted",
  "wallet.approver_revoked",
  "wallet.refunded",
  "wallet.settings_updated",
  "withdrawal.approval_recorded",
  "withdrawal.approve",
  "withdrawal.callback_queued",
  "withdrawal.escalated",
  "withdrawal.execution_failed",
  "withdrawal.hold",
  "withdrawal.paid_transfer_reversed",
  "withdrawal.payout_reconciled",
  "withdrawal.payout_retry_requested",
  "withdrawal.processing_started",
  "withdrawal.reject",
  "withdrawal.rejected",
  "withdrawal.resume",
  "withdrawal.resumed",
  "withdrawal.reviewed",
  "withdrawal.risk_overridden",
  "withdrawal.stripe_payout_recorded",
  "withdrawal.submitted",
] as const;

function auditTranslations(locale: "en" | "ms" | "zh-CN") {
  const source = JSON.parse(readFileSync(
    resolve(process.cwd(), `app/i18n/locales/${locale}/admin.json`),
    "utf8",
  )) as {
    accessControl?: { audit?: { actionSummaries?: Record<string, unknown> } };
  };
  return source.accessControl?.audit?.actionSummaries ?? {};
}

describe("human-readable audit presentation", () => {
  it("catalogues every approved action exactly and uses an explicit unknown fallback", () => {
    expect(Object.keys(AUDIT_ACTION_SUMMARY_KEYS).sort()).toEqual([...EXPECTED_ACTIONS].sort());
    expect(auditActionSummaryKey("kyc.approve")).toBe("kycApprove");
    expect(auditActionSummaryKey("future.unmapped_action")).toBe("unknown");
  });

  it("derives only changed primitive sanitized fields", () => {
    expect(deriveAuditChanges(
      { status: "pending", nested: { secret: "before" } },
      { status: "approved", submissionId: "submission-1", nested: { secret: "after" } },
    )).toEqual([
      { field: "status", before: "pending", after: "approved" },
      { field: "submissionId", before: undefined, after: "submission-1" },
    ]);
  });

  it("shows canonical role module and permission list changes while rejecting nested values", () => {
    expect(deriveAuditChanges(
      { roleName: "Wallet Approver", moduleKeys: ["wallet", "kyc"], permissionKeys: ["admin.withdrawal.approve"], isActive: true },
      { roleName: "Wallet Reviewer", moduleKeys: ["kyc", "wallet"], permissionKeys: ["admin.withdrawal.approve", "admin.withdrawal.review"], isActive: false },
    )).toEqual([
      { field: "isActive", before: true, after: false },
      { field: "permissionKeys", before: ["admin.withdrawal.approve"], after: ["admin.withdrawal.approve", "admin.withdrawal.review"] },
      { field: "roleName", before: "Wallet Approver", after: "Wallet Reviewer" },
    ]);
    expect(deriveAuditChanges({ moduleKeys: [{ private: true }] }, { moduleKeys: ["wallet"] })).toEqual([]);
  });

  it("detects whether sanitized technical evidence exists", () => {
    expect(hasTechnicalAuditPayload(null, null)).toBe(false);
    expect(hasTechnicalAuditPayload(null, {})).toBe(true);
    expect(hasTechnicalAuditPayload({ status: "pending" }, null)).toBe(true);
  });

  it("provides every exact action summary in all supported locales", () => {
    const suffixes = ["unknown", ...new Set(Object.values(AUDIT_ACTION_SUMMARY_KEYS))];
    const locales = ["en", "ms", "zh-CN"] as const;
    for (const locale of locales) {
      const translations = auditTranslations(locale);
      for (const suffix of suffixes) {
        expect(translations[suffix], `${locale} is missing ${suffix}`).toEqual(expect.any(String));
        expect(String(translations[suffix]).trim(), `${locale} has an empty ${suffix}`).not.toBe("");
      }
    }

    expect(new Set(locales.map((locale) => auditTranslations(locale).kycApprove)).size).toBe(3);
  });
});
