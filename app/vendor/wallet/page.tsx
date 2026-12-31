"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useTranslation } from "react-i18next";
import { BuildingsIcon } from "@solar-icons/react/linear/buildings";
import { CheckCircleIcon } from "@solar-icons/react/linear/check-circle";
import { ClockCircleIcon } from "@solar-icons/react/linear/clock-circle";
import { CloseCircleIcon } from "@solar-icons/react/linear/close-circle";
import { DangerCircleIcon } from "@solar-icons/react/linear/danger-circle";
import { InfoCircleIcon } from "@solar-icons/react/linear/info-circle";
import { RefreshIcon } from "@solar-icons/react/linear/refresh";
import { RoundArrowDownIcon } from "@solar-icons/react/linear/round-arrow-down";
import { WalletMoneyIcon } from "@solar-icons/react/linear/wallet-money";
import { useAuth } from "@/components/providers/auth";
import { useAuth as useVendorRoleAuth } from "@/hooks/use-auth";
import {
  getMyActiveWithdrawals,
  getMyWithdrawalById,
  getVendorWalletTransactionPage,
  getWalletBuckets,
  type WithdrawalHistoryCursor,
  type WithdrawalHistoryPage,
  type VendorWalletTransactionPage,
} from "@/backend/domains/commerce";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/shared/status-badge";
import { Pagination } from "@/components/shared/pagination";
import type { User, WalletTransaction, WithdrawalRequest } from "@/backend/core/types";
import { signedTransactionAmount, transactionTone, type TransactionFilter } from "@/lib/wallet/transaction-display";
import { walletSystemNoteKey } from "@/lib/wallet/system-note";
import { getWithdrawalDisplayGroups } from "@/lib/wallet/withdrawal-display";
import { isPayoutDestinationInCooldown, selectDefaultPayoutDestination } from "@/lib/payouts/destinations";
import { formatMYR, formatMYRNumber } from "@/lib/i18n/format";
import { VendorMobileRecordCard } from "@/components/vendor/mobile-record-card";
import { PayoutReadiness, type CustomerConnectStatus } from "@/components/customer/wallet/payout-readiness";
import type { CustomerWalletCapabilities } from "@/lib/wallet/customer-capabilities";
import { isSettlementPending, startSettlementPolling } from "@/lib/wallet/settlement-polling";
import { VendorSettlementPanel } from "@/components/vendor/vendor-settlement-panel";
import { VendorPageHeader } from "@/components/vendor/vendor-page-header";
import { UnderlineTabs, VendorSlideOver } from "@/components/vendor/vendor-primitives";
import { parseCustomerCapabilityError } from "@/lib/auth/customer-capability-error";
import { requestErrorMessage } from "@/lib/request-error-message";
import { toSen } from "@/lib/wallet/amounts";

const WALLET_READ_TIMEOUT_MS = 8_000;
const WALLET_ACTION_TIMEOUT_MS = 15_000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function readPendingVendorWithdrawal(userId: string) {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(`my-lawatan:pending-vendor-withdrawal:${userId}`);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return null;
    const candidate = parsed as { requestId?: unknown; amountRm?: unknown; destinationId?: unknown };
    if (typeof candidate.requestId !== "string" || !UUID_RE.test(candidate.requestId)) return null;
    if (typeof candidate.amountRm !== "string" || toSen(candidate.amountRm) === null) return null;
    const destinationId = typeof candidate.destinationId === "string" && UUID_RE.test(candidate.destinationId)
      ? candidate.destinationId
      : "";
    return {
      requestId: candidate.requestId,
      amountRm: candidate.amountRm,
      destinationId,
    };
  } catch {
    return null;
  }
}

function writePendingVendorWithdrawal(userId: string, value: { requestId: string; amountRm: string; destinationId: string } | null) {
  if (typeof window === "undefined") return;
  try {
    const key = `my-lawatan:pending-vendor-withdrawal:${userId}`;
    if (!value) window.sessionStorage.removeItem(key);
    else window.sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota failures; in-memory requestId remains active.
  }
}

async function reconcileVendorWithdrawal(userId: string, requestId: string) {
  for (const delayMs of [0, 1_500] as const) {
    if (delayMs > 0) await new Promise((resolve) => window.setTimeout(resolve, delayMs));
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 8_000);
    try {
      const found = await getMyWithdrawalById(userId, requestId, controller.signal);
      if (found) return found;
    } catch {
      // Keep retrying within the bounded schedule.
    } finally {
      window.clearTimeout(timer);
    }
  }
  return null;
}

const DEFAULT_MIN_WITHDRAWAL = 50;
const DEFAULT_DUAL_APPROVAL_THRESHOLD = 500;
const FILTERS: TransactionFilter[] = ["all", "earnings", "withdrawals"];

interface PayoutDestinationItem {
  id: string;
  type: "bank_account" | "e_wallet";
  provider: string;
  displayLabel: string;
  status: "verified" | "pending" | "disabled" | "failed";
  isDefault: boolean;
  cooldownUntil: string | null;
}

interface PayoutCapabilities {
  bank_account: { enabled: boolean; provider: string };
  e_wallet: { enabled: boolean; provider: string | null };
}

type HistoryFetchState = {
  key: string;
  page: WithdrawalHistoryPage | null;
  failed: boolean;
};

type TransactionFetchState = {
  key: string;
  page: VendorWalletTransactionPage | null;
  failed: boolean;
};

function walletSummaryEndpoint(destinationId: string) {
  return destinationId
    ? `/api/wallet/summary?destinationId=${encodeURIComponent(destinationId)}`
    : "/api/wallet/summary";
}

function createRequestId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function formatDate(value: string, locale: string) {
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric" }).format(new Date(value));
}

function transactionIcon(transaction: WalletTransaction) {
  if (transaction.direction === "credit") return <CheckCircleIcon size={18} className="shrink-0 text-emerald-600 dark:text-emerald-300" />;
  if (transaction.type === "withdrawal_reserve") return <ClockCircleIcon size={18} className="shrink-0 text-amber-600 dark:text-amber-300" />;
  return <CloseCircleIcon size={18} className="shrink-0 text-rose-600 dark:text-rose-300" />;
}

export default function VendorWalletPage() {
  const { currentUser } = useAuth();
  return <VendorWalletContent key={currentUser?.id ?? "guest"} currentUser={currentUser} />;
}

function VendorWalletContent({ currentUser }: { currentUser: User | null }) {
  const { t, i18n } = useTranslation("vendor");
  const locale = i18n.resolvedLanguage || i18n.language;
  const transactionTypeLabel = (type: WalletTransaction["type"]) => t(`ui.wallet.transactionType.${type}`);
  const noteLabel = (transaction: WalletTransaction) => {
    const systemKey = walletSystemNoteKey(transaction.note);
    return systemKey ? t(systemKey) : transaction.note || transactionTypeLabel(transaction.type);
  };
  const referenceLabel = (transaction: WalletTransaction) => transaction.orderId
    ? t('ui.wallet.orderReference', { id: transaction.orderReference ?? transaction.orderId.slice(0, 8).toUpperCase() })
    : transaction.withdrawalId
      ? t('ui.wallet.withdrawalReference', { id: transaction.withdrawalId.slice(0, 8).toUpperCase() })
      : t('ui.wallet.walletLedger');
  const { isEventVendor } = useVendorRoleAuth();
  const [wallet, setWallet] = useState({ topup: 0, earnings: 0, pendingEarnings: 0 });
  const [withdrawals, setWithdrawals] = useState<WithdrawalRequest[]>([]);
  const [destinations, setDestinations] = useState<PayoutDestinationItem[]>([]);
  const [payoutCapabilities, setPayoutCapabilities] = useState<PayoutCapabilities>({
    bank_account: { enabled: true, provider: "stripe_connect" },
    e_wallet: { enabled: false, provider: "tng_direct_credit" },
  });
  const [tngIdentity, setTngIdentity] = useState<{ maskedPhone: string } | null>(null);
  const [showAddTngDestination, setShowAddTngDestination] = useState(false);
  const [addingTngDestination, setAddingTngDestination] = useState(false);
  const [tngDestinationError, setTngDestinationError] = useState("");
  const [managingDestinationId, setManagingDestinationId] = useState<string | null>(null);
  const [destinationActionError, setDestinationActionError] = useState("");
  const [showModal, setShowModal] = useState(false);
  const [form, setForm] = useState({ amount: "", destinationId: "" });
  const [withdrawalRequestId, setWithdrawalRequestId] = useState<string>(() => createRequestId());
  const [submitting, setSubmitting] = useState(false);
  const [confirmingWithdrawal, setConfirmingWithdrawal] = useState(false);
  const [withdrawalOutcomePending, setWithdrawalOutcomePending] = useState(false);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [loading, setLoading] = useState(true);
  const [activeFilter, setActiveFilter] = useState<TransactionFilter>("all");
  const [refreshKey, setRefreshKey] = useState(0);
  const [historyCursors, setHistoryCursors] = useState<Array<WithdrawalHistoryCursor | null>>([null]);
  const [historyResult, setHistoryResult] = useState<HistoryFetchState | null>(null);
  const [historyTotal, setHistoryTotal] = useState<{ userId: string; count: number } | null>(null);
  const [transactionCursors, setTransactionCursors] = useState<Array<WithdrawalHistoryCursor | null>>([null]);
  const [transactionResult, setTransactionResult] = useState<TransactionFetchState | null>(null);
  const [transactionTotal, setTransactionTotal] = useState<{ userId: string; filter: TransactionFilter; count: number } | null>(null);
  const [transactionAttempt] = useState(0);
  const [historyAttempt, setHistoryAttempt] = useState(0);
  const [minWithdrawalRm, setMinWithdrawalRm] = useState(DEFAULT_MIN_WITHDRAWAL);
  const [dualApprovalThresholdRm, setDualApprovalThresholdRm] = useState(DEFAULT_DUAL_APPROVAL_THRESHOLD);
  const [readiness, setReadiness] = useState<CustomerWalletCapabilities | null>(null);
  const [connectStatus, setConnectStatus] = useState<CustomerConnectStatus>("idle");
  const [onboarding, setOnboarding] = useState(false);
  const [onboardError, setOnboardError] = useState("");
  const [onboardingBanner, setOnboardingBanner] = useState<"complete" | "refresh" | null>(null);
  const isActiveRef = useRef(true);
  const withdrawInFlightRef = useRef(false);
  const onboardInFlightRef = useRef(false);
  const destinationActionInFlightRef = useRef(false);
  const destinationsRef = useRef<PayoutDestinationItem[]>([]);
  const selectedDestinationIdRef = useRef("");
  const summaryEpochRef = useRef(0);
  const pendingWithdrawalRef = useRef<{ requestId: string; amountRm: string; destinationId: string } | null>(null);
  const withdrawalsRef = useRef<WithdrawalRequest[]>([]);

  const refreshWalletData = useCallback(() => {
    setTransactionCursors([null]);
    setTransactionTotal(null);
    setRefreshKey((value) => value + 1);
  }, []);

  function changeTransactionFilter(nextFilter: TransactionFilter) {
    setActiveFilter(nextFilter);
    setTransactionCursors([null]);
    setTransactionTotal(null);
  }

  useEffect(() => {
    withdrawalsRef.current = withdrawals;
  }, [withdrawals]);

  useEffect(() => {
    isActiveRef.current = true;
    return () => {
      isActiveRef.current = false;
    };
  }, []);

  useEffect(() => {
    destinationsRef.current = destinations;
  }, [destinations]);

  useEffect(() => {
    selectedDestinationIdRef.current = form.destinationId;
  }, [form.destinationId]);

  useEffect(() => {
    if (!currentUser || typeof window === "undefined") return;
    const handlePageShow = (event: PageTransitionEvent) => {
      if (!event.persisted || !isActiveRef.current) return;
      summaryEpochRef.current += 1;
      withdrawInFlightRef.current = false;
      onboardInFlightRef.current = false;
      destinationActionInFlightRef.current = false;
      setSubmitting(false);
      setConfirmingWithdrawal(false);
      setOnboarding(false);
      setAddingTngDestination(false);
      setManagingDestinationId(null);
      const pending = pendingWithdrawalRef.current ?? readPendingVendorWithdrawal(currentUser.id);
      if (pending) {
        pendingWithdrawalRef.current = pending;
        setWithdrawalOutcomePending(true);
        setForm((current) => ({
          ...current,
          amount: pending.amountRm ?? current.amount,
          destinationId: pending.destinationId ?? current.destinationId,
        }));
        setConfirmingWithdrawal(true);
        void reconcileVendorWithdrawal(currentUser.id, pending.requestId).then((accepted) => {
          if (!isActiveRef.current) return;
          if (accepted) {
            pendingWithdrawalRef.current = null;
            writePendingVendorWithdrawal(currentUser.id, null);
            setWithdrawalOutcomePending(false);
            setError("");
          }
          refreshWalletData();
        }).finally(() => {
          if (isActiveRef.current) setConfirmingWithdrawal(false);
        });
      }
      refreshWalletData();
    };
    window.addEventListener("pageshow", handlePageShow);
    return () => window.removeEventListener("pageshow", handlePageShow);
  }, [currentUser, refreshWalletData]);

  const refreshConnectStatus = useCallback(async (explicit = false): Promise<CustomerConnectStatus> => {
    if (!currentUser) return "idle";
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), WALLET_READ_TIMEOUT_MS);
    try {
      const response = await fetch("/api/stripe/connect-status", { cache: "no-store", signal: controller.signal });
      const body = await response.json().catch(() => ({})) as {
        data?: { accountId?: string | null; payoutStatus?: CustomerConnectStatus };
        error?: { message?: string };
      };
      if (!isActiveRef.current) return "idle";
      if (!response.ok) {
        if (explicit) {
          setOnboardError(body.error?.message ?? t("ui.wallet.startOnboardingError"));
          setConnectStatus("status_error");
          return "status_error";
        }
        return "idle";
      }
      const nextStatus: CustomerConnectStatus = !body.data
        ? "idle"
        : !body.data.accountId
        ? "unlinked"
        : (body.data.payoutStatus ?? "unlinked");
      setConnectStatus(nextStatus);
      setOnboardError("");
      return nextStatus;
    } catch {
      if (!isActiveRef.current) return "idle";
      if (explicit) {
        setOnboardError(t("ui.wallet.startOnboardingError"));
        setConnectStatus("status_error");
        return "status_error";
      }
      return "idle";
    } finally {
      window.clearTimeout(timer);
    }
  }, [currentUser, t]);

  useEffect(() => {
    if (typeof window === "undefined" || !window.location?.search) return;
    const param = new URLSearchParams(window.location.search).get("onboarding");
    if (param === "complete" || param === "refresh") {
      queueMicrotask(() => setOnboardingBanner(param));
    }
  }, []);

  const fetchSummaryForDestination = useCallback(async (destinationId: string) => {
    const requestEpoch = ++summaryEpochRef.current;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), WALLET_READ_TIMEOUT_MS);
    try {
      const response = await fetch(walletSummaryEndpoint(destinationId), { cache: "no-store", signal: controller.signal });
      if (!response.ok) return null;
      const body = await response.json().catch(() => ({})) as {
        data?: CustomerWalletCapabilities & {
          minimumWithdrawalSen?: number;
          dualApprovalThresholdSen?: number;
        };
      };
      if (!isActiveRef.current || requestEpoch !== summaryEpochRef.current) return null;
      return body.data ?? null;
    } finally {
      window.clearTimeout(timer);
    }
  }, []);

  const applySummary = useCallback((summary: (CustomerWalletCapabilities & { minimumWithdrawalSen?: number; dualApprovalThresholdSen?: number }) | null) => {
    if (!summary) return;
    if (typeof summary.minimumWithdrawalSen === "number" && Number.isFinite(summary.minimumWithdrawalSen)) {
      setMinWithdrawalRm(summary.minimumWithdrawalSen / 100);
    }
    if (typeof summary.dualApprovalThresholdSen === "number" && Number.isFinite(summary.dualApprovalThresholdSen)) {
      setDualApprovalThresholdRm(summary.dualApprovalThresholdSen / 100);
    }
    setReadiness(summary);
  }, []);

  useEffect(() => {
    if (!currentUser) return;
    let cancelled = false;

    const loadDestinations = async () => {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), WALLET_READ_TIMEOUT_MS);
      try {
        const response = await fetch("/api/wallet/destinations", { cache: "no-store", signal: controller.signal });
        const payload = await response.json().catch(() => ({})) as {
          data?: {
            destinations?: PayoutDestinationItem[];
            capabilities?: PayoutCapabilities;
            tngIdentity?: { maskedPhone: string } | null;
          };
          error?: { message?: string };
        };
        if (!response.ok) throw new Error(payload.error?.message || "Failed to load payout destinations");
        return {
          destinations: payload.data?.destinations ?? [],
          capabilities: payload.data?.capabilities,
          tngIdentity: payload.data?.tngIdentity ?? null,
        };
      } finally {
        window.clearTimeout(timer);
      }
    };

    const bucketController = new AbortController();
    const bucketTimer = window.setTimeout(() => bucketController.abort(), WALLET_READ_TIMEOUT_MS);
    const withdrawalsController = new AbortController();
    const activeWithdrawalsTimer = window.setTimeout(() => withdrawalsController.abort(), WALLET_READ_TIMEOUT_MS);
    Promise.allSettled([
      getWalletBuckets(currentUser.id, bucketController.signal).finally(() => window.clearTimeout(bucketTimer)),
      getMyActiveWithdrawals(currentUser.id, withdrawalsController.signal).finally(() => window.clearTimeout(activeWithdrawalsTimer)),
      loadDestinations(),
    ]).then(async ([walletResult, withdrawalsResult, destinationsResult]) => {
      if (cancelled) return;
      const failures: string[] = [];
      if (walletResult.status === "fulfilled") setWallet(walletResult.value);
      else failures.push(t('ui.wallet.balance'));
      if (withdrawalsResult.status === "fulfilled") setWithdrawals(withdrawalsResult.value);
      else failures.push(t('ui.wallet.withdrawals'));

      let nextDestinationId = "";
      if (destinationsResult.status === "fulfilled") {
        const list = destinationsResult.value.destinations;
        destinationsRef.current = list;
        setDestinations(list);
        if (destinationsResult.value.capabilities) setPayoutCapabilities(destinationsResult.value.capabilities);
        setTngIdentity(destinationsResult.value.tngIdentity);
        const preferred = selectDefaultPayoutDestination(list);
        const currentSelected = selectedDestinationIdRef.current && list.some((item) => item.id === selectedDestinationIdRef.current && item.status === "verified")
          ? selectedDestinationIdRef.current
          : (preferred?.id ?? "");
        nextDestinationId = currentSelected;
        selectedDestinationIdRef.current = currentSelected;
        setForm((current) => ({
          ...current,
          destinationId: currentSelected,
        }));
      } else {
        failures.push(t('ui.wallet.payoutDestination').toLowerCase());
      }

      const summary = await fetchSummaryForDestination(nextDestinationId).catch(() => null);
      if (cancelled) return;
      if (summary) {
        applySummary(summary);
        void refreshConnectStatus();
      } else {
        failures.push(t('ui.wallet.readiness', 'withdrawal readiness'));
        if (onboardingBanner) void refreshConnectStatus(true);
      }
      if (failures.length > 0) setLoadError(t('ui.wallet.loadFailed', { items: failures.join(t('ui.wallet.listJoiner')) }));
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });

    return () => { cancelled = true; };
  }, [applySummary, currentUser, fetchSummaryForDestination, onboardingBanner, refreshConnectStatus, refreshKey, t]);

  const historyCursor = historyCursors[historyCursors.length - 1];
  const historyCursorKey = historyCursor ? `${historyCursor.createdAt}:${historyCursor.id}` : "first";
  const historyRequestKey = `${currentUser?.id ?? "guest"}:${historyCursorKey}:${refreshKey}:${historyAttempt}`;
  const transactionCursor = transactionCursors[transactionCursors.length - 1];
  const transactionCursorKey = transactionCursor ? `${transactionCursor.createdAt}:${transactionCursor.id}` : "first";
  const transactionRequestKey = `${currentUser?.id ?? "guest"}:${activeFilter}:${transactionCursorKey}:${refreshKey}:${transactionAttempt}`;

  useEffect(() => {
    if (!currentUser) return;
    let active = true;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), WALLET_READ_TIMEOUT_MS);
    const params = new URLSearchParams({ pageSize: "25" });
    if (historyCursor) {
      params.set("beforeCreatedAt", historyCursor.createdAt);
      params.set("beforeId", historyCursor.id);
    }
    fetch(`/api/wallet/withdrawals/history?${params.toString()}`, {
      cache: "no-store",
      signal: controller.signal,
    }).then(async (response) => {
      const body = await response.json().catch(() => ({})) as { data?: WithdrawalHistoryPage };
      if (!active) return;
      if (!response.ok || !body.data) {
        setHistoryResult({ key: historyRequestKey, page: null, failed: true });
        return;
      }
      setHistoryResult({ key: historyRequestKey, page: body.data, failed: false });
      if (!historyCursor && typeof body.data.totalCount === "number") {
        setHistoryTotal({ userId: currentUser.id, count: body.data.totalCount });
      }
    }).catch(() => {
      if (active) setHistoryResult({ key: historyRequestKey, page: null, failed: true });
    }).finally(() => {
      window.clearTimeout(timer);
    });
    return () => {
      active = false;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [currentUser, historyCursor, historyRequestKey]);

  useEffect(() => {
    if (!currentUser) return;
    let active = true;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), WALLET_READ_TIMEOUT_MS);
    getVendorWalletTransactionPage(currentUser.id, activeFilter, transactionCursor, controller.signal).then((page) => {
      if (!active) return;
      setTransactionResult({ key: transactionRequestKey, page, failed: false });
      if (!transactionCursor && typeof page.totalCount === "number") {
        setTransactionTotal({ userId: currentUser.id, filter: activeFilter, count: page.totalCount });
      }
    }).catch(() => {
      if (active) setTransactionResult({ key: transactionRequestKey, page: null, failed: true });
    }).finally(() => {
      window.clearTimeout(timer);
    });
    return () => {
      active = false;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [activeFilter, currentUser, transactionAttempt, transactionCursor, transactionRequestKey]);

  const currentHistoryResult = historyResult?.key === historyRequestKey ? historyResult : null;
  const historyPage = currentHistoryResult?.page ?? null;
  const historyLoading = Boolean(currentUser) && currentHistoryResult === null;
  const pastWithdrawals = historyPage?.requests ?? [];
  const totalHistoryCount = historyTotal !== null && historyTotal.userId === currentUser?.id ? historyTotal.count : null;
  const totalHistoryPages = totalHistoryCount === null
    ? Math.max(1, historyCursors.length + (historyPage?.hasMore ? 1 : 0))
    : Math.max(1, Math.ceil(totalHistoryCount / 25));

  const currentTransactionResult = transactionResult?.key === transactionRequestKey ? transactionResult : null;
  const transactionPage = currentTransactionResult?.page ?? null;
  const transactionLoading = Boolean(currentUser) && currentTransactionResult === null;
  const transactions = transactionPage?.transactions ?? [];
  const totalTransactionCount = transactionTotal !== null
    && transactionTotal.userId === currentUser?.id
    && transactionTotal.filter === activeFilter
    ? transactionTotal.count
    : null;
  const totalTransactionPages = totalTransactionCount === null
    ? Math.max(1, transactionCursors.length + (transactionPage?.hasMore ? 1 : 0))
    : Math.max(1, Math.ceil(totalTransactionCount / 25));

  const hasPendingSettlement = withdrawals.some((withdrawal) => isSettlementPending(withdrawal.status));

  useEffect(() => {
    if (!currentUser || !hasPendingSettlement) return;
    return startSettlementPolling({
      refresh: async () => { refreshWalletData(); },
      shouldContinue: () => withdrawalsRef.current.some((withdrawal) => isSettlementPending(withdrawal.status)),
    });
  }, [currentUser, hasPendingSettlement, refreshWalletData]);

  const verifiedDestinations = useMemo(
    () => destinations.filter((item) => item.status === "verified"),
    [destinations],
  );
  const displayGroups = getWithdrawalDisplayGroups(withdrawals, wallet.earnings);
  const { pending, pendingTotal: pendingWithdrawalAmount, availableEarnings: available } = displayGroups;
  const totalEarnings = available + wallet.pendingEarnings + pendingWithdrawalAmount;
  const canUseStripeDefault = verifiedDestinations.length === 0 && connectStatus === "payouts_enabled";
  const hasUsablePayoutDestination = verifiedDestinations.some((item) => !isPayoutDestinationInCooldown(item)) || canUseStripeDefault;
  const withdrawalBlocked = readiness?.withdrawalBlocked === 'vendor_suspended';
  const canRequestWithdrawal = !withdrawalBlocked && (withdrawalOutcomePending || (available >= minWithdrawalRm && pending.length === 0 && readiness !== null && readiness.canWithdraw && hasUsablePayoutDestination));

  function openWithdrawModal() {
    const pendingStored = pendingWithdrawalRef.current ?? (currentUser ? readPendingVendorWithdrawal(currentUser.id) : null);
    if (pendingStored) {
      pendingWithdrawalRef.current = pendingStored;
      setWithdrawalRequestId(pendingStored.requestId);
      setWithdrawalOutcomePending(true);
      setError(t('ui.wallet.withdrawalOutcomeUnknown'));
      setForm((current) => ({
        amount: pendingStored.amountRm || current.amount,
        destinationId: pendingStored.destinationId || current.destinationId,
      }));
    } else {
      setError("");
      setWithdrawalOutcomePending(false);
      setWithdrawalRequestId(createRequestId());
    }
    setShowModal(true);
  }

  useEffect(() => {
    if (!currentUser) return;
    const pendingStored = readPendingVendorWithdrawal(currentUser.id);
    if (!pendingStored) return;
    pendingWithdrawalRef.current = pendingStored;
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      setWithdrawalRequestId(pendingStored.requestId);
      setWithdrawalOutcomePending(true);
      setConfirmingWithdrawal(true);
      setError(t('ui.wallet.withdrawalOutcomeUnknown'));
      setForm((current) => ({
        amount: pendingStored.amountRm || current.amount,
        destinationId: pendingStored.destinationId || current.destinationId,
      }));
    });
    void reconcileVendorWithdrawal(currentUser.id, pendingStored.requestId).then((accepted) => {
      if (!active) return;
      if (accepted) {
        pendingWithdrawalRef.current = null;
        writePendingVendorWithdrawal(currentUser.id, null);
        setWithdrawalOutcomePending(false);
        setError("");
        refreshWalletData();
      } else {
        setWithdrawalRequestId(pendingStored.requestId);
      }
    }).finally(() => {
      if (active) setConfirmingWithdrawal(false);
    });
    return () => { active = false; };
  }, [currentUser, refreshWalletData, t]);

  async function handleVendorConnectOnboard() {
    if (!currentUser || onboarding || onboardInFlightRef.current) return;
    onboardInFlightRef.current = true;
    setOnboarding(true);
    setOnboardError("");
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), WALLET_ACTION_TIMEOUT_MS);
    try {
      const response = await fetch("/api/stripe/connect-onboard", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({ returnPath: "/vendor/wallet" }),
      });
      const body = await response.json().catch(() => ({})) as {
        url?: string;
        status?: string;
        error?: string | { message?: string };
      };
      if (!isActiveRef.current) return;
      if (!response.ok) {
        // Capability refusals come back in English only; the panel already names the missing step.
        const message = parseCustomerCapabilityError(body)
          ? t("ui.wallet.startOnboardingError")
          : typeof body.error === "string"
            ? body.error
            : body.error?.message ?? t("ui.wallet.startOnboardingError");
        setOnboardError(message);
        return;
      }
      if (body.status === "verified") {
        await refreshConnectStatus(true);
        if (isActiveRef.current) refreshWalletData();
        return;
      }
      if (body.status === "pending_verification" || body.status === "restricted") {
        setConnectStatus(body.status);
        return;
      }
      if (body.url && typeof window !== "undefined" && window.location) {
        window.location.href = body.url;
      }
    } catch {
      if (isActiveRef.current) setOnboardError(t("ui.wallet.startOnboardingError"));
    } finally {
      window.clearTimeout(timer);
      onboardInFlightRef.current = false;
      if (isActiveRef.current) setOnboarding(false);
    }
  }

  async function handleAddTngDestination() {
    if (!currentUser || addingTngDestination || destinationActionInFlightRef.current) return;
    setTngDestinationError("");
    destinationActionInFlightRef.current = true;
    setAddingTngDestination(true);
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), WALLET_ACTION_TIMEOUT_MS);
    try {
      const response = await fetch("/api/wallet/destinations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({ type: "e_wallet" }),
      });
      const body = await response.json().catch(() => ({})) as {
        data?: { destination?: PayoutDestinationItem };
        error?: { message?: string } | string;
      };
      if (!response.ok || !body.data?.destination) {
        const message = typeof body.error === "string"
          ? body.error
          : body.error?.message ?? t("ui.wallet.verifyTngDetailsError");
        throw new Error(message);
      }
      if (!isActiveRef.current) return;
      const saved = body.data.destination;
      const nextList = [saved, ...destinationsRef.current.filter((item) => item.id !== saved.id)];
      destinationsRef.current = nextList;
      setDestinations(nextList);
      selectedDestinationIdRef.current = saved.id;
      setForm((current) => ({ ...current, destinationId: saved.id }));
      setShowAddTngDestination(false);
      const summary = await fetchSummaryForDestination(saved.id).catch(() => null);
      if (summary && isActiveRef.current) applySummary(summary);
    } catch (err) {
      if (isActiveRef.current) setTngDestinationError(requestErrorMessage(err, t("ui.wallet.verifyTngError")));
    } finally {
      window.clearTimeout(timer);
      destinationActionInFlightRef.current = false;
      if (isActiveRef.current) setAddingTngDestination(false);
    }
  }

  async function handleSaveBankDestination() {
    if (!currentUser || managingDestinationId !== null || destinationActionInFlightRef.current) return;
    setDestinationActionError("");
    destinationActionInFlightRef.current = true;
    setManagingDestinationId("stripe_connect");
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), WALLET_ACTION_TIMEOUT_MS);
    try {
      const response = await fetch("/api/wallet/destinations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({ type: "bank_account" }),
      });
      const body = await response.json().catch(() => ({})) as {
        data?: { destination?: PayoutDestinationItem };
        error?: { message?: string } | string;
      };
      if (!response.ok || !body.data?.destination) {
        const message = typeof body.error === "string"
          ? body.error
          : body.error?.message ?? t("ui.wallet.destinationActionFailed");
        throw new Error(message);
      }
      if (!isActiveRef.current) return;
      const saved = body.data.destination;
      const nextList = [saved, ...destinationsRef.current.filter((item) => item.id !== saved.id)];
      destinationsRef.current = nextList;
      setDestinations(nextList);
      selectedDestinationIdRef.current = saved.id;
      setForm((current) => ({ ...current, destinationId: saved.id }));
      const summary = await fetchSummaryForDestination(saved.id).catch(() => null);
      if (summary && isActiveRef.current) applySummary(summary);
    } catch (err) {
      if (isActiveRef.current) setDestinationActionError(requestErrorMessage(err, t("ui.wallet.destinationActionFailed")));
    } finally {
      window.clearTimeout(timer);
      destinationActionInFlightRef.current = false;
      if (isActiveRef.current) setManagingDestinationId(null);
    }
  }

  async function handleSetDefaultDestination(destinationId: string) {
    if (!currentUser || managingDestinationId !== null || destinationActionInFlightRef.current) return;
    setDestinationActionError("");
    destinationActionInFlightRef.current = true;
    setManagingDestinationId(destinationId);
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), WALLET_ACTION_TIMEOUT_MS);
    try {
      const response = await fetch("/api/wallet/destinations", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({ destinationId }),
      });
      const body = await response.json().catch(() => ({})) as {
        data?: { destination?: PayoutDestinationItem };
        error?: { message?: string } | string;
      };
      if (!response.ok || !body.data?.destination) {
        const message = typeof body.error === "string"
          ? body.error
          : body.error?.message ?? t("ui.wallet.destinationActionFailed");
        throw new Error(message);
      }
      if (!isActiveRef.current) return;
      const updated = body.data.destination;
      const nextList = destinationsRef.current.map((item) => ({ ...item, isDefault: item.id === updated.id }));
      destinationsRef.current = nextList;
      setDestinations(nextList);
      selectedDestinationIdRef.current = updated.id;
      setForm((current) => ({ ...current, destinationId: updated.id }));
      const summary = await fetchSummaryForDestination(updated.id).catch(() => null);
      if (summary && isActiveRef.current) applySummary(summary);
    } catch (err) {
      if (isActiveRef.current) setDestinationActionError(requestErrorMessage(err, t("ui.wallet.destinationActionFailed")));
    } finally {
      window.clearTimeout(timer);
      destinationActionInFlightRef.current = false;
      if (isActiveRef.current) setManagingDestinationId(null);
    }
  }

  async function handleRemoveDestination(destinationId: string) {
    if (!currentUser || managingDestinationId !== null || destinationActionInFlightRef.current) return;
    setDestinationActionError("");
    destinationActionInFlightRef.current = true;
    setManagingDestinationId(destinationId);
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), WALLET_ACTION_TIMEOUT_MS);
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
          : body.error?.message ?? t("ui.wallet.destinationActionFailed");
        throw new Error(message);
      }
      if (!isActiveRef.current) return;
      const nextList = destinationsRef.current.filter((item) => item.id !== destinationId);
      destinationsRef.current = nextList;
      setDestinations(nextList);
      const nextDefaultId = selectDefaultPayoutDestination(nextList)?.id ?? "";
      selectedDestinationIdRef.current = nextDefaultId;
      setForm((current) => ({ ...current, destinationId: nextDefaultId }));
      const summary = await fetchSummaryForDestination(nextDefaultId).catch(() => null);
      if (summary && isActiveRef.current) applySummary(summary);
    } catch (err) {
      if (isActiveRef.current) setDestinationActionError(requestErrorMessage(err, t("ui.wallet.destinationActionFailed")));
    } finally {
      window.clearTimeout(timer);
      destinationActionInFlightRef.current = false;
      if (isActiveRef.current) setManagingDestinationId(null);
    }
  }

  async function handleWithdraw(e: React.FormEvent) {
    e.preventDefault();
    if (!currentUser || submitting || confirmingWithdrawal || withdrawInFlightRef.current || destinationActionInFlightRef.current || managingDestinationId !== null || addingTngDestination) return;
    if (!withdrawalOutcomePending && showAddTngDestination) return;
    setError("");
    const parsedAmountSen = toSen(form.amount);
    const minWithdrawalSen = Math.round(minWithdrawalRm * 100);
    const availableSen = Math.round(available * 100);
    if (!withdrawalOutcomePending) {
      if (parsedAmountSen === null) {
        setError(t('ui.wallet.minimumError', { amount: formatMYRNumber(minWithdrawalRm) }));
        return;
      }
      if (parsedAmountSen < minWithdrawalSen) {
        setError(t('ui.wallet.minimumError', { amount: formatMYRNumber(minWithdrawalRm) }));
        return;
      }
      if (parsedAmountSen > availableSen) {
        setError(t('ui.wallet.insufficientBalance'));
        return;
      }
      if (verifiedDestinations.length > 0 && !form.destinationId) {
        setError(t('ui.wallet.payoutDestination'));
        return;
      }
      if (verifiedDestinations.length === 0 && !canUseStripeDefault) {
        setError(t('ui.wallet.payoutDestination'));
        return;
      }
    }
    const existingPending = pendingWithdrawalRef.current ?? readPendingVendorWithdrawal(currentUser.id);
    const requestId = withdrawalOutcomePending && existingPending ? existingPending.requestId : withdrawalRequestId;
    const destinationId = withdrawalOutcomePending && existingPending
      ? existingPending.destinationId
      : (verifiedDestinations.length > 0 ? form.destinationId : "");
    const amountRm = withdrawalOutcomePending && existingPending
      ? existingPending.amountRm
      : ((parsedAmountSen ?? 0) / 100).toFixed(2);
    const nextPending = { requestId, amountRm, destinationId };
    pendingWithdrawalRef.current = nextPending;
    withdrawInFlightRef.current = true;
    writePendingVendorWithdrawal(currentUser.id, nextPending);
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), WALLET_ACTION_TIMEOUT_MS);
    setSubmitting(true);
    try {
      const response = await fetch("/api/wallet/withdrawals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          requestId,
          amountRm,
          ...(destinationId ? { destinationId } : {}),
        }),
      });
      const payload = await response.json().catch(() => ({})) as { error?: { message?: string } };
      if (!isActiveRef.current) return;
      if (!response.ok) {
        if (response.status >= 500) {
          setConfirmingWithdrawal(true);
          const accepted = await reconcileVendorWithdrawal(currentUser.id, requestId);
          if (!isActiveRef.current) return;
          if (accepted) {
            pendingWithdrawalRef.current = null;
            writePendingVendorWithdrawal(currentUser.id, null);
            setWithdrawalOutcomePending(false);
            setShowModal(false);
            setForm((current) => ({ ...current, amount: "" }));
            setWithdrawalRequestId(createRequestId());
            refreshWalletData();
            return;
          }
          setWithdrawalOutcomePending(true);
          setError(t('ui.wallet.withdrawalOutcomeUnknown'));
          return;
        }
        if (response.status >= 400 && response.status < 500) {
          pendingWithdrawalRef.current = null;
          writePendingVendorWithdrawal(currentUser.id, null);
          setWithdrawalOutcomePending(false);
          setWithdrawalRequestId(createRequestId());
          if (response.status === 409) {
            refreshWalletData();
          }
        }
        setError(payload.error?.message || t('ui.wallet.submissionFailed'));
        return;
      }
      pendingWithdrawalRef.current = null;
      writePendingVendorWithdrawal(currentUser.id, null);
      setWithdrawalOutcomePending(false);
      setShowModal(false);
      setForm((current) => ({ ...current, amount: "" }));
      setWithdrawalRequestId(createRequestId());
      refreshWalletData();
    } catch (err) {
      if (err instanceof Error && (err.name === "AbortError" || err instanceof TypeError)) {
        if (isActiveRef.current) setConfirmingWithdrawal(true);
        const accepted = await reconcileVendorWithdrawal(currentUser.id, requestId);
        if (!isActiveRef.current) return;
        if (accepted) {
          pendingWithdrawalRef.current = null;
          writePendingVendorWithdrawal(currentUser.id, null);
          setWithdrawalOutcomePending(false);
          setShowModal(false);
          setForm((current) => ({ ...current, amount: "" }));
          setWithdrawalRequestId(createRequestId());
          refreshWalletData();
          return;
        }
        setWithdrawalOutcomePending(true);
        setError(t('ui.wallet.withdrawalOutcomeUnknown'));
        return;
      }
      if (isActiveRef.current) setError(t('ui.wallet.submissionFailed'));
    } finally {
      window.clearTimeout(timeout);
      withdrawInFlightRef.current = false;
      if (isActiveRef.current) {
        setConfirmingWithdrawal(false);
        setSubmitting(false);
      }
    }
  }

  const amountSen = form.amount.trim() === "" ? null : toSen(form.amount);
  const amountInvalidFormat = form.amount.trim() !== "" && amountSen === null;
  const amountExceedsBalance = amountSen !== null && amountSen > Math.round(available * 100);
  const amountBelowMin = amountSen !== null && amountSen < Math.round(minWithdrawalRm * 100);
  const withdrawalHelp = withdrawalBlocked ? t('ui.wallet.withdrawalsPaused') : pending.length > 0
    ? t('ui.wallet.activeUnderReview')
    : t('ui.wallet.minimumError', { amount: formatMYRNumber(minWithdrawalRm) });
  const refresh = () => { setLoadError(""); refreshWalletData(); };

  return (
    <div className="w-full space-y-8">
      <VendorPageHeader
        title={t('ui.wallet.title')}
        actions={<div className="flex flex-col items-end gap-1.5">
          <Button onClick={openWithdrawModal} disabled={!canRequestWithdrawal || loading} className="h-9 items-center justify-center gap-1.5 rounded-full px-3.5 text-xs font-semibold sm:min-h-10 sm:gap-2 sm:px-4 sm:text-sm">
            <RoundArrowDownIcon size={15} className="vp-ico-down" /> {t('ui.wallet.withdrawFunds')}
          </Button>
          {!loading && <p className={`text-right text-xs text-muted-foreground sm:block ${withdrawalBlocked ? '' : 'hidden'}`}>{withdrawalHelp}</p>}
        </div>}
      />

      {onboardingBanner === "complete" && (connectStatus === "pending_verification" || connectStatus === "payouts_enabled") && (
        <div role="status" className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-900 dark:text-emerald-200">
          {t("ui.wallet.onboardingComplete")}
        </div>
      )}
      {onboardingBanner === "refresh" && (
        <div role="status" className="rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-900 dark:text-amber-200">
          {t("ui.wallet.onboardingRefresh")}
        </div>
      )}

      {loadError && (
        <div role="alert" className="vp-sheet-up-in flex flex-col gap-3 rounded-2xl bg-rose-500/10 px-4 py-3 text-sm text-rose-800 sm:flex-row sm:items-center sm:justify-between dark:text-rose-200">
          <span className="inline-flex items-center gap-2"><DangerCircleIcon size={16} /> {loadError}</span>
          <button type="button" onClick={refresh} className="vp-btn-danger group inline-flex cursor-pointer items-center gap-2 px-3.5 py-1.5 text-sm font-semibold outline-none">
            <RefreshIcon size={14} className="vp-ico-spin" /> {t('ui.common.tryAgain')}
          </button>
        </div>
      )}

      {(readiness !== null || connectStatus !== "idle") && (
        <PayoutReadiness
          readiness={readiness}
          connectStatus={connectStatus}
          error={onboardError}
          busy={onboarding}
          onSetup={() => void handleVendorConnectOnboard()}
          onRetry={() => void refreshConnectStatus(true)}
        />
      )}

      {/* Signature Apple Card-grade Payout Vault + luminous tonal balance tiles */}
      <section aria-label={t('ui.wallet.summaryLabel')} className="grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-5 lg:grid-cols-3">
        <div
          title={t('ui.wallet.availableDescription')}
          className="vp-hero-vault vp-card-interactive flex flex-col justify-between rounded-[22px] px-6 py-5 text-white sm:col-span-2 lg:col-span-1"
        >
          <div className="relative z-10 flex items-center justify-between gap-2">
            <p className="inline-flex items-center gap-2 text-xs font-medium text-white/80">
              <span className="vp-live-dot" data-tone={canRequestWithdrawal ? undefined : 'amber'} aria-hidden="true" />
              {t('ui.wallet.availableToWithdraw')}
            </p>
            <span className="inline-flex size-7 items-center justify-center rounded-full bg-white/12 text-white/90" aria-hidden="true">
              <WalletMoneyIcon size={15} />
            </span>
          </div>
          <p className="relative z-10 mt-4 break-words text-[1.75rem] font-semibold leading-none tracking-[-0.03em] tabular-nums sm:text-[2rem]">{loading ? "—" : formatMYR(available)}</p>
        </div>
        <div
          title={t('ui.wallet.pendingDescription')}
          className="vp-stage-tint vp-card-interactive flex min-w-0 flex-col justify-between rounded-[22px] px-6 py-5"
        >
          <p className="inline-flex items-center gap-2 text-xs font-medium text-muted-foreground">
            <span className="vp-live-dot" data-tone="amber" aria-hidden="true" />
            {t('ui.wallet.pendingEarnings')}
          </p>
          <p className="mt-4 break-words text-[1.75rem] font-semibold leading-none tracking-[-0.03em] tabular-nums text-foreground sm:text-[2rem]">{loading ? "—" : formatMYR(wallet.pendingEarnings)}</p>
        </div>
        <div
          title={t('ui.wallet.totalDescription')}
          className="vp-stage-tint vp-card-interactive flex min-w-0 flex-col justify-between rounded-[22px] px-6 py-5"
        >
          <p className="text-xs font-medium text-muted-foreground">{t('ui.wallet.totalEarnings')}</p>
          <p className="mt-4 break-words text-[1.75rem] font-semibold leading-none tracking-[-0.03em] tabular-nums text-primary sm:text-[2rem]">{loading ? "—" : formatMYR(totalEarnings)}</p>
        </div>
      </section>

      <div className="grid gap-8 xl:grid-cols-[minmax(0,1fr)_300px]">
        <div className="min-w-0 space-y-8">
          <VendorSettlementPanel />
          {pending.length > 0 && (
            <section className="rounded-[20px] bg-amber-500/[0.06] p-5 dark:bg-amber-500/[0.08]">
              <div className="flex items-center justify-between gap-3 pb-3">
                <div className="flex items-center gap-2.5">
                  <ClockCircleIcon size={17} className="text-amber-600 dark:text-amber-300" />
                  <div>
                    <h2 className="text-[1.0625rem] font-semibold tracking-[-0.018em] text-foreground">{t('ui.wallet.activeWithdrawals')}</h2>
                    <p className="mt-0.5 text-xs text-muted-foreground">{t('ui.wallet.activeDescription')}</p>
                  </div>
                </div>
                <span className="rounded-full bg-amber-500/12 px-2.5 py-1 text-xs font-semibold tabular-nums text-amber-800 dark:text-amber-200">{t('ui.wallet.activeCount', { count: pending.length })}</span>
              </div>
              <div className="divide-y divide-border/60">
                {pending.map((withdrawal) => (
                  <Link key={withdrawal.id} href={`/customer/wallet/withdrawals/${withdrawal.id}?from=vendor`} className="flex items-center justify-between gap-4 py-4 first:pt-1 last:pb-0 transition-opacity hover:opacity-80">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-foreground">{withdrawal.destination || t('ui.wallet.payoutDestination')}</p>
                      <p className="mt-1 text-xs text-muted-foreground">{t('ui.wallet.submittedOn', { date: formatDate(withdrawal.createdAt, locale) })}</p>
                      {withdrawal.requiresDualApproval && <span className="mt-2 inline-block rounded-full bg-amber-500/12 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-200">{t('ui.wallet.dualApprovalRequired')}</span>}
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="font-semibold tabular-nums text-foreground">{formatMYR(withdrawal.amount)}</p>
                      <StatusBadge status={withdrawal.status} />
                      <p className="mt-1 text-[11px] font-medium text-primary">{t('ui.wallet.viewReceipt')}</p>
                    </div>
                  </Link>
                ))}
              </div>
            </section>
          )}

          {(historyLoading || currentHistoryResult?.failed || pastWithdrawals.length > 0) && (
            <section className="space-y-3">
              <h2 className="text-[1.0625rem] font-semibold tracking-[-0.018em] text-foreground">{t('ui.wallet.pastWithdrawals')}</h2>
              {historyLoading ? (
                <p role="status" className="rounded-[20px] border border-border/70 px-5 py-6 text-sm text-muted-foreground">{t('ui.wallet.loadingPastWithdrawals')}</p>
              ) : currentHistoryResult?.failed ? (
                <div role="alert" className="flex items-center justify-between gap-3 rounded-[20px] border border-border/70 px-5 py-4 text-sm text-rose-700 dark:text-rose-300">
                  <span>{t('ui.wallet.pastWithdrawalsError')}</span>
                  <Button type="button" size="sm" variant="outline" onClick={() => setHistoryAttempt((value) => value + 1)}>{t('ui.wallet.tryAgainHistory')}</Button>
                </div>
              ) : (
                <div className="rounded-[20px] border border-border/70 px-5">
                  <div className="divide-y divide-border/60">
                    {pastWithdrawals.map((withdrawal) => (
                      <Link key={withdrawal.id} href={`/customer/wallet/withdrawals/${withdrawal.id}?from=vendor`} className="flex items-center justify-between gap-4 py-3.5 transition-opacity hover:opacity-80">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-foreground">{withdrawal.destination || t('ui.wallet.payoutDestination')}</p>
                          <p className="mt-0.5 text-xs text-muted-foreground">{t('ui.wallet.submittedOn', { date: formatDate(withdrawal.createdAt, locale) })}</p>
                        </div>
                        <div className="shrink-0 text-right">
                          <p className="text-sm font-semibold tabular-nums text-foreground">{formatMYR(withdrawal.amount)}</p>
                          <StatusBadge status={withdrawal.status} />
                        </div>
                      </Link>
                    ))}
                  </div>
                  <div className="border-t border-border/60 pb-3">
                    <Pagination
                      stepOnly
                      ariaLabel={t('ui.wallet.pastWithdrawals')}
                      currentPage={historyCursors.length}
                      totalPages={totalHistoryPages}
                      totalItems={totalHistoryCount ?? totalHistoryPages * 25}
                      showSummary={totalHistoryCount !== null}
                      pageSize={25}
                      onPageChange={(next) => {
                        if (next < historyCursors.length) setHistoryCursors((current) => current.slice(0, -1));
                        else if (historyPage?.hasMore && historyPage.nextCursor) {
                          const nextCursor = historyPage.nextCursor;
                          setHistoryCursors((current) => [...current, nextCursor]);
                        }
                      }}
                    />
                  </div>
                </div>
              )}
            </section>
          )}

          {/* Open-canvas Transaction History without outer box */}
          <section className="space-y-3">
            <div className="flex flex-col gap-3 border-b border-border sm:flex-row sm:items-end sm:justify-between">
              <h2 className="pb-2.5 text-[1.0625rem] font-semibold tracking-[-0.018em] text-foreground">{t('ui.wallet.transactionHistory')}</h2>
              <UnderlineTabs<TransactionFilter>
                ariaLabel={t('ui.wallet.transactionFilters')}
                borderless
                value={activeFilter}
                onChange={changeTransactionFilter}
                options={FILTERS.map((filter) => ({ value: filter, label: t(`ui.wallet.filters.${filter}`) }))}
              />
            </div>
            <div key={activeFilter} className="vp-panel-enter">
              {transactionLoading ? (
                <div className="flex items-center justify-center gap-2 py-14 text-sm text-muted-foreground">
                  <RefreshIcon size={18} className="animate-spin" /> {t('ui.wallet.loadingTransactions')}
                </div>
              ) : currentTransactionResult?.failed ? (
                <div role="alert" className="flex items-center justify-between gap-3 rounded-[20px] border border-border/70 px-5 py-4 text-sm text-rose-700 dark:text-rose-300">
                  <span>{t('ui.wallet.transactionHistoryError')}</span>
                  <Button type="button" size="sm" variant="outline" onClick={refreshWalletData}>{t('ui.wallet.tryAgainHistory')}</Button>
                </div>
              ) : transactions.length === 0 ? (
                <div className="py-14 text-center">
                  <div className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-[var(--vp-surface-tint,rgba(15,27,76,0.03))] text-primary dark:bg-white/[0.06] dark:text-foreground"><WalletMoneyIcon size={22} /></div>
                  <h3 className="mt-4 text-sm font-semibold text-foreground">{activeFilter === "all" ? t('ui.wallet.noActivity') : t('ui.wallet.noMatches')}</h3>
                  <p className="mx-auto mt-1.5 max-w-sm text-sm leading-6 text-muted-foreground">{activeFilter === "all" ? t('ui.wallet.noActivityDescription') : t('ui.wallet.noMatchesDescription')}</p>
                  {activeFilter === "all" ? (
                    <a href="/vendor/orders" className="vp-btn-secondary mt-4 inline-flex items-center justify-center px-4 py-2 text-sm font-semibold outline-none max-lg:min-h-11">{t('ui.wallet.viewOrders')}</a>
                  ) : (
                    <button type="button" onClick={() => changeTransactionFilter("all")} className="vp-btn-secondary mt-4 inline-flex cursor-pointer items-center justify-center px-4 py-2 text-sm font-semibold outline-none max-lg:min-h-11">{t('ui.wallet.showAll')}</button>
                  )}
                </div>
              ) : (
                <>
                  <div className="hidden overflow-x-auto xl:block">
                    <table className="w-full min-w-[560px] text-left">
                      <thead className="border-b border-border/70 bg-transparent text-[12px] font-medium text-muted-foreground">
                        <tr>
                          <th className="py-3 pr-2.5 font-medium">{t('ui.wallet.dateColumn')}</th>
                          <th className="px-2.5 py-3 font-medium">{t('ui.wallet.descriptionColumn')}</th>
                          <th className="px-2.5 py-3 font-medium">{t('ui.wallet.referenceColumn')}</th>
                          <th className="px-2.5 py-3 font-medium">{t('ui.wallet.typeColumn')}</th>
                          <th className="py-3 pl-2.5 text-right font-medium">{t('ui.wallet.amountColumn')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/60">
                        {transactions.map((transaction) => (
                          <tr key={transaction.id} className="vp-row-interactive">
                            <td className="whitespace-nowrap py-4 pr-2.5 text-sm tabular-nums text-muted-foreground">{formatDate(transaction.createdAt, locale)}</td>
                            <td className="px-2.5 py-4">
                              <div className="flex items-center gap-3">
                                {transactionIcon(transaction)}
                                <div className="min-w-0">
                                  <p className="font-medium text-foreground">{noteLabel(transaction)}</p>
                                  <p className="mt-0.5 text-xs text-muted-foreground">{transaction.direction === "credit" ? t('ui.wallet.moneyAdded') : t('ui.wallet.moneyMovedOut')}</p>
                                </div>
                              </div>
                            </td>
                            <td className="whitespace-nowrap px-2.5 py-4 text-xs tabular-nums text-muted-foreground">{referenceLabel(transaction)}</td>
                            <td className="px-2.5 py-4"><span className="inline-block rounded-2xl bg-secondary/80 px-2.5 py-1 text-xs font-medium text-foreground">{transactionTypeLabel(transaction.type)}</span></td>
                            <td className={`whitespace-nowrap py-4 pl-2.5 text-right font-semibold tabular-nums ${transactionTone(transaction.direction) === "positive" ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300"}`}>{signedTransactionAmount(transaction)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div data-mobile-wallet-tx-list className="grid gap-3 py-3 sm:grid-cols-2 xl:hidden">
                    {transactions.map((transaction) => (
                      <VendorMobileRecordCard
                        key={transaction.id}
                        header={
                          <div className="flex min-w-0 flex-1 items-start justify-between gap-2.5">
                            <div className="flex min-w-0 items-start gap-2.5">
                              {transactionIcon(transaction)}
                              <div className="min-w-0">
                                <p className="break-words text-sm font-semibold leading-snug text-foreground">{noteLabel(transaction)}</p>
                                <p className="mt-0.5 text-xs tabular-nums text-muted-foreground">{formatDate(transaction.createdAt, locale)}</p>
                              </div>
                            </div>
                            <p className={`shrink-0 text-sm font-semibold tabular-nums ${transactionTone(transaction.direction) === "positive" ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300"}`}>{signedTransactionAmount(transaction)}</p>
                          </div>
                        }
                        footer={
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="inline-flex rounded-full bg-secondary/80 px-2.5 py-1 font-medium text-foreground">{transactionTypeLabel(transaction.type)}</span>
                            <span className="truncate font-mono tabular-nums text-muted-foreground">{referenceLabel(transaction)}</span>
                          </div>
                        }
                      >
                        <div className="rounded-xl bg-[var(--vp-soft,#f3f4f6)] px-3 py-2 text-xs text-foreground/75 dark:bg-white/[0.04]">
                          {transaction.direction === "credit" ? t('ui.wallet.moneyAdded') : t('ui.wallet.moneyMovedOut')}
                        </div>
                      </VendorMobileRecordCard>
                    ))}
                  </div>
                </>
              )}
            </div>
            {!transactionLoading && !currentTransactionResult?.failed && transactions.length > 0 && (
              <div className="border-t border-border/60 pt-2">
                <Pagination
                  stepOnly
                  ariaLabel={t('ui.wallet.transactionHistory')}
                  currentPage={transactionCursors.length}
                  totalPages={totalTransactionPages}
                  totalItems={totalTransactionCount ?? totalTransactionPages * 25}
                  showSummary={totalTransactionCount !== null}
                  pageSize={25}
                  onPageChange={(next) => {
                    if (next < transactionCursors.length) {
                      setTransactionCursors((current) => current.slice(0, -1));
                    } else if (transactionPage?.hasMore && transactionPage.nextCursor) {
                      const nextCursor = transactionPage.nextCursor;
                      setTransactionCursors((current) => [...current, nextCursor]);
                    }
                  }}
                />
              </div>
            )}
          </section>
        </div>

        <aside className="space-y-5 xl:sticky xl:top-6 xl:self-start">
          <section className="vp-stage-tint rounded-[22px] p-5">
            <div className="flex items-center gap-2.5">
              <div className="flex size-8 items-center justify-center rounded-xl bg-background/85 text-primary dark:bg-white/[0.08] dark:text-foreground"><BuildingsIcon size={16} /></div>
              <h2 className="text-[15px] font-semibold text-foreground">{t('ui.wallet.knowBefore')}</h2>
            </div>
            <dl className="mt-4 space-y-2.5 text-sm">
              <div className="flex items-start justify-between gap-4"><dt className="text-muted-foreground">{t('ui.wallet.minimumWithdrawal')}</dt><dd className="text-right font-semibold tabular-nums text-foreground">{formatMYR(minWithdrawalRm)}</dd></div>
              <div className="flex items-start justify-between gap-4"><dt className="text-muted-foreground">{t('ui.wallet.typicalProcessing')}</dt><dd className="text-right font-semibold text-foreground">{t('ui.wallet.businessDays')}</dd></div>
              <div className="flex items-start justify-between gap-4"><dt className="text-muted-foreground">{t('ui.wallet.activeRequests')}</dt><dd className="text-right font-semibold tabular-nums text-foreground">{t('ui.wallet.activeRequestCount', { count: pending.length })}</dd></div>
            </dl>
            <p className="mt-4 flex items-start gap-2 border-t border-border/60 pt-4 text-xs leading-5 text-muted-foreground">
              <InfoCircleIcon size={15} className="mt-0.5 shrink-0 text-primary" /> {t('ui.wallet.reserveNotice')}
            </p>
            {!isEventVendor && (
              <div className="mt-4 pt-1">
                <a href="/vendor/products" className="vp-btn-secondary inline-flex items-center px-4 py-2 text-xs font-semibold outline-none">
                  {t('ui.wallet.manageProducts')}
                </a>
              </div>
            )}
          </section>
        </aside>
      </div>

      <VendorSlideOver
        inspector
        open={showModal}
        onClose={() => { setShowModal(false); setError(""); }}
        title={t('ui.wallet.withdrawFunds')}
        closeLabel={t('ui.wallet.closeDialog')}
        headerExtra={
          <p className="mb-1 text-[11px] font-medium tracking-[0.02em] text-muted-foreground">
            {t('ui.wallet.vendorFinance')}
          </p>
        }
      >
        <div className="mb-5 flex items-center justify-between border-b border-border pb-4">
          <p className="text-xs font-medium text-muted-foreground">{t('ui.wallet.availableToWithdraw')}</p>
          <p className="text-base font-semibold tabular-nums text-primary dark:text-foreground">{formatMYR(available)}</p>
        </div>
        <form onSubmit={handleWithdraw} className="space-y-4">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label htmlFor="withdrawal-amount" className="text-xs font-semibold text-muted-foreground">{t('ui.wallet.amountRm')}</label>
              <button type="button" disabled={withdrawalOutcomePending || submitting} onClick={() => { pendingWithdrawalRef.current = null; if (currentUser) writePendingVendorWithdrawal(currentUser.id, null); setWithdrawalRequestId(createRequestId()); setForm((current) => ({ ...current, amount: available.toFixed(2) })); }} className="vp-btn-secondary cursor-pointer px-2.5 py-1 text-[11px] font-semibold outline-none disabled:cursor-not-allowed disabled:opacity-50">
                {t('ui.wallet.withdrawAll')}
              </button>
            </div>
            <input id="withdrawal-amount" type="number" min={minWithdrawalRm} step="0.01" required disabled={withdrawalOutcomePending || submitting} value={form.amount} onChange={(event) => { pendingWithdrawalRef.current = null; if (currentUser) writePendingVendorWithdrawal(currentUser.id, null); setWithdrawalRequestId(createRequestId()); setForm((current) => ({ ...current, amount: event.target.value })); }} placeholder={t('ui.wallet.minimumPlaceholder', { amount: formatMYRNumber(minWithdrawalRm) })} className="w-full rounded-xl border border-input bg-card px-3.5 py-2.5 text-sm text-foreground outline-none transition focus:border-primary focus:ring-4 focus:ring-primary/10 disabled:cursor-not-allowed disabled:opacity-60 dark:border-border dark:bg-background" />
            {amountInvalidFormat && <p className="text-xs text-destructive">{t('ui.wallet.minimumError', { amount: formatMYRNumber(minWithdrawalRm) })}</p>}
            {amountExceedsBalance && <p className="text-xs text-destructive">{t('ui.wallet.insufficientBalance')}</p>}
            {amountBelowMin && <p className="text-xs text-destructive">{t('ui.wallet.minimumError', { amount: formatMYRNumber(minWithdrawalRm) })}</p>}
          </div>
          <div className="space-y-2">
            <label htmlFor="payout-destination" className="text-xs font-semibold text-muted-foreground">{t('ui.wallet.payoutDestination')}</label>
            {destinations.length > 0 ? (
              <>
                <select
                  id="payout-destination"
                  disabled={withdrawalOutcomePending || submitting || managingDestinationId !== null}
                  value={form.destinationId}
                  onChange={(event) => {
                    const nextId = event.target.value;
                    pendingWithdrawalRef.current = null;
                    if (currentUser) writePendingVendorWithdrawal(currentUser.id, null);
                    selectedDestinationIdRef.current = nextId;
                    setDestinationActionError("");
                    setReadiness(null);
                    setWithdrawalRequestId(createRequestId());
                    setForm((current) => ({ ...current, destinationId: nextId }));
                    void fetchSummaryForDestination(nextId).then((summary) => {
                      if (summary && isActiveRef.current) applySummary(summary);
                    }).catch(() => {
                      if (isActiveRef.current) setDestinationActionError(t('ui.wallet.destinationActionFailed'));
                    });
                  }}
                  className="w-full rounded-xl border border-input bg-card px-3.5 py-2.5 text-sm text-foreground outline-none focus:border-primary disabled:cursor-not-allowed disabled:opacity-60 dark:border-border dark:bg-background"
                >
                  {!form.destinationId && (
                    <option value="" disabled>{t('ui.wallet.selectDestinationPlaceholder')}</option>
                  )}
                  {destinations.map((destination) => {
                    const inCooldown = isPayoutDestinationInCooldown(destination);
                    const badges: string[] = [];
                    if (destination.isDefault && destination.status === "verified") badges.push(t('ui.wallet.defaultBadge'));
                    if (inCooldown) badges.push(t('ui.wallet.cooldownBadge'));
                    if (destination.status !== "verified") badges.push(t(`ui.wallet.destinationStatus.${destination.status}`));
                    return (
                      <option key={destination.id} value={destination.id} disabled={destination.status !== "verified"}>
                        {destination.displayLabel}{badges.length > 0 ? ` (${badges.join(" · ")})` : ""}
                      </option>
                    );
                  })}
                </select>
                {(() => {
                  const selectedDestination = destinations.find((item) => item.id === form.destinationId);
                  if (!selectedDestination) return null;
                  const inCooldown = isPayoutDestinationInCooldown(selectedDestination);
                  return (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      {selectedDestination.status === "verified" && !selectedDestination.isDefault && !inCooldown && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={withdrawalOutcomePending || submitting || managingDestinationId !== null}
                          onClick={() => void handleSetDefaultDestination(selectedDestination.id)}
                        >
                          {t('ui.wallet.setDefaultDestination')}
                        </Button>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={withdrawalOutcomePending || submitting || managingDestinationId !== null}
                        onClick={() => void handleRemoveDestination(selectedDestination.id)}
                      >
                        {t('ui.wallet.removeDestination')}
                      </Button>
                    </div>
                  );
                })()}
                {destinationActionError && <p role="alert" className="text-xs text-destructive">{destinationActionError}</p>}
              </>
            ) : canUseStripeDefault ? (
              <div className="rounded-xl border border-border bg-muted/40 px-3.5 py-2.5 text-xs font-medium text-foreground">
                {t('ui.wallet.stripeDefaultDestination')}
              </div>
            ) : (
              <div className="space-y-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-3 text-xs text-amber-800 dark:text-amber-200">
                <p>{t('ui.wallet.setupReturnHint')}</p>
                {onboardError && <p role="alert" className="text-destructive">{onboardError}</p>}
                <Button
                  type="button"
                  size="sm"
                  disabled={onboarding}
                  onClick={() => void handleVendorConnectOnboard()}
                >
                  {t('ui.wallet.setupPayoutAccount')}
                </Button>
              </div>
            )}
            {connectStatus === "payouts_enabled" && !destinations.some((item) => item.type === "bank_account" && item.status === "verified") && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={withdrawalOutcomePending || submitting || managingDestinationId !== null}
                onClick={() => void handleSaveBankDestination()}
              >
                {t('ui.wallet.saveConnectedBank')}
              </Button>
            )}
            {payoutCapabilities.e_wallet.enabled && (
              <div className="rounded-xl border border-border bg-muted/20 p-3">
                {!showAddTngDestination ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={withdrawalOutcomePending || submitting}
                    onClick={() => { setShowAddTngDestination(true); setTngDestinationError(""); }}
                  >
                    {t("ui.wallet.addTng")}
                  </Button>
                ) : (
                  <div className="space-y-3">
                    {tngIdentity ? (
                      <div className="space-y-1">
                        <p className="text-xs font-semibold text-foreground">
                          {t("ui.wallet.verifiedTngPhone", { phone: tngIdentity.maskedPhone })}
                        </p>
                        <p className="text-xs text-muted-foreground">{t("ui.wallet.tngIdentityLocked")}</p>
                      </div>
                    ) : (
                      <div className="space-y-2">
                        <p className="text-xs text-muted-foreground">{t("ui.wallet.tngIdentityLocked")}</p>
                        <Button asChild type="button" size="sm" variant="outline">
                          <Link href="/customer/phone">{t("ui.wallet.verifyPhoneForTng")}</Link>
                        </Button>
                      </div>
                    )}
                    {tngDestinationError && <p role="alert" className="text-xs text-destructive">{tngDestinationError}</p>}
                    <div className="flex gap-2">
                      {tngIdentity && (
                        <Button type="button" size="sm" onClick={() => void handleAddTngDestination()} disabled={addingTngDestination}>
                          {addingTngDestination ? t("ui.wallet.verifying") : t("ui.wallet.verifySave")}
                        </Button>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => { setShowAddTngDestination(false); setTngDestinationError(""); }}
                        disabled={addingTngDestination}
                      >
                        {t("ui.wallet.cancel")}
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
          {(amountSen ?? 0) >= Math.round(dualApprovalThresholdRm * 100) && (
            <div className="rounded-2xl bg-amber-500/10 px-3.5 py-3 text-xs text-amber-800 ring-1 ring-amber-500/20 dark:text-amber-200">
              {t('ui.wallet.largeWithdrawalNotice', { amount: formatMYR(dualApprovalThresholdRm) })}
            </div>
          )}
          {(error || withdrawalOutcomePending) && <p role="alert" className="text-xs text-destructive">{error || t('ui.wallet.withdrawalOutcomeUnknown')}</p>}
          <div className="flex gap-2 pt-2">
            <Button type="submit" disabled={submitting || confirmingWithdrawal || managingDestinationId !== null || addingTngDestination || showAddTngDestination || (!withdrawalOutcomePending && (amountInvalidFormat || amountExceedsBalance || amountBelowMin || !hasUsablePayoutDestination || (readiness !== null && !readiness.canWithdraw)))} className="flex-1 rounded-full">
              {confirmingWithdrawal ? t('ui.wallet.confirmingWithdrawal') : submitting ? t('ui.wallet.submitting') : withdrawalOutcomePending ? t('ui.wallet.retrySameWithdrawal') : t('ui.wallet.submitRequest')}
            </Button>
            <Button type="button" variant="outline" onClick={() => { setShowModal(false); setError(""); }} className="rounded-full">
              {t('ui.wallet.cancel')}
            </Button>
          </div>
        </form>
      </VendorSlideOver>
    </div>
  );
}
