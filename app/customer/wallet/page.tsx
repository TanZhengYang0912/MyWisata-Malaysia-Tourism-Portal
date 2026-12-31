"use client";

import { useTranslation } from "react-i18next";
import { useCallback, useEffect, useRef, useState, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  CheckCircle2, Building2, AlertCircle,
} from "lucide-react";
import { useAuth } from "@/components/providers/auth";
import {
  getMyActiveWithdrawals,
  getMyWithdrawalById,
} from "@/backend/domains/commerce";
import { Button } from "@/components/ui/button";
import { GuestAccountEmptyState } from "@/components/customer/guest-account-empty-state";
import { CustomerField, CustomerPageShell, CustomerPageTitle } from "@/components/customer/customer-page-shell";
import type { WithdrawalRequest } from "@/backend/core/types";
import { getWithdrawalDisplayGroups } from "@/lib/wallet/withdrawal-display";
import { isPayoutDestinationInCooldown, selectDefaultPayoutDestination, type PayoutDestination } from "@/lib/payouts/destinations";
import { shouldExposeStripePayoutSetup } from "@/lib/stripe/jit-visibility";
import { STRIPE_TOP_UP_MAXIMUM_RM, STRIPE_TOP_UP_MAXIMUM_SEN, STRIPE_TOP_UP_MINIMUM_RM } from "@/lib/stripe/top-up-limits";
import { useCustomerCapabilityGate } from "@/components/customer/use-customer-capability-gate";
import { CUSTOMER_CAPABILITY } from "@/lib/auth/customer-capabilities";
import { formatMYR, formatMYRNumber } from "@/lib/i18n/format";
import { toSen } from "@/lib/wallet/amounts";
import { WalletBalanceSummary, type WalletBuckets } from "@/components/customer/wallet/wallet-balance-summary";
import { PayoutReadiness, type CustomerConnectStatus } from "@/components/customer/wallet/payout-readiness";
import { WithdrawalHistory, WithdrawalList } from "@/components/customer/wallet/withdrawal-list";
import { CustomerTransactionHistory } from "@/components/customer/wallet/customer-transaction-history";
import type { CustomerWalletCapabilities } from "@/lib/wallet/customer-capabilities";
import { isSettlementPending, startSettlementPolling } from "@/lib/wallet/settlement-polling";
import { ApiErrorNotice } from "@/components/shared/api-error-notice";
import { isWalletTopUpPending, type WalletTopUpStatus } from "@/lib/wallet/topup-types";
import { requestErrorMessage } from "@/lib/request-error-message";


type ConnectStatus = CustomerConnectStatus;
type PayoutCapabilities = {
  bank_account: { enabled: boolean; provider: string };
  e_wallet: { enabled: boolean; provider: string | null };
};

const WALLET_READ_TIMEOUT_MS = 8_000;
const WITHDRAWAL_ACTION_TIMEOUT_MS = 15_000;
const WITHDRAWAL_RECONCILIATION_DELAYS_MS = [0, 1_500, 3_000] as const;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function walletSummaryEndpoint(destinationId: string) {
  return destinationId
    ? `/api/wallet/summary?destinationId=${encodeURIComponent(destinationId)}`
    : "/api/wallet/summary";
}

function readPendingWithdrawal(userId: string | undefined) {
  if (!userId || typeof window === "undefined") return null;
  try {
    const stored = sessionStorage.getItem(`my-lawatan:pending-withdrawal:${userId}`);
    if (!stored) return null;
    const parsed: unknown = JSON.parse(stored);
    if (typeof parsed !== "object" || parsed === null) return null;
    const pending = parsed as { requestId?: unknown; amountRm?: unknown; destinationId?: unknown };
    if (typeof pending.requestId !== "string" || !UUID_RE.test(pending.requestId)
        || typeof pending.amountRm !== "string" || toSen(pending.amountRm) === null
        || (pending.destinationId !== null
          && (typeof pending.destinationId !== "string" || !UUID_RE.test(pending.destinationId)))) return null;
    return {
      requestId: pending.requestId,
      amountRm: pending.amountRm,
      destinationId: pending.destinationId as string | null,
    };
  } catch {
    return null;
  }
}

function WalletContent() {
  const { t: tCustomer, i18n } = useTranslation("customer");
  const { currentUser, capabilities, loading: authLoading } = useAuth();
  const currentUserId = currentUser?.id;
  const isActiveRef = useRef(true);
  const gate = useCustomerCapabilityGate();
  const searchParams     = useSearchParams();
  const returnedTopUpOperationId = searchParams.get("operation");
  const onboardComplete  = searchParams.get("onboarding") === "complete";
  const onboardRefresh   = searchParams.get("onboarding") === "refresh";

  const [buckets, setBuckets]         = useState<WalletBuckets | null>(null);
  const [withdrawals, setWithdrawals] = useState<WithdrawalRequest[] | null>(null);
  const [historyRefreshKey, setHistoryRefreshKey] = useState(0);
  const [walletLoadError, setWalletLoadError] = useState("");
  const [connectStatus, setConnectStatus] = useState<ConnectStatus>("idle");
  const [readiness, setReadiness] = useState<CustomerWalletCapabilities | null>(null);
  const [minimumWithdrawalRm, setMinimumWithdrawalRm] = useState(50);
  const [dualApprovalThresholdRm, setDualApprovalThresholdRm] = useState(500);
  const pendingWithdrawalRequest = useRef<{ requestId: string; amountRm: string; destinationId: string | null } | null>(null);
  const withdrawalRequestInFlight = useRef(false);
  const [withdrawalOutcomePending, setWithdrawalOutcomePending] = useState(false);

  // Withdrawal form
  const [showWithdraw, setShowWithdraw]   = useState(false);
  const [withdrawSetupRequested, setWithdrawSetupRequested] = useState(false);
  const [withdrawAmount, setWithdrawAmount] = useState("");
  const [withdrawing, setWithdrawing]     = useState(false);
  const [confirmingWithdrawal, setConfirmingWithdrawal] = useState(false);
  const [withdrawError, setWithdrawError] = useState("");
  const [withdrawRequestId, setWithdrawRequestId] = useState<string | undefined>();
  const [withdrawalSubmitted, setWithdrawalSubmitted] = useState(false);
  const [destinations, setDestinations] = useState<PayoutDestination[]>([]);
  const destinationsRef = useRef<PayoutDestination[]>([]);
  const [selectedDestinationId, setSelectedDestinationId] = useState("");
  const selectedDestinationIdRef = useRef("");
  const walletSummaryEpoch = useRef(0);
  const [showAddTngDestination, setShowAddTngDestination] = useState(false);
  const [tngIdentity, setTngIdentity] = useState<{ maskedPhone: string } | null>(null);
  const [addingTngDestination, setAddingTngDestination] = useState(false);
  const [tngDestinationError, setTngDestinationError] = useState("");
  const [managingDestinationId, setManagingDestinationId] = useState<string | null>(null);
  const [destinationActionError, setDestinationActionError] = useState("");
  const [payoutCapabilities, setPayoutCapabilities] = useState<PayoutCapabilities>({
    bank_account: { enabled: true, provider: "stripe_connect" },
    e_wallet: { enabled: false, provider: "tng_direct_credit" },
  });

  // Top-up form
  const [showTopUp, setShowTopUp]     = useState(false);
  const [topUpAmount, setTopUpAmount] = useState("");
  const [toppingUp, setToppingUp]     = useState(false);
  const [topUpError, setTopUpError]   = useState("");
  const [topUpOperation, setTopUpOperation] = useState<WalletTopUpStatus | null>(null);
  const [checkingTopUp, setCheckingTopUp] = useState(false);
  const [cancellingTopUp, setCancellingTopUp] = useState(false);
  const topUpSubmitInFlight = useRef(false);
  const topUpPollInFlight = useRef(false);
  const queuedTopUpPollRef = useRef<{ operationId?: string; allowFallbackToActive?: boolean } | null>(null);
  const cancelTopUpInFlight = useRef(false);
  const onboardInFlight = useRef(false);
  const destinationActionInFlight = useRef(false);
  const topUpStateEpoch = useRef(0);
  const topUpPollingPaused = useRef(false);
  const [topUpPollCount, setTopUpPollCount] = useState(0);

  // Connect onboarding
  const [onboarding, setOnboarding] = useState(false);
  const [onboardError, setOnboardError] = useState("");
  const [onboardRequestId, setOnboardRequestId] = useState<string | undefined>();

  useEffect(() => {
    selectedDestinationIdRef.current = selectedDestinationId;
  }, [selectedDestinationId]);

  useEffect(() => {
    destinationsRef.current = destinations;
  }, [destinations]);

  useEffect(() => {
    isActiveRef.current = true;
    return () => {
      isActiveRef.current = false;
    };
  }, []);

  const displayGroups = getWithdrawalDisplayGroups(withdrawals ?? [], buckets?.earnings ?? 0);
  const { pending, pendingTotal, availableEarnings } = displayGroups;
  const walletReady = buckets !== null && withdrawals !== null;
  const resolvedAvailableEarnings = walletReady ? availableEarnings : 0;
  const returningFromOnboarding = onboardComplete || onboardRefresh;
  const showPayoutSetup = shouldExposeStripePayoutSetup({
    availableEarningsRm: resolvedAvailableEarnings,
    withdrawRequested: withdrawSetupRequested,
    returningFromOnboarding,
    minimumWithdrawalRm,
  });
  const usesStripeDestination = readiness?.destinationSummary?.type !== "e_wallet";
  const topUpMaximumAmountLabel = STRIPE_TOP_UP_MAXIMUM_RM.toLocaleString(
    i18n.language === "en" ? "en-MY" : i18n.language,
    { minimumFractionDigits: 2, maximumFractionDigits: 2 },
  );

  const refreshConnectStatus = useCallback(async (): Promise<ConnectStatus> => {
    if (!currentUser) return "idle";
    setConnectStatus("loading");
    setOnboardError("");
    setOnboardRequestId(undefined);
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), WALLET_READ_TIMEOUT_MS);
    try {
      const response = await fetch("/api/stripe/connect-status", {
        cache: "no-store",
        signal: controller.signal,
      });
      const body = await response.json() as {
        data?: {
          accountId: string | null;
          payoutsEnabled: boolean;
          payoutStatus: "unlinked" | "currently_due" | "pending_verification" | "payouts_enabled" | "past_due" | "restricted";
        };
        error?: { message?: string; requestId?: string } | string;
      };
      if (!isActiveRef.current) return "idle";
      if (!response.ok) {
        const message = typeof body.error === "string"
          ? body.error
          : body.error?.message ?? tCustomer("ui.wallet.verifyPayoutError");
        setOnboardError(message);
        setOnboardRequestId(typeof body.error === "object" ? body.error.requestId : undefined);
        setConnectStatus("status_error");
        return "status_error";
      }

      const data = body.data;
      const nextStatus: ConnectStatus = !data || !capabilities.withdrawal.allowed
        ? "kyc_required"
        : !data.accountId
        ? "unlinked"
        : data.payoutStatus;
      setConnectStatus(nextStatus);
      return nextStatus;
    } catch {
      if (!isActiveRef.current) return "idle";
      setOnboardError(tCustomer("ui.wallet.verifyPayoutError"));
      setConnectStatus("status_error");
      return "status_error";
    } finally {
      window.clearTimeout(timeout);
    }
  }, [capabilities.withdrawal.allowed, currentUser, tCustomer]);

  const refreshWalletSummary = useCallback(async (destinationId: string) => {
    const requestEpoch = ++walletSummaryEpoch.current;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), WALLET_READ_TIMEOUT_MS);
    try {
      const summaryResponse = await fetch(walletSummaryEndpoint(destinationId), {
        cache: "no-store",
        signal: controller.signal,
      });
      const body = await summaryResponse.json() as {
        data?: {
          topupSen: number;
          earningsSen: number;
          pendingEarningsSen: number;
          reservedEarningsSen: number;
          withdrawnEarningsSen: number;
          minimumWithdrawalSen: number;
          dualApprovalThresholdSen?: number;
        } & CustomerWalletCapabilities;
      };
      if (!summaryResponse.ok || !body.data) throw new Error("wallet_summary_unavailable");
      const summary = body.data;
      if (!isActiveRef.current || requestEpoch !== walletSummaryEpoch.current) return null;
      setMinimumWithdrawalRm(summary.minimumWithdrawalSen / 100);
      if (typeof summary.dualApprovalThresholdSen === "number" && Number.isFinite(summary.dualApprovalThresholdSen)) {
        setDualApprovalThresholdRm(summary.dualApprovalThresholdSen / 100);
      }
      setBuckets({
        topup: summary.topupSen / 100,
        earnings: summary.earningsSen / 100,
        pendingEarnings: summary.pendingEarningsSen / 100,
        reservedEarnings: summary.reservedEarningsSen / 100,
        withdrawnEarnings: summary.withdrawnEarningsSen / 100,
      });
      const nextReadiness = {
        canWithdraw: summary.canWithdraw,
        blockerCode: summary.blockerCode,
        nextAction: summary.nextAction,
        destinationSummary: summary.destinationSummary,
        lastProviderCheckAt: summary.lastProviderCheckAt,
      };
      setReadiness(nextReadiness);
      return nextReadiness;
    } finally {
      window.clearTimeout(timeout);
    }
  }, []);

  const refreshWalletState = useCallback(async (destinationId: string) => {
    if (!currentUser) return;
    setWalletLoadError("");
    const withdrawalsController = new AbortController();
    const withdrawalsTimeout = window.setTimeout(() => withdrawalsController.abort(), WALLET_READ_TIMEOUT_MS);
    const [summaryResult, withdrawalsResult] = await Promise.allSettled([
      refreshWalletSummary(destinationId),
      getMyActiveWithdrawals(currentUser.id, withdrawalsController.signal)
        .finally(() => window.clearTimeout(withdrawalsTimeout)),
    ]);
    if (!isActiveRef.current) return;
    if (withdrawalsResult.status === "fulfilled") setWithdrawals(withdrawalsResult.value);
    if (summaryResult.status === "rejected" || withdrawalsResult.status === "rejected") {
      setWalletLoadError(tCustomer("ui.wallet.walletLoadError"));
    }
    setHistoryRefreshKey((key) => key + 1);
  }, [currentUser, refreshWalletSummary, tCustomer]);

  const loadWallet = useCallback(async () => {
    if (!currentUser) return;
    setWalletLoadError("");
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), WALLET_READ_TIMEOUT_MS);
    try {
      const response = await fetch("/api/wallet/destinations", {
        cache: "no-store",
        signal: controller.signal,
      });
      const body = await response.json() as {
        data?: {
          destinations?: PayoutDestination[];
          capabilities?: PayoutCapabilities;
          tngIdentity?: { maskedPhone: string } | null;
        };
      };
      if (!response.ok || !body.data) throw new Error("wallet_destinations_unavailable");
      if (!isActiveRef.current) return;
      const nextDestinations = body.data.destinations ?? [];
      destinationsRef.current = nextDestinations;
      setDestinations(nextDestinations);
      setTngIdentity(body.data.tngIdentity ?? null);
      if (body.data.capabilities) setPayoutCapabilities(body.data.capabilities);
      const pendingDestinationId = pendingWithdrawalRequest.current?.destinationId;
      const nextDestinationId = pendingWithdrawalRequest.current
        ? (pendingDestinationId ?? "")
        : (selectDefaultPayoutDestination(nextDestinations)?.id ?? "");
      selectedDestinationIdRef.current = nextDestinationId;
      setSelectedDestinationId(nextDestinationId);
      await refreshWalletState(nextDestinationId);
    } catch {
      if (!isActiveRef.current) return;
      await refreshWalletState("");
      if (isActiveRef.current) setWalletLoadError(tCustomer("ui.wallet.walletLoadError"));
    } finally {
      window.clearTimeout(timeout);
    }
  }, [currentUser, refreshWalletState, tCustomer]);

  useEffect(() => {
    if (!currentUser) {
      // Clear account-specific state on sign-out so the next session cannot see stale wallet details.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setBuckets(null);
      setReadiness(null);
      setWithdrawals(null);
      setDestinations([]);
      setTngIdentity(null);
      setSelectedDestinationId("");
      setWalletLoadError("");
      return;
    }
    void loadWallet();
  }, [currentUser, loadWallet]);

  const saveTopUpOperation = useCallback((operation: WalletTopUpStatus | null) => {
    setTopUpOperation(operation);
    if (!currentUserId || typeof window === "undefined") return;
    const key = `my-lawatan:wallet-topup:${currentUserId}`;
    try {
      if (!operation || ["credited", "expired", "cancelled", "failed"].includes(operation.state)) {
        sessionStorage.removeItem(key);
        return;
      }
      sessionStorage.setItem(key, JSON.stringify({ operationId: operation.operationId, amountSen: operation.amountSen }));
    } catch { /* Server-side operation state remains authoritative when storage is unavailable. */ }
  }, [currentUserId]);

  const refreshTopUpOperation = useCallback(async (
    initialOperationId?: string,
    initialAllowFallbackToActive = false,
    queueIfBusy = false,
  ) => {
    if (!currentUserId) return;
    if (topUpPollInFlight.current) {
      if (queueIfBusy) {
        queuedTopUpPollRef.current = {
          operationId: initialOperationId,
          allowFallbackToActive: initialAllowFallbackToActive,
        };
      }
      return;
    }
    topUpPollInFlight.current = true;
    setCheckingTopUp(true);
    let currentOperationId = initialOperationId;
    let currentAllowFallback = initialAllowFallbackToActive;
    try {
      while (true) {
        const requestEpoch = topUpStateEpoch.current;
        const controller = new AbortController();
        const timeout = window.setTimeout(() => controller.abort(), WALLET_READ_TIMEOUT_MS);
        try {
          setTopUpPollCount((count) => count + 1);
          const endpoint = currentOperationId
            ? `/api/wallet/topups/${encodeURIComponent(currentOperationId)}`
            : "/api/wallet/topups/active";
          const response = await fetch(endpoint, { cache: "no-store", signal: controller.signal });
          if (isActiveRef.current && requestEpoch === topUpStateEpoch.current) {
            if (response.status === 404 && currentOperationId) {
              saveTopUpOperation(null);
              setTopUpError("");
              topUpPollingPaused.current = false;
              if (currentAllowFallback) {
                const fallbackController = new AbortController();
                const fallbackTimeout = window.setTimeout(() => fallbackController.abort(), WALLET_READ_TIMEOUT_MS);
                try {
                  const activeResponse = await fetch("/api/wallet/topups/active", {
                    cache: "no-store",
                    signal: fallbackController.signal,
                  });
                  if (isActiveRef.current && requestEpoch === topUpStateEpoch.current && activeResponse.ok) {
                    const activeBody = await activeResponse.json() as { operation?: WalletTopUpStatus | null };
                    saveTopUpOperation(activeBody.operation ?? null);
                  }
                } finally {
                  window.clearTimeout(fallbackTimeout);
                }
              }
            } else if (!response.ok) {
              topUpPollingPaused.current = true;
              setTopUpError(tCustomer("ui.wallet.walletTopUpUnavailable"));
            } else {
              const body = await response.json() as { operation?: WalletTopUpStatus | null } & Partial<WalletTopUpStatus>;
              if (isActiveRef.current && requestEpoch === topUpStateEpoch.current) {
                const operation = currentOperationId ? body as WalletTopUpStatus : body.operation ?? null;
                if (operation && operation.operationId) {
                  saveTopUpOperation(operation);
                  if (operation.state === "credited") {
                    void refreshWalletState(selectedDestinationIdRef.current);
                  }
                } else if (!currentOperationId) {
                  saveTopUpOperation(null);
                }
                setTopUpError("");
                topUpPollingPaused.current = false;
              }
            }
          }
        } catch {
          if (isActiveRef.current && requestEpoch === topUpStateEpoch.current) {
            topUpPollingPaused.current = true;
            setTopUpError(tCustomer("ui.wallet.walletTopUpCheckError"));
          }
        } finally {
          window.clearTimeout(timeout);
        }

        const queued = queuedTopUpPollRef.current;
        if (!queued || !isActiveRef.current) break;
        queuedTopUpPollRef.current = null;
        currentOperationId = queued.operationId;
        currentAllowFallback = Boolean(queued.allowFallbackToActive);
      }
    } finally {
      topUpPollInFlight.current = false;
      if (isActiveRef.current) setCheckingTopUp(false);
    }
  }, [currentUserId, refreshWalletState, saveTopUpOperation, tCustomer]);

  useEffect(() => {
    if (!currentUserId) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setTopUpOperation(null);
      setTopUpPollCount(0);
      return;
    }
    let operationId = returnedTopUpOperationId;
    if (!operationId) {
      try {
        const stored = sessionStorage.getItem(`my-lawatan:wallet-topup:${currentUserId}`);
        if (stored) {
          const parsed: unknown = JSON.parse(stored);
          if (typeof parsed === "object" && parsed !== null && "operationId" in parsed
              && typeof parsed.operationId === "string" && UUID_RE.test(parsed.operationId)) {
            operationId = parsed.operationId;
          }
        }
      } catch { /* Recover from the server's owner-scoped active operation below. */ }
    }
    void refreshTopUpOperation(operationId ?? undefined, Boolean(operationId));
  }, [currentUserId, refreshTopUpOperation, returnedTopUpOperationId]);

  useEffect(() => {
    const operation = topUpOperation;
    if (!operation || topUpPollingPaused.current || (operation.state !== "checking" && operation.state !== "paid_pending_credit") || topUpPollCount >= 8) return;
    const timeout = window.setTimeout(() => void refreshTopUpOperation(operation.operationId), 4_000);
    return () => window.clearTimeout(timeout);
  }, [refreshTopUpOperation, topUpOperation, topUpPollCount]);

  const withdrawalsRef = useRef<WithdrawalRequest[]>([]);
  const hasPendingSettlement = Boolean(withdrawals?.some((withdrawal) => isSettlementPending(withdrawal.status)));

  useEffect(() => {
    withdrawalsRef.current = withdrawals ?? [];
  }, [withdrawals]);

  useEffect(() => {
    if (!currentUser || !hasPendingSettlement) return;
    return startSettlementPolling({
      refresh: () => refreshWalletState(selectedDestinationIdRef.current),
      shouldContinue: () => withdrawalsRef.current.some((withdrawal) => isSettlementPending(withdrawal.status)),
    });
  }, [currentUser, hasPendingSettlement, refreshWalletState]);

  useEffect(() => {
    if (!currentUserId || typeof window === "undefined") return;
    const handlePageShow = (event: PageTransitionEvent) => {
      if (!event.persisted || !isActiveRef.current) return;
      topUpStateEpoch.current += 1;
      walletSummaryEpoch.current += 1;
      topUpSubmitInFlight.current = false;
      topUpPollInFlight.current = false;
      queuedTopUpPollRef.current = null;
      cancelTopUpInFlight.current = false;
      onboardInFlight.current = false;
      destinationActionInFlight.current = false;
      withdrawalRequestInFlight.current = false;
      topUpPollingPaused.current = false;
      setToppingUp(false);
      setOnboarding(false);
      setCancellingTopUp(false);
      setWithdrawing(false);
      setConfirmingWithdrawal(false);
      setAddingTngDestination(false);
      setManagingDestinationId(null);
      setTopUpPollCount(0);
      void refreshTopUpOperation();
      void loadWallet();
    };
    window.addEventListener("pageshow", handlePageShow);
    return () => window.removeEventListener("pageshow", handlePageShow);
  }, [currentUserId, loadWallet, refreshTopUpOperation]);

  useEffect(() => {
    if (!currentUser) return;
    if (!returningFromOnboarding && (!walletReady || resolvedAvailableEarnings < minimumWithdrawalRm)) return;
    // Refresh the external Stripe account state after onboarding or when the balance becomes eligible.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refreshConnectStatus();
  }, [currentUser, refreshConnectStatus, resolvedAvailableEarnings, returningFromOnboarding, walletReady, minimumWithdrawalRm]);

  async function handleConnectOnboard() {
    if (onboarding || onboardInFlight.current) return;
    if (!gate(CUSTOMER_CAPABILITY.WITHDRAWAL, "/customer/wallet")) return;
    onboardInFlight.current = true;
    setOnboarding(true);
    setOnboardError("");
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), WITHDRAWAL_ACTION_TIMEOUT_MS);
    try {
      const res  = await fetch("/api/stripe/connect-onboard", { method: "POST", signal: controller.signal });
      if (await gate.handleResponse(res, "/customer/wallet")) return;
      const data = await res.json();
      if (!isActiveRef.current) return;
      if (!res.ok) {
        const message = typeof data.error === "string"
          ? data.error
          : data.error?.message ?? tCustomer("ui.wallet.startStripeError");
        setOnboardError(message);
        setOnboardRequestId(typeof data.error === "object" && data.error ? data.error.requestId : undefined);
        setConnectStatus("status_error");
        return;
      }
      if (data.status === "verified") {
        await refreshConnectStatus();
        return;
      }
      if (data.status === "pending_verification" || data.status === "restricted") {
        setConnectStatus(data.status);
        return;
      }
      window.location.href = data.url;
    } catch {
      if (isActiveRef.current) setOnboardError(tCustomer("ui.wallet.startOnboardingError"));
    } finally {
      window.clearTimeout(timeout);
      onboardInFlight.current = false;
      if (isActiveRef.current) setOnboarding(false);
    }
  }

  async function openWithdraw() {
    if (!gate(CUSTOMER_CAPABILITY.WITHDRAWAL, "/customer/wallet")) return;
    setWithdrawalSubmitted(false);
    setShowTopUp(false);
    if (!pendingWithdrawalRequest.current) setWithdrawError("");
    setWithdrawSetupRequested(true);

    if (pendingWithdrawalRequest.current) {
      setShowWithdraw(true);
      return;
    }

    if (!walletReady || !readiness) {
      setWithdrawError(tCustomer("ui.wallet.earningsLoadingError"));
      setShowWithdraw(false);
      return;
    }

    if (!readiness.canWithdraw) {
      const canOpenDestinationSetup = readiness.nextAction === "add_payout_destination"
        || readiness.nextAction === "complete_payout_setup"
        || readiness.nextAction === "wait_destination_cooldown";
      if (canOpenDestinationSetup) setShowWithdraw(true);
      else setShowWithdraw(false);
      if (readiness.nextAction === "complete_payout_setup") await refreshConnectStatus();
      return;
    }

    setShowWithdraw((value) => !value);
  }

  async function handleAddTngDestination() {
    if (addingTngDestination || destinationActionInFlight.current || withdrawalOutcomePending) return;
    if (!gate(CUSTOMER_CAPABILITY.WITHDRAWAL, "/customer/wallet")) return;
    setTngDestinationError("");

    destinationActionInFlight.current = true;
    setAddingTngDestination(true);
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), WITHDRAWAL_ACTION_TIMEOUT_MS);
    try {
      const response = await fetch("/api/wallet/destinations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({ type: "e_wallet" }),
      });
      const body = await response.json() as {
        data?: { destination?: PayoutDestination };
        error?: { message?: string } | string;
      };
      if (!response.ok || !body.data?.destination) {
        const message = typeof body.error === "string"
          ? body.error
          : body.error?.message ?? tCustomer("ui.wallet.verifyTngDetailsError");
        throw new Error(message);
      }
      if (!isActiveRef.current) return;

      const destination = body.data.destination;
      const nextList = [destination, ...destinationsRef.current.filter((item) => item.id !== destination.id)];
      destinationsRef.current = nextList;
      setDestinations(nextList);
      selectedDestinationIdRef.current = destination.id;
      setSelectedDestinationId(destination.id);
      await refreshWalletSummary(destination.id);
      if (isActiveRef.current) setShowAddTngDestination(false);
    } catch (error) {
      if (isActiveRef.current) {
        setTngDestinationError(requestErrorMessage(error, tCustomer("ui.wallet.verifyTngError")));
      }
    } finally {
      window.clearTimeout(timeout);
      destinationActionInFlight.current = false;
      if (isActiveRef.current) setAddingTngDestination(false);
    }
  }

  async function handleSetDefaultDestination(destinationId: string) {
    if (managingDestinationId !== null || destinationActionInFlight.current) return;
    if (!gate(CUSTOMER_CAPABILITY.WITHDRAWAL, "/customer/wallet")) return;
    setDestinationActionError("");
    destinationActionInFlight.current = true;
    setManagingDestinationId(destinationId);
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), WITHDRAWAL_ACTION_TIMEOUT_MS);
    try {
      const response = await fetch("/api/wallet/destinations", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({ destinationId }),
      });
      const body = await response.json().catch(() => ({})) as {
        data?: { destination?: PayoutDestination };
        error?: { message?: string } | string;
      };
      if (!response.ok || !body.data?.destination) {
        const message = typeof body.error === "string"
          ? body.error
          : body.error?.message ?? tCustomer("ui.wallet.destinationActionFailed");
        throw new Error(message);
      }
      if (!isActiveRef.current) return;
      const updated = body.data.destination;
      const nextList = destinationsRef.current.map((item) => ({ ...item, isDefault: item.id === updated.id }));
      destinationsRef.current = nextList;
      setDestinations(nextList);
      selectedDestinationIdRef.current = updated.id;
      setSelectedDestinationId(updated.id);
      await refreshWalletSummary(updated.id);
    } catch (error) {
      if (isActiveRef.current) {
        setDestinationActionError(requestErrorMessage(error, tCustomer("ui.wallet.destinationActionFailed")));
      }
    } finally {
      window.clearTimeout(timeout);
      destinationActionInFlight.current = false;
      if (isActiveRef.current) setManagingDestinationId(null);
    }
  }

  async function handleRemoveDestination(destinationId: string) {
    if (managingDestinationId !== null || destinationActionInFlight.current) return;
    if (!gate(CUSTOMER_CAPABILITY.WITHDRAWAL, "/customer/wallet")) return;
    setDestinationActionError("");
    destinationActionInFlight.current = true;
    setManagingDestinationId(destinationId);
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), WITHDRAWAL_ACTION_TIMEOUT_MS);
    try {
      const response = await fetch(`/api/wallet/destinations?destinationId=${encodeURIComponent(destinationId)}`, {
        method: "DELETE",
        signal: controller.signal,
      });
      const body = await response.json().catch(() => ({})) as {
        error?: { message?: string } | string;
      };
      if (!response.ok) {
        const message = typeof body.error === "string"
          ? body.error
          : body.error?.message ?? tCustomer("ui.wallet.destinationActionFailed");
        throw new Error(message);
      }
      if (!isActiveRef.current) return;
      const nextList = destinationsRef.current.filter((item) => item.id !== destinationId);
      destinationsRef.current = nextList;
      setDestinations(nextList);
      const nextDefaultId = selectDefaultPayoutDestination(nextList)?.id ?? "";
      selectedDestinationIdRef.current = nextDefaultId;
      setSelectedDestinationId(nextDefaultId);
      await refreshWalletSummary(nextDefaultId);
    } catch (error) {
      if (isActiveRef.current) {
        setDestinationActionError(requestErrorMessage(error, tCustomer("ui.wallet.destinationActionFailed")));
      }
    } finally {
      window.clearTimeout(timeout);
      destinationActionInFlight.current = false;
      if (isActiveRef.current) setManagingDestinationId(null);
    }
  }

  async function handleSaveBankDestination() {
    if (managingDestinationId !== null || destinationActionInFlight.current) return;
    if (!gate(CUSTOMER_CAPABILITY.WITHDRAWAL, "/customer/wallet")) return;
    setDestinationActionError("");
    destinationActionInFlight.current = true;
    setManagingDestinationId("stripe_connect");
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), WITHDRAWAL_ACTION_TIMEOUT_MS);
    try {
      const response = await fetch("/api/wallet/destinations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({ type: "bank_account" }),
      });
      const body = await response.json().catch(() => ({})) as {
        data?: { destination?: PayoutDestination };
        error?: { message?: string } | string;
      };
      if (!response.ok || !body.data?.destination) {
        const message = typeof body.error === "string"
          ? body.error
          : body.error?.message ?? tCustomer("ui.wallet.destinationActionFailed");
        throw new Error(message);
      }
      if (!isActiveRef.current) return;
      const saved = body.data.destination;
      const nextList = [saved, ...destinationsRef.current.filter((item) => item.id !== saved.id)];
      destinationsRef.current = nextList;
      setDestinations(nextList);
      selectedDestinationIdRef.current = saved.id;
      setSelectedDestinationId(saved.id);
      await refreshWalletSummary(saved.id);
    } catch (error) {
      if (isActiveRef.current) {
        setDestinationActionError(requestErrorMessage(error, tCustomer("ui.wallet.destinationActionFailed")));
      }
    } finally {
      window.clearTimeout(timeout);
      destinationActionInFlight.current = false;
      if (isActiveRef.current) setManagingDestinationId(null);
    }
  }

  const reconcileWithdrawalRequest = useCallback(async (requestId: string) => {
    if (!currentUserId) return false;

    for (const delayMs of WITHDRAWAL_RECONCILIATION_DELAYS_MS) {
      if (delayMs > 0) await new Promise((resolve) => window.setTimeout(resolve, delayMs));
      if (!isActiveRef.current) return false;

      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), WALLET_READ_TIMEOUT_MS);
      try {
        const accepted = await getMyWithdrawalById(currentUserId, requestId, controller.signal);
        if (!isActiveRef.current) return false;
        if (accepted) {
          setWithdrawals((current) => [accepted, ...(current ?? []).filter((item) => item.id !== accepted.id)]);
          setHistoryRefreshKey((key) => key + 1);
          return true;
        }
      } catch {
        // A later bounded read may still confirm whether the server accepted the request.
      } finally {
        window.clearTimeout(timeout);
      }
    }

    return false;
  }, [currentUserId]);

  const completeWithdrawalSubmission = useCallback(() => {
    try {
      const nextUrl = new URL(window.location.href);
      nextUrl.searchParams.delete("topup");
      window.history.replaceState(
        window.history.state,
        "",
        `${nextUrl.pathname}${nextUrl.search}${nextUrl.hash}`,
      );
    } catch {
      // Best-effort URL cleanup must not mask a committed withdrawal success.
    }
    setWithdrawalSubmitted(true);
    setShowWithdraw(false);
    setWithdrawAmount("");
    setWithdrawError("");
  }, []);

  const clearPendingWithdrawal = useCallback((userId: string) => {
    pendingWithdrawalRequest.current = null;
    setWithdrawalOutcomePending(false);
    try { sessionStorage.removeItem(`my-lawatan:pending-withdrawal:${userId}`); } catch { /* Best effort cleanup. */ }
  }, []);

  useEffect(() => {
    if (!currentUserId) return;
    const timeoutId = window.setTimeout(() => {
      const pending = readPendingWithdrawal(currentUserId);
      if (!pending || !isActiveRef.current) return;
      pendingWithdrawalRequest.current = pending;
      setWithdrawalOutcomePending(true);
      setWithdrawAmount(pending.amountRm);
      setSelectedDestinationId(pending.destinationId ?? "");
      setWithdrawError(tCustomer("ui.wallet.withdrawalOutcomeUnknown"));
      setConfirmingWithdrawal(true);
      void reconcileWithdrawalRequest(pending.requestId).then((accepted) => {
        if (!accepted || pendingWithdrawalRequest.current?.requestId !== pending.requestId) return;
        clearPendingWithdrawal(currentUserId);
        completeWithdrawalSubmission();
        void refreshWalletState(pending.destinationId ?? "");
      }).finally(() => {
        if (isActiveRef.current && pendingWithdrawalRequest.current?.requestId === pending.requestId) {
          setConfirmingWithdrawal(false);
        }
      });
    }, 0);
    return () => window.clearTimeout(timeoutId);
  }, [clearPendingWithdrawal, completeWithdrawalSubmission, currentUserId, reconcileWithdrawalRequest, refreshWalletState, tCustomer]);

  useEffect(() => {
    if (!currentUserId || typeof window === "undefined") return;
    const handleWithdrawalPageShow = (event: PageTransitionEvent) => {
      if (!event.persisted || !isActiveRef.current) return;
      const pending = pendingWithdrawalRequest.current ?? readPendingWithdrawal(currentUserId);
      if (!pending) return;
      pendingWithdrawalRequest.current = pending;
      setWithdrawalOutcomePending(true);
      setWithdrawAmount(pending.amountRm);
      setSelectedDestinationId(pending.destinationId ?? "");
      setWithdrawError(tCustomer("ui.wallet.withdrawalOutcomeUnknown"));
      setConfirmingWithdrawal(true);
      void reconcileWithdrawalRequest(pending.requestId).then((accepted) => {
        if (!accepted || pendingWithdrawalRequest.current?.requestId !== pending.requestId) return;
        clearPendingWithdrawal(currentUserId);
        completeWithdrawalSubmission();
        void refreshWalletState(pending.destinationId ?? "");
      }).finally(() => {
        if (isActiveRef.current && pendingWithdrawalRequest.current?.requestId === pending.requestId) {
          setConfirmingWithdrawal(false);
        }
      });
    };
    window.addEventListener("pageshow", handleWithdrawalPageShow);
    return () => window.removeEventListener("pageshow", handleWithdrawalPageShow);
  }, [clearPendingWithdrawal, completeWithdrawalSubmission, currentUserId, reconcileWithdrawalRequest, refreshWalletState, tCustomer]);

  async function handleWithdraw(e: React.FormEvent) {
    e.preventDefault();
    if (!currentUser || withdrawing || confirmingWithdrawal || withdrawalRequestInFlight.current || destinationActionInFlight.current || managingDestinationId !== null || addingTngDestination) return;
    const existingPending = pendingWithdrawalRequest.current;
    if (!existingPending && !gate(CUSTOMER_CAPABILITY.WITHDRAWAL, "/customer/wallet")) return;
    if (!existingPending && showAddTngDestination) return;
    setWithdrawError("");
    setWithdrawRequestId(undefined);
    if (!existingPending && !readiness?.canWithdraw) {
      setWithdrawError(tCustomer("ui.wallet.earningsLoadingError"));
      return;
    }
    if (!existingPending) {
      const amountSen = toSen(withdrawAmount);
      const availableSen = Math.round(availableEarnings * 100);
      const minimumSen = Math.round(minimumWithdrawalRm * 100);
      if (amountSen === null) { setWithdrawError(tCustomer("ui.wallet.validAmount")); return; }
      if (amountSen > availableSen) { setWithdrawError(tCustomer("ui.wallet.amountExceedsEarnings")); return; }
      if (amountSen < minimumSen) { setWithdrawError(tCustomer("ui.wallet.minimumWithdrawal", { amount: formatMYRNumber(minimumWithdrawalRm) })); return; }
    }
    withdrawalRequestInFlight.current = true;
    const requestId = existingPending?.requestId ?? crypto.randomUUID();
    const requestAmount = existingPending?.amountRm ?? withdrawAmount;
    const requestDestinationId = existingPending ? existingPending.destinationId : selectedDestinationId || null;
    const pendingRequest = { requestId, amountRm: requestAmount, destinationId: requestDestinationId };
    pendingWithdrawalRequest.current = pendingRequest;
    try { sessionStorage.setItem(`my-lawatan:pending-withdrawal:${currentUser.id}`, JSON.stringify(pendingRequest)); } catch { /* In-memory idempotency remains active for this page session. */ }
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), WITHDRAWAL_ACTION_TIMEOUT_MS);
    setConfirmingWithdrawal(false);
    setWithdrawing(true);
    try {
      const response = await fetch('/api/wallet/withdrawals', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({ requestId, amountRm: requestAmount, ...(requestDestinationId ? { destinationId: requestDestinationId } : {}) }),
      });
      if (await gate.handleResponse(response, "/customer/wallet")) {
        if (!existingPending) clearPendingWithdrawal(currentUser.id);
        return;
      }
      if (!response.ok) {
        if (response.status >= 500) {
          const apiRequestId = response.headers.get("x-request-id") ?? undefined;
          setConfirmingWithdrawal(true);
          const reconciled = await reconcileWithdrawalRequest(requestId);
          if (reconciled) {
            clearPendingWithdrawal(currentUser.id);
            completeWithdrawalSubmission();
            void refreshWalletState(requestDestinationId ?? "");
          } else if (isActiveRef.current) {
            setWithdrawalOutcomePending(true);
            setWithdrawError(tCustomer("ui.wallet.withdrawalOutcomeUnknown"));
            setWithdrawRequestId(apiRequestId);
          }
          return;
        }
        if (response.status === 409) {
          void refreshWalletState(requestDestinationId ?? "");
        }
        clearPendingWithdrawal(currentUser.id);
        const body = await response.json().catch(() => ({})) as { error?: { message?: string } | string };
        throw new Error(typeof body.error === 'string' ? body.error : body.error?.message ?? tCustomer("ui.wallet.submitWithdrawalError"));
      }
      clearPendingWithdrawal(currentUser.id);
      completeWithdrawalSubmission();
      void refreshWalletState(requestDestinationId ?? "");
    } catch (error) {
      if (error instanceof Error && (error.name === "AbortError" || error instanceof TypeError)) {
        setConfirmingWithdrawal(true);
        const reconciled = await reconcileWithdrawalRequest(requestId);
        if (reconciled) {
          clearPendingWithdrawal(currentUser.id);
          completeWithdrawalSubmission();
          void refreshWalletState(requestDestinationId ?? "");
        } else if (isActiveRef.current) {
          setWithdrawalOutcomePending(true);
          setWithdrawError(tCustomer("ui.wallet.withdrawalOutcomeUnknown"));
        }
        return;
      }
      setWithdrawError(requestErrorMessage(error, tCustomer("ui.wallet.submitError")));
    } finally {
      window.clearTimeout(timeout);
      withdrawalRequestInFlight.current = false;
      if (isActiveRef.current) {
        setWithdrawing(false);
        setConfirmingWithdrawal(false);
      }
    }
  }

  async function handleTopUp(e: React.FormEvent) {
    e.preventDefault();
    if (toppingUp || cancellingTopUp || topUpSubmitInFlight.current || cancelTopUpInFlight.current) return;
    if (!gate(CUSTOMER_CAPABILITY.WALLET_TOP_UP, "/customer/wallet")) return;
    setTopUpError("");
    const existingOperation = topUpOperation
      && (topUpOperation.state === "checking" || topUpOperation.state === "open")
      ? topUpOperation : null;
    const rawAmount = topUpAmount.trim();
    const amountSen = rawAmount ? toSen(rawAmount) : (existingOperation ? existingOperation.amountSen : null);
    if (amountSen === null) { setTopUpError(tCustomer("ui.wallet.validAmount")); return; }
    const minimumSen = Math.round(STRIPE_TOP_UP_MINIMUM_RM * 100);
    if (amountSen < minimumSen) { setTopUpError(tCustomer("ui.wallet.minimumTopUp", { amount: formatMYRNumber(STRIPE_TOP_UP_MINIMUM_RM) })); return; }
    if (amountSen > STRIPE_TOP_UP_MAXIMUM_SEN) { setTopUpError(tCustomer("ui.wallet.maximumTopUp", { amount: topUpMaximumAmountLabel })); return; }
    const amount = amountSen / 100;
    const requestEpoch = ++topUpStateEpoch.current;
    topUpPollingPaused.current = false;
    topUpSubmitInFlight.current = true;
    setToppingUp(true);
    setTopUpPollCount(0);
    const samePendingOperation = existingOperation && amountSen === existingOperation.amountSen;
    const operationId = samePendingOperation ? existingOperation.operationId : window.crypto.randomUUID();
    const pendingKey = `my-lawatan:wallet-topup:${currentUserId}`;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), WITHDRAWAL_ACTION_TIMEOUT_MS);
    try {
      const res  = await fetch("/api/stripe/create-checkout", {
        method:  "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body:    JSON.stringify({ amount_rm: amount, operation_id: operationId }),
      });
      if (await gate.handleResponse(res, "/customer/wallet")) return;
      const data = await res.json();
      if (!isActiveRef.current || requestEpoch !== topUpStateEpoch.current) return;
      if (!res.ok && res.status !== 202) {
        if (data.activeOperation) saveTopUpOperation(data.activeOperation as WalletTopUpStatus);
        setTopUpError(data.code === "WALLET_TOPUP_UNAVAILABLE"
          ? tCustomer("ui.wallet.walletTopUpUnavailable")
          : data.error ?? tCustomer("ui.wallet.topUpError"));
        return;
      }
      saveTopUpOperation(data as WalletTopUpStatus);
      if (data.state === "open" && typeof data.checkoutUrl === "string") window.location.href = data.checkoutUrl;
      else setTopUpError(tCustomer("ui.wallet.walletTopUpChecking"));
    } catch {
      if (!isActiveRef.current || requestEpoch !== topUpStateEpoch.current) return;
      try { sessionStorage.setItem(pendingKey, JSON.stringify({ operationId, amountSen })); } catch { /* Best effort local persistence. */ }
      setTopUpOperation({ state: "checking", operationId, amountSen });
      setTopUpError(tCustomer("ui.wallet.walletTopUpChecking"));
      void refreshTopUpOperation(operationId, false, true);
    } finally {
      window.clearTimeout(timeout);
      topUpSubmitInFlight.current = false;
      if (isActiveRef.current) setToppingUp(false);
    }
  }

  async function cancelTopUpOperation() {
    if (!topUpOperation || cancellingTopUp || cancelTopUpInFlight.current) return;
    const targetOperationId = topUpOperation.operationId;
    const requestEpoch = ++topUpStateEpoch.current;
    cancelTopUpInFlight.current = true;
    setCancellingTopUp(true);
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), WITHDRAWAL_ACTION_TIMEOUT_MS);
    try {
      const response = await fetch(`/api/wallet/topups/${encodeURIComponent(targetOperationId)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({ action: "cancel" }),
      });
      if (!response.ok) throw new Error("wallet_topup_cancel_unavailable");
      const updated = await response.json() as WalletTopUpStatus;
      if (!isActiveRef.current || requestEpoch !== topUpStateEpoch.current) return;
      saveTopUpOperation(updated);
      setTopUpError("");
      if (updated.state === "credited") {
        void refreshWalletState(selectedDestinationIdRef.current);
      } else if (updated.state === "checking" || updated.state === "paid_pending_credit") {
        topUpPollingPaused.current = false;
        setTopUpPollCount(0);
      }
    } catch {
      if (isActiveRef.current && requestEpoch === topUpStateEpoch.current) {
        setTopUpError(tCustomer("ui.wallet.walletTopUpCheckError"));
      }
    } finally {
      window.clearTimeout(timeout);
      cancelTopUpInFlight.current = false;
      if (isActiveRef.current) setCancellingTopUp(false);
    }
  }

  if (!authLoading && !currentUser) {
    return (
      <>
        <CustomerPageTitle eyebrow={tCustomer("accountGroups.paymentsVerification")} title={tCustomer("ui.wallet.title")} />
        <CustomerPageShell wide className="pt-0 sm:pt-0">
          <GuestAccountEmptyState title={tCustomer("ui.wallet.title")} description={tCustomer("ui.guest.accountHint")} nextPath="/customer/wallet" />
        </CustomerPageShell>
      </>
    );
  }

  return (
    <>
      <CustomerPageTitle
        eyebrow={tCustomer("accountGroups.paymentsVerification")}
        title={tCustomer("ui.wallet.title")}
      />

      <CustomerPageShell wide className="pt-0 sm:pt-0">

      {/* ── Banners ── */}
      {withdrawalSubmitted ? (
        <div className="mb-6 rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 px-4 py-3 flex items-center gap-3 text-emerald-800 dark:text-emerald-200 text-sm">
          <CheckCircle2 size={16} className="shrink-0" />
          <span>{tCustomer("ui.wallet.withdrawalSubmitted")}</span>
        </div>
      ) : topUpOperation?.state === "credited" && (
        <div className="mb-6 rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 px-4 py-3 flex items-center gap-3 text-emerald-800 dark:text-emerald-200 text-sm">
          <CheckCircle2 size={16} className="shrink-0" />
          <span>{tCustomer("ui.wallet.topupSuccess")}</span>
        </div>
      )}
      {onboardComplete && (
        <div className="mb-6 rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 px-4 py-3 flex items-center gap-3 text-emerald-800 dark:text-emerald-200 text-sm">
          <CheckCircle2 size={16} className="shrink-0" />
          <span>{tCustomer("ui.wallet.bankSetupSubmitted")}</span>
        </div>
      )}
      {onboardRefresh && (
        <div className="mb-6 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 px-4 py-3 flex items-center gap-3 text-amber-800 dark:text-amber-200 text-sm">
          <AlertCircle size={16} className="shrink-0" />
          <span>{tCustomer("ui.wallet.setupExpired")}</span>
        </div>
      )}
      {walletLoadError && (
        <div role="alert" className="mb-6 rounded-xl border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-200">
          <p>{walletLoadError}</p>
          <Button type="button" size="sm" variant="outline" className="mt-3" onClick={() => void loadWallet()}>
            {tCustomer("ui.wallet.retryWallet")}
          </Button>
        </div>
      )}

      <WalletBalanceSummary
        buckets={buckets}
        onTopUp={() => { if (!gate(CUSTOMER_CAPABILITY.WALLET_TOP_UP, "/customer/wallet")) return; setShowTopUp((value) => !value); setShowWithdraw(false); }}
        onWithdraw={() => void openWithdraw()}
        withdrawalsPaused={readiness?.withdrawalBlocked === "vendor_suspended"}
      />

      {!topUpOperation && topUpError && !showTopUp && (
        <div role="alert" className="mb-6 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
          {topUpError}
        </div>
      )}

      {topUpOperation && topUpOperation.state !== "credited" && (
        <div role="status" className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
          <span>{topUpError || (isWalletTopUpPending(topUpOperation)
            ? tCustomer("ui.wallet.walletTopUpChecking")
            : topUpOperation.state === "open"
              ? tCustomer("ui.wallet.walletTopUpOpen")
              : topUpOperation.state === "cancelled"
                ? tCustomer("ui.wallet.walletTopUpCancelled")
                : topUpOperation.state === "expired"
                  ? tCustomer("ui.wallet.walletTopUpExpired")
                  : tCustomer("ui.wallet.walletTopUpFailed"))}</span>
          <div className="flex gap-2">
            {topUpOperation.state === "open" && (
              <Button type="button" size="sm" onClick={() => { window.location.href = topUpOperation.checkoutUrl; }}>
                {tCustomer("ui.wallet.walletTopUpResume")}
              </Button>
            )}
            {isWalletTopUpPending(topUpOperation) && (
              <Button type="button" size="sm" variant="outline" disabled={checkingTopUp} onClick={() => void refreshTopUpOperation(topUpOperation.operationId)}>
                {tCustomer("ui.wallet.walletTopUpCheck")}
              </Button>
            )}
            {(topUpOperation.state === "open" || isWalletTopUpPending(topUpOperation)) && (
              <Button type="button" size="sm" variant="outline" disabled={cancellingTopUp} onClick={() => void cancelTopUpOperation()}>
                {tCustomer("ui.wallet.cancel")}
              </Button>
            )}
          </div>
        </div>
      )}

      {withdrawalOutcomePending && !showWithdraw && (
        <div role="status" className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
          <span>{confirmingWithdrawal ? tCustomer("ui.wallet.confirmingWithdrawal") : tCustomer("ui.wallet.withdrawalOutcomeUnknown")}</span>
          <Button type="button" size="sm" variant="outline" disabled={confirmingWithdrawal} onClick={() => setShowWithdraw(true)}>
            {tCustomer("ui.wallet.resumeWithdrawalCheck")}
          </Button>
        </div>
      )}

      {/* Stripe payout setup is intentionally hidden until a withdrawal-related JIT trigger. */}
      {showPayoutSetup && (!readiness?.canWithdraw || usesStripeDestination) && (
        <PayoutReadiness readiness={readiness} connectStatus={connectStatus} error={onboardError} requestId={onboardRequestId} busy={onboarding} onSetup={() => void handleConnectOnboard()} onRetry={() => void refreshConnectStatus()} />
      )}

      {/* ── Top-up form ── */}
      {showTopUp && (
        <form onSubmit={handleTopUp} className="rounded-2xl border border-border bg-card p-4 sm:p-6 space-y-4">
          <h2 className="font-bold text-foreground">{tCustomer("ui.wallet.topUpCard")}</h2>
          <CustomerField>
            <label htmlFor="customer-wallet-topup-amount" className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">{tCustomer("ui.wallet.amountRm")}</label>
            <input
              id="customer-wallet-topup-amount"
              type="number" min={STRIPE_TOP_UP_MINIMUM_RM} max={STRIPE_TOP_UP_MAXIMUM_RM} step="0.01" required
              value={topUpAmount}
              onChange={(e) => { setTopUpAmount(e.target.value); setTopUpError(""); }}
              onInvalid={(e) => {
                if (e.currentTarget.validity.rangeOverflow) {
                  setTopUpError(tCustomer("ui.wallet.maximumTopUp", { amount: topUpMaximumAmountLabel }));
                }
              }}
              placeholder={tCustomer("ui.wallet.amountPlaceholder")}
              className="w-full px-3 py-2.5 text-sm rounded-xl border border-border bg-background text-foreground outline-none focus:ring-2 focus:ring-primary/30"
            />
            <p className="text-xs text-muted-foreground">{tCustomer("ui.wallet.maximumTopUp", { amount: topUpMaximumAmountLabel })}</p>
          </CustomerField>
          <p className="text-xs text-muted-foreground">{tCustomer("ui.wallet.stripeRedirect")}</p>
          {topUpError && <p className="text-xs text-red-500">{topUpError}</p>}
          <div className="flex gap-2">
            <Button type="submit" disabled={toppingUp || cancellingTopUp} className="flex-1">
              {toppingUp ? tCustomer("ui.states.loading") : tCustomer("ui.wallet.continuePayment")}
            </Button>
            <Button type="button" variant="outline" onClick={() => setShowTopUp(false)}>{tCustomer("ui.wallet.cancel")}</Button>
          </div>
        </form>
      )}

      {/* ── Withdrawal form ── */}
      {showWithdraw && (
        <form onSubmit={handleWithdraw} className="rounded-2xl border border-border bg-card p-4 sm:p-6 space-y-4">
          <h2 className="font-bold text-foreground">{tCustomer("ui.wallet.requestWithdrawal")}</h2>

          {/* Earnings are already reduced by the submission RPC; reserved is shown separately. */}
          <div className="rounded-xl bg-muted/50 px-4 py-3 space-y-1 text-xs">
            <div className="flex justify-between text-muted-foreground">
              <span>{tCustomer("ui.wallet.earningsBalance")}</span>
              <span className="font-sans">{formatMYR(buckets?.earnings ?? 0)}</span>
            </div>
            {pendingTotal > 0 && (
              <div className="flex justify-between text-amber-600 dark:text-amber-300">
                <span>{tCustomer("ui.wallet.reservedRequests")}</span>
                <span className="font-sans">{formatMYR(pendingTotal)}</span>
              </div>
            )}
            <div className="flex justify-between font-semibold text-foreground border-t border-border pt-1 mt-1">
              <span>{tCustomer("ui.wallet.availableWithdraw")}</span>
              <span className="font-sans">{formatMYR(availableEarnings)}</span>
            </div>
          </div>

          <CustomerField>
            <label htmlFor="customer-wallet-withdrawal-amount" className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">{tCustomer("ui.wallet.amountRm")}</label>
            <input
              id="customer-wallet-withdrawal-amount"
              type="number" min={minimumWithdrawalRm} step="0.01" required disabled={withdrawalOutcomePending}
              value={withdrawAmount}
              onChange={(e) => setWithdrawAmount(e.target.value)}
              placeholder={tCustomer("ui.wallet.amountPlaceholder")}
              className="w-full px-3 py-2.5 text-sm rounded-xl border border-border bg-background text-foreground outline-none focus:ring-2 focus:ring-primary/30"
            />
            <button
              type="button"
              disabled={withdrawalOutcomePending || !walletReady || resolvedAvailableEarnings <= 0}
              onClick={() => setWithdrawAmount(resolvedAvailableEarnings.toFixed(2))}
              aria-label={`${tCustomer("ui.wallet.earningsBalance")}: ${formatMYR(resolvedAvailableEarnings)}`}
              className="mt-1.5 inline-flex items-center gap-1.5 rounded-lg px-1.5 py-0.5 text-xs text-muted-foreground transition hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span>{tCustomer("ui.wallet.earningsBalance")}:</span>
              <span className="font-semibold tabular-nums text-primary dark:text-foreground underline-offset-2 hover:underline">
                {formatMYR(resolvedAvailableEarnings)}
              </span>
            </button>
          </CustomerField>

          <div className="space-y-2">
            <label htmlFor="customer-wallet-withdrawal-destination" className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">{tCustomer("ui.wallet.destination")}</label>
            {destinations.length > 0 ? (
              <>
                <select
                  id="customer-wallet-withdrawal-destination"
                  value={selectedDestinationId}
                  disabled={withdrawalOutcomePending || managingDestinationId !== null}
                  onChange={(e) => {
                    const nextDestinationId = e.target.value;
                    selectedDestinationIdRef.current = nextDestinationId;
                    setSelectedDestinationId(nextDestinationId);
                    setDestinationActionError("");
                    setReadiness(null);
                    void refreshWalletSummary(nextDestinationId).then((nextReadiness) => {
                      if (nextReadiness?.nextAction === "complete_payout_setup") void refreshConnectStatus();
                    }).catch(() => {
                      if (isActiveRef.current) setWalletLoadError(tCustomer("ui.wallet.walletLoadError"));
                    });
                  }}
                  className="w-full px-3 py-2.5 text-sm rounded-xl border border-border bg-background text-foreground outline-none focus:ring-2 focus:ring-primary/30"
                >
                  {!selectedDestinationId && (
                    <option value="" disabled>{tCustomer("ui.wallet.selectDestinationPlaceholder")}</option>
                  )}
                  {destinations.map((destination) => {
                    const inCooldown = isPayoutDestinationInCooldown(destination);
                    const badges: string[] = [];
                    if (destination.isDefault && destination.status === "verified") badges.push(tCustomer("ui.wallet.defaultBadge"));
                    if (inCooldown) badges.push(tCustomer("ui.wallet.cooldownBadge"));
                    if (destination.status !== "verified") badges.push(tCustomer(`ui.wallet.destinationStatus.${destination.status}`));
                    return (
                      <option key={destination.id} value={destination.id} disabled={destination.status !== "verified"}>
                        {destination.displayLabel}{badges.length > 0 ? ` (${badges.join(" · ")})` : ""}
                      </option>
                    );
                  })}
                </select>
                {(() => {
                  const selectedDestination = destinations.find((item) => item.id === selectedDestinationId);
                  if (!selectedDestination) return null;
                  const inCooldown = isPayoutDestinationInCooldown(selectedDestination);
                  return (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      {selectedDestination.status === "verified" && !selectedDestination.isDefault && !inCooldown && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={withdrawalOutcomePending || managingDestinationId !== null}
                          onClick={() => void handleSetDefaultDestination(selectedDestination.id)}
                        >
                          {tCustomer("ui.wallet.setDefaultDestination")}
                        </Button>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={withdrawalOutcomePending || managingDestinationId !== null}
                        onClick={() => void handleRemoveDestination(selectedDestination.id)}
                      >
                        {tCustomer("ui.wallet.removeDestination")}
                      </Button>
                    </div>
                  );
                })()}
                {destinationActionError && <p role="alert" className="text-xs text-red-500">{destinationActionError}</p>}
              </>
            ) : (
              <div className="flex items-center gap-2 px-3 py-2.5 rounded-xl border border-border bg-muted/30 text-sm text-muted-foreground">
                <Building2 size={14} className="shrink-0" />
                {tCustomer("ui.wallet.stripeBankOnFile")}
              </div>
            )}
            <p className="text-xs text-muted-foreground">
              {payoutCapabilities.e_wallet.enabled
                ? tCustomer("ui.wallet.verifiedDestinationsHint")
                : tCustomer("ui.wallet.bankOnlyHint")}
            </p>
            {connectStatus === "payouts_enabled" && !destinations.some((item) => item.type === "bank_account" && item.status === "verified") && (
              <div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={withdrawalOutcomePending || managingDestinationId !== null}
                  onClick={() => void handleSaveBankDestination()}
                >
                  {tCustomer("ui.wallet.saveConnectedBank")}
                </Button>
              </div>
            )}
            {payoutCapabilities.e_wallet.enabled && (
              <div className="rounded-xl border border-border bg-muted/20 p-3">
                {!showAddTngDestination ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => { setShowAddTngDestination(true); setTngDestinationError(""); }}
                  >
                    {tCustomer("ui.wallet.addTng")}
                  </Button>
                ) : (
                  <div className="space-y-3">
                    {tngIdentity ? (
                      <div className="space-y-1">
                        <p className="text-sm font-semibold text-foreground">
                          {tCustomer("ui.wallet.verifiedTngPhone", { phone: tngIdentity.maskedPhone })}
                        </p>
                        <p className="text-xs text-muted-foreground">{tCustomer("ui.wallet.tngIdentityLocked")}</p>
                      </div>
                    ) : (
                      <div className="space-y-2">
                        <p className="text-xs text-muted-foreground">{tCustomer("ui.wallet.tngIdentityLocked")}</p>
                        <Button asChild type="button" size="sm" variant="outline">
                          <Link href="/customer/phone">{tCustomer("ui.wallet.verifyPhoneForTng")}</Link>
                        </Button>
                      </div>
                    )}
                    {tngDestinationError && <p id="tng-destination-error" role="alert" className="text-xs text-red-500">{tngDestinationError}</p>}
                    <div className="flex gap-2">
                      {tngIdentity && (
                        <Button type="button" size="sm" onClick={() => void handleAddTngDestination()} disabled={addingTngDestination}>
                          {addingTngDestination ? tCustomer("ui.wallet.verifying") : tCustomer("ui.wallet.verifySave")}
                        </Button>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => { setShowAddTngDestination(false); setTngDestinationError(""); }}
                        disabled={addingTngDestination}
                      >
                        {tCustomer("ui.wallet.cancel")}
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {(toSen(withdrawAmount) ?? 0) >= Math.round(dualApprovalThresholdRm * 100) && (
            <p className="text-xs text-amber-600 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 rounded-lg px-3 py-2">
              {tCustomer("ui.wallet.dualApprovalWarning")}
            </p>
          )}
          {confirmingWithdrawal && <p role="status" className="text-xs text-amber-700 dark:text-amber-200">{tCustomer("ui.wallet.confirmingWithdrawal")}</p>}
          {(withdrawError || withdrawalOutcomePending) && <ApiErrorNotice message={withdrawError || tCustomer("ui.wallet.withdrawalOutcomeUnknown")} requestId={withdrawRequestId} />}
          <div className="flex gap-2">
            <Button type="submit" disabled={withdrawing || confirmingWithdrawal || managingDestinationId !== null || addingTngDestination || withdrawAmount.trim() === "" || showAddTngDestination || (!withdrawalOutcomePending && (!walletReady || resolvedAvailableEarnings <= 0 || !readiness?.canWithdraw))} className="flex-1">
              {confirmingWithdrawal ? tCustomer("ui.wallet.confirmingWithdrawal") : withdrawing ? tCustomer("ui.states.submitting") : withdrawalOutcomePending ? tCustomer("ui.wallet.retrySameWithdrawal") : tCustomer("ui.wallet.submitRequest")}
            </Button>
            <Button type="button" variant="outline" onClick={() => setShowWithdraw(false)}>{tCustomer("ui.wallet.cancel")}</Button>
          </div>
        </form>
      )}

      <WithdrawalList pending={pending} />
      {currentUser && <WithdrawalHistory key={`withdrawal-history:${currentUser.id}:${historyRefreshKey}`} userId={currentUser.id} />}
      {currentUser && <CustomerTransactionHistory key={`transaction-history:${currentUser.id}`} userId={currentUser.id} refreshKey={historyRefreshKey} />}
      </CustomerPageShell>
    </>
  );
}

export default function WalletPage() {
  const { currentUser } = useAuth();
  return (
    <Suspense>
      <WalletContent key={currentUser?.id ?? "guest"} />
    </Suspense>
  );
}
