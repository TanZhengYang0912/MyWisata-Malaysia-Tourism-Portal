"use client";

import { AlertCircle, Building2, CheckCircle2, Clock } from "lucide-react";
import { useTranslation } from "react-i18next";
import Link from "next/link";
import { CustomerPanel } from "@/components/customer/customer-page-shell";
import { Button } from "@/components/ui/button";
import { ApiErrorNotice } from "@/components/shared/api-error-notice";
import { formatDateTime } from "@/lib/i18n/format";
import type { AppLocale } from "@/lib/i18n/locale";
import type { CustomerWalletCapabilities } from "@/lib/wallet/customer-capabilities";

export type CustomerConnectStatus = "idle" | "loading" | "kyc_required" | "unlinked" | "currently_due" | "pending_verification" | "payouts_enabled" | "past_due" | "restricted" | "status_error";

export function PayoutReadiness({ readiness, connectStatus, error, requestId, busy, onSetup, onRetry }: {
  readiness: CustomerWalletCapabilities | null;
  connectStatus: CustomerConnectStatus;
  error: string;
  requestId?: string;
  busy: boolean;
  onSetup: () => void;
  onRetry: () => void;
}) {
  const { t, i18n } = useTranslation("customer");
  const cooldownBlocked = readiness?.blockerCode === "payout_destination_cooldown";
  const ready = readiness?.canWithdraw && (connectStatus === "payouts_enabled" || readiness.destinationSummary?.type === "e_wallet");
  // Stripe has approved the account, but withdrawals go only to a destination saved in this wallet.
  const needsSaving = !ready && connectStatus === "payouts_enabled" && !readiness?.destinationSummary && readiness?.blockerCode === "payout_destination_required";
  const warning = cooldownBlocked || connectStatus === "currently_due" || connectStatus === "pending_verification";
  const failed = connectStatus === "past_due" || connectStatus === "restricted" || connectStatus === "status_error";
  const title = ready ? t("ui.wallet.bankWithdrawalsEnabled")
    : readiness?.blockerCode === "email_verification_required" ? t("ui.wallet.verifyEmailForWithdrawal")
    : readiness?.blockerCode === "phone_verification_required" ? t("ui.wallet.verifyPhoneForWithdrawal")
    : readiness?.blockerCode === "profile_required" ? t("ui.wallet.completeProfileForWithdrawal")
    : readiness?.blockerCode === "kyc_required" || connectStatus === "kyc_required" ? t("ui.wallet.completeKycFirst")
    : readiness?.blockerCode === "minimum_balance_required" ? t("ui.wallet.noAvailableEarnings")
    : cooldownBlocked ? t("ui.wallet.destinationCooldownTitle")
    : connectStatus === "currently_due" ? t("ui.wallet.completePayoutDetails")
    : connectStatus === "pending_verification" ? t("ui.wallet.stripeVerificationProgress")
    : failed ? t("ui.wallet.bankWithdrawalsRestricted")
    : needsSaving ? t("ui.wallet.saveBankTitle")
    : t("ui.wallet.setupEarningsWithdrawals");
  const description = ready ? t("ui.wallet.approvedBankDestination")
    : readiness?.blockerCode === "email_verification_required" ? t("ui.wallet.verifyEmailForWithdrawalDescription")
    : readiness?.blockerCode === "phone_verification_required" ? t("ui.wallet.verifyPhoneForWithdrawalDescription")
    : readiness?.blockerCode === "profile_required" ? t("ui.wallet.completeProfileForWithdrawalDescription")
    : cooldownBlocked ? t("ui.wallet.destinationCooldownDescription")
    : connectStatus === "currently_due" ? t("ui.wallet.stripeNeedsInfo")
    : connectStatus === "pending_verification" ? t("ui.wallet.stripeReviewing")
    : failed ? t("ui.wallet.bankRestrictedDescription")
    : needsSaving ? t("ui.wallet.saveBankDescription")
    : t("ui.wallet.setupWhenWithdrawing");

  return <CustomerPanel className="mb-8"><div className="flex flex-wrap items-center gap-3">
    <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${ready ? "bg-primary/15" : warning ? "bg-amber-100 dark:bg-amber-500/15" : failed ? "bg-red-100 dark:bg-red-500/15" : "bg-muted"}`}>
      {ready ? <CheckCircle2 size={16} className="text-primary" /> : warning ? <Clock size={16} className="text-amber-600 dark:text-amber-300" /> : failed ? <AlertCircle size={16} className="text-red-600 dark:text-red-300" /> : <Building2 size={16} className="text-muted-foreground" />}
    </div>
    <div className="min-w-0 flex-1 basis-[calc(100%-3rem)] sm:basis-0"><p className="text-sm font-semibold text-foreground">{title}</p><p className="mt-0.5 text-xs text-muted-foreground">{description}</p>{error && <ApiErrorNotice message={error} requestId={requestId} />}{readiness?.destinationSummary && <p className="mt-1 text-xs text-muted-foreground">{readiness.destinationSummary.displayLabel}</p>}{readiness?.lastProviderCheckAt && <p className="mt-1 text-[11px] text-muted-foreground">{formatDateTime(readiness.lastProviderCheckAt, i18n.language as AppLocale)}</p>}<p className="mt-1 text-xs text-muted-foreground">{t("ui.wallet.stripePrivacy")}</p></div>
    {readiness?.nextAction === "verify_email" && <Button asChild size="sm"><Link href="/customer/profile">{t("ui.profileWizard.title")}</Link></Button>}
    {readiness?.nextAction === "verify_phone" && <Button asChild size="sm"><Link href="/customer/phone">{t("ui.profileWizard.verifyPhone")}</Link></Button>}
    {readiness?.nextAction === "complete_profile" && <Button asChild size="sm"><Link href="/customer/profile">{t("ui.profileWizard.completeTitle")}</Link></Button>}
    {readiness?.nextAction === "complete_kyc" && <Button asChild size="sm"><Link href="/customer/kyc">{t("ui.kyc.continue")}</Link></Button>}
    {(connectStatus === "unlinked" || connectStatus === "currently_due" || connectStatus === "past_due") && <Button size="sm" onClick={onSetup} disabled={busy}>{busy ? t("ui.states.loading") : t(connectStatus === "unlinked" ? "ui.wallet.setupWithdrawals" : "ui.wallet.updateDetails")}</Button>}
    {(connectStatus === "pending_verification" || connectStatus === "restricted" || connectStatus === "status_error") && <Button size="sm" variant="outline" onClick={onRetry}>{t("ui.wallet.retryStatusCheck")}</Button>}
  </div></CustomerPanel>;
}
