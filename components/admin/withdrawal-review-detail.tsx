"use client";

import { useVisibleReviewRefresh } from "@/hooks/use-visible-review-refresh";
import { ReviewRefreshStatus } from "@/components/admin/review-refresh-status";

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, BellRing, CheckCircle2, ShieldCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import { StaffStepUp } from "@/components/admin/staff-step-up";
import { AdminConfirmDialog } from "@/components/admin/confirm-dialog";
import { useActionFeedback } from "@/components/providers/action-feedback";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { DEFAULT_LOCALE, isAppLocale } from "@/lib/i18n/locale";
import { formatMYRFromSen } from "@/lib/i18n/format";
import type { AdminSettlementProof } from "@/lib/payouts/settlement-proof";
import { isAccountSetupFailure, type WithdrawalAvailableAction } from "@/lib/wallet/withdrawal-capabilities";
import type { WithdrawalReviewDetail as WithdrawalReviewDetailData, WithdrawalReviewLedgerRow } from "@/lib/wallet/withdrawal-review";
import { isWalletReasonCategory, WALLET_REASON_CATEGORIES, type WalletReasonAction } from "@/lib/validation/wallet-reason-schemas";
import { adminCodeLabel } from "@/lib/admin/code-label";
import { adminDateLocale } from "@/lib/admin/date";

type AssistantReview = {
  verdict: "clear" | "advisory";
  advisory: null | { reasons: Array<"relevance" | "tone">; message: string };
  moderationCredential: string;
};

type ReconcileOutcome = "unlock" | "paid" | "failed";

type PendingConfirmation = {
  action: WithdrawalAvailableAction;
  reasonCategory: string;
  reason: string;
  outcome?: ReconcileOutcome;
  moderationCredential?: string;
  advisoryAccepted?: boolean;
};

const DECISION_COPY: Record<WithdrawalAvailableAction, { labelKey: string; descriptionKey: string; consequenceKey: string; placeholderKey: string }> = {
  approve: { labelKey: "withdrawals.decisions.approve.label", descriptionKey: "withdrawals.decisions.approve.description", consequenceKey: "withdrawals.decisions.approve.consequence", placeholderKey: "withdrawals.decisions.approve.placeholder" },
  "retry-payout": { labelKey: "withdrawals.decisions.retryPayout.label", descriptionKey: "withdrawals.decisions.retryPayout.description", consequenceKey: "withdrawals.decisions.retryPayout.consequence", placeholderKey: "withdrawals.decisions.retryPayout.placeholder" },
  "reconcile-payout": { labelKey: "withdrawals.decisions.reconcilePayout.label", descriptionKey: "withdrawals.decisions.reconcilePayout.description", consequenceKey: "withdrawals.decisions.reconcilePayout.consequence", placeholderKey: "withdrawals.decisions.reconcilePayout.placeholder" },
  hold: { labelKey: "withdrawals.decisions.hold.label", descriptionKey: "withdrawals.decisions.hold.description", consequenceKey: "withdrawals.decisions.hold.consequence", placeholderKey: "withdrawals.decisions.hold.placeholder" },
  reject: { labelKey: "withdrawals.decisions.reject.label", descriptionKey: "withdrawals.decisions.reject.description", consequenceKey: "withdrawals.decisions.reject.consequence", placeholderKey: "withdrawals.decisions.reject.placeholder" },
  resume: { labelKey: "withdrawals.decisions.resume.label", descriptionKey: "withdrawals.decisions.resume.description", consequenceKey: "withdrawals.decisions.resume.consequence", placeholderKey: "withdrawals.decisions.resume.placeholder" },
  "fraud-override": { labelKey: "withdrawals.decisions.fraudOverride.label", descriptionKey: "withdrawals.decisions.fraudOverride.description", consequenceKey: "withdrawals.decisions.fraudOverride.consequence", placeholderKey: "withdrawals.decisions.fraudOverride.placeholder" },
};

const DECISION_REASON_COPY: Record<WalletReasonAction, Record<string, string>> = {
  hold: { insufficient_payout_information: "withdrawals.reasons.insufficientPayoutInformation", kyc_or_identity_review: "withdrawals.reasons.kycOrIdentityReview", risk_review_required: "withdrawals.reasons.riskReviewRequired", payout_account_unavailable: "withdrawals.reasons.payoutAccountUnavailable", other: "withdrawals.reasons.other" },
  reject: { bank_details_mismatch: "withdrawals.reasons.bankDetailsMismatch", kyc_or_identity_review: "withdrawals.reasons.kycOrIdentityReview", risk_review_required: "withdrawals.reasons.riskReviewRequired", payout_account_unavailable: "withdrawals.reasons.payoutAccountUnavailable", other: "withdrawals.reasons.other" },
  resume: { additional_information_verified: "withdrawals.reasons.additionalInformationVerified", bank_details_confirmed: "withdrawals.reasons.bankDetailsConfirmed", kyc_review_completed: "withdrawals.reasons.kycReviewCompleted", risk_review_cleared: "withdrawals.reasons.riskReviewCleared", other: "withdrawals.reasons.other" },
  approve: { review_completed: "withdrawals.reasons.reviewCompleted", payout_ready: "withdrawals.reasons.payoutReady", other: "withdrawals.reasons.other" },
  fraud_override: { risk_reviewed: "withdrawals.reasons.riskReviewed", false_positive: "withdrawals.reasons.falsePositive", exception_approved: "withdrawals.reasons.exceptionApproved", other: "withdrawals.reasons.other" },
  adjustment: {}, settings: {}, approver_role: {},
};

const ENUM_VALUE_KEYS: Record<string, string> = {
  approve: "withdrawals.decisions.approve.label", "retry-payout": "withdrawals.decisions.retryPayout.label", retry_payout: "withdrawals.decisions.retryPayout.label", "reconcile-payout": "withdrawals.decisions.reconcilePayout.label", reconcile_unlock: "withdrawals.decisions.reconcilePayout.label", reconcile_paid: "withdrawals.decisions.reconcilePayout.label", reconcile_failed: "withdrawals.decisions.reconcilePayout.label", approved: "withdrawals.status.approved", completed: "withdrawals.status.completed", credit: "withdrawals.enumValues.credit", debit: "withdrawals.enumValues.debit", earnings: "withdrawals.enumValues.earnings", earnings_confirm: "withdrawals.enumValues.earningsConfirm", earnings_pending: "withdrawals.enumValues.earningsPending", earnings_reverse: "withdrawals.enumValues.earningsReverse", failed: "withdrawals.status.failed", fraud_override: "withdrawals.decisions.fraudOverride.label", high: "withdrawals.risk.high", hold: "withdrawals.decisions.hold.label", low: "withdrawals.risk.low", paid: "withdrawals.status.paid", pending: "withdrawals.status.pending", pending_earnings: "withdrawals.enumValues.pendingEarnings", pending_second_approval: "withdrawals.status.pending_second_approval", processing: "withdrawals.status.processing", reject: "withdrawals.decisions.reject.label", rejected: "withdrawals.status.rejected", resume: "withdrawals.decisions.resume.label", review: "withdrawals.risk.review", reward_cleared: "withdrawals.enumValues.rewardCleared", reward_pending: "withdrawals.enumValues.rewardPending", topup: "withdrawals.enumValues.topUp", unverified: "withdrawals.enumValues.unverified", withdrawal_complete: "withdrawals.enumValues.withdrawalComplete", withdrawal_release: "withdrawals.enumValues.withdrawalRelease", withdrawal_reserve: "withdrawals.enumValues.withdrawalReserve",
};

function toWalletReasonAction(action: WithdrawalAvailableAction): WalletReasonAction {
  if (action === "retry-payout" || action === "reconcile-payout") return "approve";
  return action === "fraud-override" ? "fraud_override" : action;
}

function ReviewLedgerSection({ title, rows, emptyMessage, locale, displayEnum, formatAmount }: { title: string; rows: WithdrawalReviewLedgerRow[]; emptyMessage: string; locale: string; displayEnum: (value: string | null | undefined) => string; formatAmount: (valueSen: number) => string }) {
  return <section className="mt-4 rounded-xl border border-border p-4 text-sm"><p className="mb-2 font-semibold">{title}</p>{rows.length === 0 ? <p className="text-xs text-muted-foreground">{emptyMessage}</p> : <div className="space-y-2">{rows.map((row) => <div key={row.id} className="border-b border-border/60 pb-2 last:border-0 last:pb-0"><div className="flex justify-between gap-3"><span>{displayEnum(row.type)} · {displayEnum(row.direction)}</span><span className="font-mono">{formatAmount(row.amountSen)}</span></div><p className="text-xs text-muted-foreground">{new Date(row.createdAt).toLocaleString(adminDateLocale(locale))}{row.note ? ` · ${row.note}` : ""}</p></div>)}</div>}</section>;
}

function SettlementProofSection({ proof, locale, formatAmount }: { proof: AdminSettlementProof; locale: string; formatAmount: (valueSen: number) => string }) {
  const { t } = useTranslation("admin");
  const eventHash = proof.event?.payloadSha256 ? `${proof.event.payloadSha256.slice(0, 12)}…${proof.event.payloadSha256.slice(-8)}` : null;
  return <section className="mt-4 rounded-xl border border-nature-green/30 bg-nature-green/5 p-4 text-sm"><div className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="font-semibold">{t("withdrawals.settlementProof.title")}</h3><p className="mt-1 text-xs text-muted-foreground">{t(proof.event ? "withdrawals.settlementProof.noFurtherAction" : ["approved", "processing"].includes(proof.state) ? "withdrawals.settlementProof.awaitingProvider" : "withdrawals.settlementProof.notSubmitted")}</p></div>{proof.event?.signatureVerified && String(proof.event.verificationMethod) !== "stripe_api_retrieve" && <span className="inline-flex items-center gap-1 rounded-full bg-nature-green/15 px-2 py-1 text-xs font-semibold text-nature-green-ink"><ShieldCheck size={13} />{t("withdrawals.settlementProof.signatureVerified")}</span>}</div><dl className="mt-3 grid gap-2 text-xs sm:grid-cols-2"><div><dt className="text-muted-foreground">{t("withdrawals.settlementProof.provider")}</dt><dd>{adminCodeLabel(t, proof.provider)}</dd></div><div><dt className="text-muted-foreground">{t("withdrawals.settlementProof.payoutReference")}</dt><dd className="break-all font-mono">{proof.providerPayoutReference ?? "—"}</dd></div>{proof.event && <><div><dt className="text-muted-foreground">{t("withdrawals.settlementProof.eventId")}</dt><dd className="break-all font-mono">{proof.event.id}</dd></div><div><dt className="text-muted-foreground">{t("withdrawals.settlementProof.eventStatus")}</dt><dd>{adminCodeLabel(t, proof.event.status)}</dd></div><div><dt className="text-muted-foreground">{t("withdrawals.settlementProof.amount")}</dt><dd>{formatAmount(proof.event.amountSen)}</dd></div><div><dt className="text-muted-foreground">{t("withdrawals.settlementProof.providerTime")}</dt><dd>{new Date(proof.event.providerOccurredAt).toLocaleString(adminDateLocale(locale))}</dd></div>{eventHash && <div><dt className="text-muted-foreground">{t("withdrawals.settlementProof.payloadHash")}</dt><dd className="font-mono">{eventHash}</dd></div>}</>}</dl>{proof.delivery?.needsReconciliation && <div role="alert" className="mt-3 rounded-lg border border-accent bg-accent/10 p-3 text-accent-foreground"><p className="font-semibold">{t("withdrawals.settlementProof.reconciliationTitle")}</p><p className="mt-1 text-xs">{t("withdrawals.settlementProof.reconciliationMessage")}</p></div>}<div className="mt-3"><p className="text-xs font-semibold">{t("withdrawals.settlementProof.ledgerTitle")}</p>{proof.ledger.length === 0 ? <p className="mt-1 text-xs text-muted-foreground">{t("withdrawals.settlementProof.noLedger")}</p> : <div className="mt-2 space-y-1">{proof.ledger.map((row) => <div key={row.id} className="flex justify-between gap-3 text-xs"><span>{adminCodeLabel(t, row.type)} · {adminCodeLabel(t, row.direction)}</span><span className="font-mono">{formatAmount(row.amountSen)}</span></div>)}</div>}</div><p className="mt-3 text-xs text-muted-foreground">{t("withdrawals.settlementProof.immutableNotice")}</p></section>;
}

const DETAIL_READ_TIMEOUT_MS = 8_000;
const ADMIN_ACTION_TIMEOUT_MS = 20_000;

export function WithdrawalReviewDetail({ withdrawalId }: { withdrawalId: string }) {
  const { t, i18n } = useTranslation("admin");
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const { showFeedback } = useActionFeedback();
  const [detail, setDetail] = useState<WithdrawalReviewDetailData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [actionOutcomeUnknown, setActionOutcomeUnknown] = useState(false);
  const [selectedDecision, setSelectedDecision] = useState<WithdrawalAvailableAction | null>(null);
  const [reason, setReason] = useState("");
  const [reasonCategory, setReasonCategory] = useState("");
  const [reconcileOutcome, setReconcileOutcome] = useState<ReconcileOutcome>("unlock");
  const [pendingConfirmation, setPendingConfirmation] = useState<PendingConfirmation | null>(null);
  const [assistantReview, setAssistantReview] = useState<AssistantReview | null>(null);
  const [reviewingReason, setReviewingReason] = useState(false);
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const [notifyingSetup, setNotifyingSetup] = useState(false);
  const [notifySetupSent, setNotifySetupSent] = useState(false);

  const snapshot = useRef<string | null>(null);
  const isActiveRef = useRef(true);
  const detailEpochRef = useRef(0);
  const actionInFlightRef = useRef(false);
  const reviewReasonInFlightRef = useRef(false);
  const notifySetupInFlightRef = useRef(false);

  useEffect(() => {
    isActiveRef.current = true;
    return () => {
      isActiveRef.current = false;
    };
  }, []);

  const loadDetail = useCallback(async (silent = false, signal?: AbortSignal, preserveUnknownState = false) => {
    const requestEpoch = ++detailEpochRef.current;
    if (!silent) setLoading(true);
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), DETAIL_READ_TIMEOUT_MS);
    const onExternalAbort = () => controller.abort();
    signal?.addEventListener("abort", onExternalAbort);
    try {
      const response = await fetch(`/api/admin/withdrawals/${withdrawalId}`, { cache: "no-store", signal: controller.signal });
      const body = await response.json().catch(() => ({})) as { data?: WithdrawalReviewDetailData; error?: { message?: string } };
      if (!isActiveRef.current || requestEpoch !== detailEpochRef.current) return;
      if (response.status === 401 || response.status === 403) { setDetail(null); setPendingConfirmation(null); throw Object.assign(new Error(t("reviewRefresh.denied")), { status: response.status }); }
      if (!response.ok || !body.data) throw new Error(body.error?.message ?? t("withdrawals.errors.loadReviewDetails"));
      const version = JSON.stringify([body.data.authorizationVersion, body.data.status, body.data.availableActions]);
      if (signal && snapshot.current && snapshot.current !== version) setPendingConfirmation(null);
      snapshot.current = version;
      setDetail({ ...body.data, reviewSourcesStatus: body.data.reviewSourcesStatus ?? "unavailable", reviewSources: body.data.reviewSources ?? { rewardSources: [], affiliateSources: [], walletTransactions: [], fraudFlags: [] }, payoutFailure: body.data.payoutFailure ?? { provider: null, eventId: null, code: null, message: null, category: null, occurredAt: null, retryable: null }, settlementProof: body.data.settlementProof ?? null, availableActions: body.data.availableActions ?? [] });
      if (!preserveUnknownState) {
        setActionOutcomeUnknown(false);
        setError("");
      }
    } catch (loadError) {
      if (!isActiveRef.current || requestEpoch !== detailEpochRef.current) return;
      if (!preserveUnknownState) {
        setError(loadError instanceof Error ? loadError.message : t("withdrawals.errors.loadReviewDetails"));
      }
      if (signal) throw loadError;
    } finally {
      signal?.removeEventListener("abort", onExternalAbort);
      window.clearTimeout(timeout);
      if (!silent && isActiveRef.current && requestEpoch === detailEpochRef.current) setLoading(false);
    }
  }, [t, withdrawalId]);

  useEffect(() => { void Promise.resolve().then(() => loadDetail()); }, [loadDetail]);
  const reviewRefresh = useVisibleReviewRefresh({
    enabled: detail != null && !["paid", "rejected", "completed"].includes(detail.status),
    intervalMs: detail && ["approved", "processing"].includes(detail.status) ? 2_000 : 30_000,
    onRefresh: (signal) => loadDetail(true, signal, true),
  });

  const displayStatus = (value: string | null | undefined) => value ? ENUM_VALUE_KEYS[value] ? t(ENUM_VALUE_KEYS[value]) : adminCodeLabel(t, value) : t("withdrawals.status.notAssessed");
  const decisionLabel = (action: WithdrawalAvailableAction) => t(DECISION_COPY[action].labelKey);
  const decisionReason = (action: WalletReasonAction, category: string) => t(DECISION_REASON_COPY[action][category] ?? "withdrawals.reasons.other");

  async function handleNotifyPayoutSetup() {
    if (notifyingSetup || notifySetupInFlightRef.current || notifySetupSent || !detail || detail.status !== "approved") return;
    notifySetupInFlightRef.current = true;
    setNotifyingSetup(true);
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), DETAIL_READ_TIMEOUT_MS);
    try {
      const response = await fetch(`/api/admin/withdrawals/${withdrawalId}/notify-payout-setup`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        signal: controller.signal,
      });
      const body = await response.json().catch(() => ({})) as { error?: { code?: string; message?: string } };
      if (!isActiveRef.current) return;
      if (!response.ok) {
        const message = response.status === 429 || body.error?.code === "NOTIFICATION_COOLDOWN"
          ? t("withdrawals.payoutFailure.notifyUserCooldown")
          : body.error?.message ?? t("withdrawals.payoutFailure.notifyUserFailed");
        showFeedback("error", message);
        return;
      }
      setNotifySetupSent(true);
      showFeedback("success", t("withdrawals.payoutFailure.notifyUserSent"));
    } catch {
      if (isActiveRef.current) showFeedback("error", t("withdrawals.payoutFailure.notifyUserFailed"));
    } finally {
      window.clearTimeout(timeout);
      notifySetupInFlightRef.current = false;
      if (isActiveRef.current) setNotifyingSetup(false);
    }
  }

  function chooseDecision(action: WithdrawalAvailableAction) {
    if (actionOutcomeUnknown) return;
    setSelectedDecision(action);
    setReason("");
    setReasonCategory("");
    setReconcileOutcome(detail?.status === "approved" && detail.payoutExecution.locked ? "unlock" : "paid");
    setPendingConfirmation(null);
    setAssistantReview(null);
    setError("");
  }

  async function continueToConfirmation() {
    if (!selectedDecision || !reasonCategory || reason.trim().length < 10) {
      setError(t("withdrawals.errors.minimumNote"));
      return;
    }
    const walletAction = toWalletReasonAction(selectedDecision);
    if (!isWalletReasonCategory(walletAction, reasonCategory)) {
      setError(t("withdrawals.errors.matchDecisionReason"));
      return;
    }
    const trimmedReason = reason.trim();
    if (selectedDecision !== "reject") {
      setPendingConfirmation({
        action: selectedDecision,
        reasonCategory,
        reason: trimmedReason,
        ...(selectedDecision === "reconcile-payout" ? { outcome: effectiveReconcileOutcome } : {}),
      });
      return;
    }

    if (reviewReasonInFlightRef.current || reviewingReason) return;
    reviewReasonInFlightRef.current = true;
    setReviewingReason(true);
    setAssistantReview(null);
    setError("");
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), ADMIN_ACTION_TIMEOUT_MS);
    try {
      const response = await fetch(`/api/admin/withdrawals/${withdrawalId}/review-reason`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({ reasonCategory, reason: trimmedReason }),
      });
      const body = await response.json().catch(() => ({})) as { data?: AssistantReview; error?: { message?: string } };
      if (!isActiveRef.current) return;
      if (!response.ok || !body.data) throw new Error(body.error?.message ?? t("withdrawals.errors.actionFailed"));
      setAssistantReview(body.data);
      if (body.data.verdict === "clear") {
        setPendingConfirmation({
          action: "reject",
          reasonCategory,
          reason: trimmedReason,
          moderationCredential: body.data.moderationCredential,
          advisoryAccepted: false,
        });
      }
    } catch (reviewError) {
      if (isActiveRef.current) setError(reviewError instanceof Error ? reviewError.message : t("withdrawals.errors.actionFailed"));
    } finally {
      window.clearTimeout(timeout);
      reviewReasonInFlightRef.current = false;
      if (isActiveRef.current) setReviewingReason(false);
    }
  }

  function continueAfterAdvisory() {
    if (!assistantReview || assistantReview.verdict !== "advisory" || selectedDecision !== "reject") return;
    setPendingConfirmation({
      action: "reject",
      reasonCategory,
      reason: reason.trim(),
      moderationCredential: assistantReview.moderationCredential,
      advisoryAccepted: true,
    });
  }

  async function confirmAction(proofId?: string | null) {
    if (actionOutcomeUnknown || actionInFlightRef.current || !pendingConfirmation || !detail?.availableActions.includes(pendingConfirmation.action)) return;
    const { action: nextAction, reason: pendingReason, reasonCategory: pendingCategory } = pendingConfirmation;
    actionInFlightRef.current = true;
    let actionOutcomeMayBeUnknown = nextAction === "approve" || nextAction === "retry-payout" || nextAction === "reconcile-payout";
    setLoading(true);
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), ADMIN_ACTION_TIMEOUT_MS);
    try {
      const response = await fetch(`/api/admin/withdrawals/${withdrawalId}/${nextAction}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          ...(nextAction === "approve" || nextAction === "retry-payout"
            ? { note: pendingReason, reasonCategory: pendingCategory }
            : nextAction === "reconcile-payout"
            ? { outcome: pendingConfirmation.outcome ?? "unlock", note: pendingReason, reasonCategory: pendingCategory }
            : nextAction === "reject"
            ? { reason: pendingReason, reasonCategory: pendingCategory, moderationCredential: pendingConfirmation.moderationCredential, advisoryAccepted: pendingConfirmation.advisoryAccepted ?? false }
            : { reason: pendingReason, reasonCategory: pendingCategory }),
          ...(proofId ? { proofId } : {}),
        }),
      });
      const body = await response.json().catch(() => ({})) as { error?: { code?: string; message?: string; retryable?: boolean } };
      if (!isActiveRef.current) return;
      const isPayoutAction = nextAction === "approve" || nextAction === "retry-payout";
      const isDeterministicPayoutError = isPayoutAction
        && (response.status === 422 || body.error?.retryable === true);
      const isUnknownOutcomeError = (isPayoutAction || nextAction === "reconcile-payout")
        && !isDeterministicPayoutError
        && (response.status >= 500 || (response.status === 409 && body.error?.retryable === false));
      actionOutcomeMayBeUnknown = !isDeterministicPayoutError && (response.ok || isUnknownOutcomeError || response.status >= 500);
      if (isDeterministicPayoutError) {
        setSelectedDecision(null);
        setReason("");
        setReasonCategory("");
        setPendingConfirmation(null);
        setAssistantReview(null);
        await loadDetail(true);
        if (isActiveRef.current) setError(body.error?.message ?? t("withdrawals.errors.actionFailed"));
        return;
      }
      if (isUnknownOutcomeError) {
        throw new Error(body.error?.message ?? t("withdrawals.errors.actionOutcomeUnknown"));
      }
      if (response.status === 409) await loadDetail(true);
      if (!response.ok) throw new Error(body.error?.message ?? t("withdrawals.errors.actionFailed"));
      showFeedback("success", nextAction === "fraud-override" ? t("withdrawals.feedback.riskOverrideRecorded") : t("withdrawals.feedback.actionCompleted"));
      setSelectedDecision(null); setReason(""); setReasonCategory(""); setPendingConfirmation(null); setAssistantReview(null);
      await loadDetail(true);
    } catch (actionError) {
      if (!isActiveRef.current) return;
      if (actionOutcomeMayBeUnknown) {
        setActionOutcomeUnknown(true);
        setPendingConfirmation(null);
        setError(t("withdrawals.errors.actionOutcomeUnknown"));
        try { await loadDetail(true, undefined, true); } catch { /* Keep the duplicate-action guard until the user can verify status. */ }
      } else {
        setError(actionError instanceof Error ? actionError.message : t("withdrawals.errors.actionFailed"));
      }
    } finally {
      window.clearTimeout(timeout);
      actionInFlightRef.current = false;
      if (isActiveRef.current) setLoading(false);
    }
  }

  if (loading && !detail) return <div className="rounded-2xl border border-border bg-card p-8 text-sm text-muted-foreground">{t("withdrawals.loading")}</div>;
  if (!detail) return <div role="alert" className="rounded-2xl border border-destructive/20 bg-destructive/5 p-5 text-sm text-destructive"><p>{error || t("withdrawals.errors.loadReviewDetails")}</p><Button className="mt-4" variant="outline" onClick={() => void loadDetail()}>{t("withdrawals.detail.retry")}</Button></div>;

  const hasReviewEvidence = detail.reviewSources.rewardSources.length > 0 || detail.reviewSources.affiliateSources.length > 0 || detail.reviewSources.walletTransactions.length > 0 || detail.reviewSources.fraudFlags.length > 0;
  const activeReasonAction = selectedDecision ? toWalletReasonAction(selectedDecision) : null;
  const canUnlockReconcile = detail.status === "approved" && detail.payoutExecution.locked;
  const effectiveReconcileOutcome: ReconcileOutcome = reconcileOutcome === "unlock" && !canUnlockReconcile ? "paid" : reconcileOutcome;

  return <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
      <div className="col-span-full flex flex-wrap items-center gap-3 py-2 text-xs text-muted-foreground"><Button type="button" size="sm" variant="outline" onClick={reviewRefresh.refresh}>{t("actions.refresh")}</Button><ReviewRefreshStatus refresh={reviewRefresh} /></div>
    <div className="space-y-4">
      <section className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2"><div className="min-w-0 rounded-xl border border-border bg-card p-3"><p className="text-xs text-muted-foreground">{t("withdrawals.detail.amount")}</p><p className="font-mono font-bold">{formatMYRFromSen(detail.amountSen)}</p></div><div className="min-w-0 rounded-xl border border-border bg-card p-3"><p className="text-xs text-muted-foreground">{t("withdrawals.detail.status")}</p><StatusBadge status={detail.status} /></div><div className="min-w-0 rounded-xl border border-border bg-card p-3"><p className="text-xs text-muted-foreground">{t("withdrawals.detail.appKyc")}</p><p className="break-words">{displayStatus(detail.customer.kycStatus)}</p></div><div className="min-w-0 rounded-xl border border-border bg-card p-3"><p className="text-xs text-muted-foreground">{t("withdrawals.detail.risk")}</p><p className={`break-words ${detail.riskLevel === "high" ? "font-semibold text-red-600 dark:text-red-300" : ""}`}>{displayStatus(detail.riskLevel)}{detail.riskOverridden ? ` · ${t("withdrawals.detail.overridden")}` : ""}</p></div></section>
      {actionOutcomeUnknown && <div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200"><p>{t("withdrawals.errors.actionOutcomeUnknown")}</p><Button className="mt-3" size="sm" variant="outline" onClick={() => void loadDetail(true)}>{t("withdrawals.detail.retry")}</Button></div>}
      <section className="rounded-xl border border-border bg-card p-4 text-sm"><h2 className="font-semibold">{t("withdrawals.readiness.title")}</h2><div className="mt-3 grid gap-2 sm:grid-cols-2">{[
        { key: "appKyc", label: t("withdrawals.detail.appKyc"), value: displayStatus(detail.customer.kycStatus), ready: detail.customer.kycStatus === "approved" },
        { key: "walletEvidence", label: t("withdrawals.readiness.walletEvidence"), value: detail.reviewSourcesStatus === "unavailable" ? t("withdrawals.readiness.unavailable") : hasReviewEvidence ? t("withdrawals.readiness.available") : t("withdrawals.readiness.noRelatedTransactions"), ready: detail.reviewSourcesStatus === "ready" },
        { key: "payoutDestination", label: t("withdrawals.readiness.payoutDestination"), value: detail.destinationLabel, ready: Boolean(detail.destinationLabel) },
        { key: "approvalProgress", label: t("withdrawals.table.approvalProgress"), value: detail.requiresDualApproval ? t("withdrawals.table.dualApprovals", { count: Math.min(detail.approvalCount, 2) }) : t("withdrawals.readiness.singleApproval"), ready: !detail.requiresDualApproval || detail.approvalCount >= 2 },
      ].map((check) => <div key={check.key} className="flex items-start gap-2 rounded-lg bg-muted/40 px-3 py-2.5"><span className={check.ready ? "text-emerald-600 dark:text-emerald-300" : "text-amber-600 dark:text-amber-300"}>{check.ready ? <CheckCircle2 size={15} /> : <AlertTriangle size={15} />}</span><div><p className="text-xs font-semibold">{check.label}</p><p className="text-[11px] text-muted-foreground">{check.value}</p></div></div>)}</div></section>
      <section className="rounded-xl border border-border bg-card p-4 text-sm"><h2 className="font-semibold">{t("withdrawals.balances.title")}</h2><div className="mt-2 grid gap-1 sm:grid-cols-2"><p>{t("common:format.label", { text: t("withdrawals.balances.topUp") })} {formatMYRFromSen(detail.wallet.topupSen)}</p><p>{t("common:format.label", { text: t("withdrawals.balances.earnings") })} {formatMYRFromSen(detail.wallet.earningsSen)}</p><p>{t("common:format.label", { text: t("withdrawals.balances.pendingRewards") })} {formatMYRFromSen(detail.wallet.pendingEarningsSen)}</p><p>{t("common:format.label", { text: t("withdrawals.balances.reserved") })} {formatMYRFromSen(detail.wallet.reservedSen)}</p><p>{t("common:format.label", { text: t("withdrawals.balances.withdrawn") })} {formatMYRFromSen(detail.wallet.withdrawnSen)}</p><p>{t("common:format.label", { text: t("withdrawals.readiness.payoutDestination") })} {detail.destinationLabel}</p></div></section>
      {detail.settlementProof && <SettlementProofSection proof={detail.settlementProof} locale={locale} formatAmount={formatMYRFromSen} />}
      {detail.reviewSourcesStatus === "unavailable" && <div role="alert" className="rounded-xl border border-amber-300 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 p-4 text-sm text-amber-950 dark:text-amber-200"><p className="font-semibold">{t("withdrawals.evidence.unavailable")}</p><p>{t("withdrawals.evidence.retrySources")}</p><Button className="mt-3" size="sm" variant="outline" onClick={() => void loadDetail(true)}>{t("withdrawals.detail.retry")}</Button></div>}
      <ReviewLedgerSection title={t("withdrawals.evidence.rewardSources")} rows={detail.reviewSources.rewardSources} emptyMessage={t("withdrawals.evidence.noRewardTransactions")} locale={locale} displayEnum={displayStatus} formatAmount={formatMYRFromSen} />
      <ReviewLedgerSection title={t("withdrawals.evidence.affiliateSources")} rows={detail.reviewSources.affiliateSources} emptyMessage={t("withdrawals.evidence.noAffiliateTransactions")} locale={locale} displayEnum={displayStatus} formatAmount={formatMYRFromSen} />
      <ReviewLedgerSection title={t("withdrawals.evidence.walletTransactions")} rows={detail.reviewSources.walletTransactions} emptyMessage={t("withdrawals.evidence.noWalletTransactions")} locale={locale} displayEnum={displayStatus} formatAmount={formatMYRFromSen} />
      <section className="rounded-xl border border-border bg-card p-4 text-sm"><h2 className="font-semibold">{t("withdrawals.evidence.fraudFlags")}</h2>{detail.reviewSources.fraudFlags.length === 0 ? <p className="mt-2 text-xs text-muted-foreground">{t("withdrawals.evidence.noFraudFlags")}</p> : <ul className="mt-2 list-disc space-y-1 pl-5">{detail.reviewSources.fraudFlags.map((flag, index) => <li key={index}>{typeof flag === "string" ? flag : JSON.stringify(flag)}</li>)}</ul>}</section>
    </div>

    <aside className="space-y-4">
      <section className="min-w-0 rounded-xl border border-border bg-card p-4 text-sm"><h2 className="break-words font-semibold">{detail.customer.displayName}</h2><p className="mt-1 break-all text-muted-foreground">{detail.customer.email}</p><dl className="mt-3 space-y-2 border-t border-border pt-3"><div><dt className="text-xs text-muted-foreground">{t("withdrawals.detail.profileName")}</dt><dd className="break-words">{detail.customer.displayName}</dd></div><div><dt className="text-xs text-muted-foreground">{t("withdrawals.detail.verifiedKycName")}</dt><dd className="break-words">{detail.customer.kycVerifiedName ?? t("withdrawals.detail.verifiedKycNameUnavailable")}</dd></div></dl>{detail.customerReason && <div className="mt-3 rounded-lg bg-amber-50 dark:bg-amber-500/10 p-3"><p className="font-semibold">{t("withdrawals.customerReason.title")}</p><p className="break-words">{detail.customerReason}</p></div>}</section>
      {(detail.payoutFailure.code || detail.payoutFailure.message || detail.payoutFailure.category) && (() => {
        const showSetupAlertButton = detail.status === "approved" && isAccountSetupFailure(detail.payoutFailure);
        const nextActionKey = isAccountSetupFailure(detail.payoutFailure)
          ? "withdrawals.payoutFailure.nextAction.invalidDestination"
          : detail.payoutFailure.retryable === false
          ? "withdrawals.payoutFailure.nextAction.reconcile"
          : "withdrawals.payoutFailure.nextAction.retryable";
        return (
          <section role="alert" className="space-y-1.5 rounded-xl border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 p-4 text-sm">
            <h2 className="font-semibold">{t("withdrawals.payoutFailure.title")}</h2>
            <p>{t("common:format.label", { text: t("withdrawals.payoutFailure.provider") })} {detail.payoutFailure.provider ?? t("withdrawals.detail.unknown")}</p>
            <p>{t("common:format.label", { text: t("withdrawals.payoutFailure.code") })} {detail.payoutFailure.code ?? t("withdrawals.detail.notSupplied")}</p>
            <p>{t("common:format.label", { text: t("withdrawals.payoutFailure.reason") })} {detail.payoutFailure.message ?? t("withdrawals.payoutFailure.noProviderMessage")}</p>
            <div className="pt-1 text-xs text-muted-foreground">
              <p className="font-medium">{t("withdrawals.payoutFailure.recommendedNextAction")}</p>
              <p>{t(nextActionKey)}</p>
            </div>
            {showSetupAlertButton && (
              <div className="pt-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={notifyingSetup || notifySetupSent}
                  onClick={() => void handleNotifyPayoutSetup()}
                >
                  <BellRing size={14} aria-hidden="true" />
                  {notifySetupSent
                    ? t("withdrawals.payoutFailure.notifyUserSent")
                    : notifyingSetup
                    ? t("withdrawals.payoutFailure.notifyUserSending")
                    : t("withdrawals.payoutFailure.notifyUser")}
                </Button>
              </div>
            )}
          </section>
        );
      })()}
      <section className="rounded-xl border border-border bg-card p-4"><h2 className="font-semibold">{t("withdrawals.timeline.title")}</h2><p className="mt-1 text-xs text-muted-foreground">{t("withdrawals.timeline.currentCycle", { cycle: detail.approvalCycle })}</p>{detail.approvals.length === 0 ? <p className="mt-2 text-sm text-muted-foreground">{t("withdrawals.timeline.noDecisions")}</p> : detail.approvals.map((approval) => <div key={`${approval.actorId}-${approval.action}-${approval.createdAt}`} className="border-b py-2 text-sm last:border-0"><p>{approval.actorLabel} · {displayStatus(approval.action)}</p><p className="text-xs text-muted-foreground">{approval.approvalCycle === null ? t("withdrawals.timeline.legacyCycle") : t("withdrawals.timeline.approvalCycle", { cycle: approval.approvalCycle })} · {new Date(approval.createdAt).toLocaleString(adminDateLocale(locale))}{approval.note ? ` · ${approval.note}` : ""}</p></div>)}</section>
      {detail.availableActions.length > 0 && (
        <section className="rounded-xl border border-border bg-card p-4">
          <h2 className="font-semibold">{t("withdrawals.decision.title")}</h2>
          <p className="mt-1 text-xs text-muted-foreground">{t("withdrawals.decision.description")}</p>
          <div className="mt-3 grid gap-2">
            {detail.availableActions.map((decision) => (
              <Button key={decision} disabled={loading || actionOutcomeUnknown} variant={decision === "approve" || decision === "retry-payout" ? "default" : decision === "reject" ? "destructive" : "outline"} onClick={() => chooseDecision(decision)} aria-pressed={selectedDecision === decision}>
                {decisionLabel(decision)}
              </Button>
            ))}
          </div>
          {selectedDecision && activeReasonAction && (
            <div className="mt-4 border-t border-border pt-4">
              {selectedDecision === "reconcile-payout" && (
                <label className="mb-3 block text-sm">
                  <span className="font-medium">{t("withdrawals.decisions.reconcilePayout.outcomeLabel")}</span>
                  <select
                    value={effectiveReconcileOutcome}
                    onChange={(event) => {
                      setReconcileOutcome(event.target.value as ReconcileOutcome);
                      setPendingConfirmation(null);
                      setError("");
                    }}
                    className="mt-1 w-full rounded-xl border border-border bg-background p-3 text-sm"
                  >
                    {canUnlockReconcile && (
                      <option value="unlock">{t("withdrawals.decisions.reconcilePayout.outcomes.unlock")}</option>
                    )}
                    <option value="paid">{t("withdrawals.decisions.reconcilePayout.outcomes.paid")}</option>
                    <option value="failed">{t("withdrawals.decisions.reconcilePayout.outcomes.failed")}</option>
                  </select>
                </label>
              )}
              <label className="block text-sm">
                <span className="font-medium">{t("withdrawals.decision.reasonLabel")}</span>
                <select
                  value={reasonCategory}
                  onChange={(event) => { setReasonCategory(event.target.value); setPendingConfirmation(null); setAssistantReview(null); setError(""); }}
                  className="mt-1 w-full rounded-xl border border-border bg-background p-3 text-sm"
                >
                  <option value="">{t("withdrawals.decision.selectReason")}</option>
                  {WALLET_REASON_CATEGORIES[activeReasonAction].map((category) => (
                    <option key={category} value={category}>{decisionReason(activeReasonAction, category)}</option>
                  ))}
                </select>
              </label>
              <label className="mt-3 block text-sm">
                <span className="font-medium">{t("withdrawals.decision.adminNote")}</span>
                <textarea
                  value={reason}
                  onChange={(event) => { setReason(event.target.value); setPendingConfirmation(null); setAssistantReview(null); setError(""); }}
                  maxLength={500}
                  placeholder={t(DECISION_COPY[selectedDecision].placeholderKey)}
                  className="mt-1 min-h-24 w-full rounded-xl border border-border bg-background p-3 text-sm"
                />
              </label>
              <Button className="mt-3" onClick={() => void continueToConfirmation()} disabled={loading || reviewingReason || !reasonCategory || reason.trim().length < 10}>
                {reviewingReason ? t("withdrawals.assistant.reviewing") : t("withdrawals.decision.continueToConfirmation")}
              </Button>
              {assistantReview?.verdict === "advisory" && (
                <div role="status" className="mt-3 rounded-xl border border-amber-300 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 p-4 text-sm text-amber-950 dark:text-amber-200">
                  <p className="font-semibold">{t("withdrawals.assistant.title")}</p>
                  <p className="mt-1">{assistantReview.advisory?.message}</p>
                  <p className="mt-2 text-xs">{t("withdrawals.assistant.advisoryNotice")}</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button type="button" variant="outline" onClick={() => setAssistantReview(null)}>
                      {t("withdrawals.assistant.returnToEdit")}
                    </Button>
                    <Button type="button" onClick={continueAfterAdvisory}>
                      {t("withdrawals.assistant.continueAnyway")}
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      )}
      {error && <p role="alert" className="rounded-xl bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
      <p className="text-xs text-muted-foreground">{t("withdrawals.timeline.auditNote")}</p>
    </aside>

    <AdminConfirmDialog open={pendingConfirmation != null && detail.availableActions.includes(pendingConfirmation.action)} title={t("withdrawals.confirmation.title")} description={t(selectedDecision ? DECISION_COPY[selectedDecision].consequenceKey : "withdrawals.decision.description")} confirmLabel={t("withdrawals.confirmation.confirm")} confirmVariant={selectedDecision === "reject" ? "destructive" : "default"} busy={loading || passkeyBusy} onCancel={() => setPendingConfirmation(null)} onConfirm={() => void confirmAction()} confirmControl={pendingConfirmation && (pendingConfirmation.action === "approve" || pendingConfirmation.action === "retry-payout" || pendingConfirmation.action === "reconcile-payout" || pendingConfirmation.action === "fraud-override") ? <StaffStepUp request={{ operation: pendingConfirmation.action, withdrawalId, expectedVersion: detail.authorizationVersion, payload: (pendingConfirmation.action === "approve" || pendingConfirmation.action === "retry-payout") ? { note: pendingConfirmation.reason, reasonCategory: pendingConfirmation.reasonCategory } : pendingConfirmation.action === "reconcile-payout" ? { outcome: pendingConfirmation.outcome ?? "unlock", note: pendingConfirmation.reason, reasonCategory: pendingConfirmation.reasonCategory } : { reason: pendingConfirmation.reason, reasonCategory: pendingConfirmation.reasonCategory } }} disabled={loading} onBusyChange={setPasskeyBusy} onVerified={proofId => confirmAction(proofId)} /> : undefined} />
  </div>;
}
