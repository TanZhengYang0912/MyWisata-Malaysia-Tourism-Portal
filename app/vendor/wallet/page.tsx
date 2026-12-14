"use client";

import { useEffect, useMemo, useState } from "react";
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
import { getWalletBuckets, getMyWithdrawals, getWalletTransactions } from "@/backend/domains/commerce";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/shared/status-badge";
import type { WalletTransaction, WithdrawalRequest } from "@/backend/core/types";
import { filterTransactions, transactionTone, type TransactionFilter } from "@/lib/wallet/transaction-display";
import { getWithdrawalDisplayGroups } from "@/lib/wallet/withdrawal-display";
import { formatMYR, formatMYRNumber } from "@/lib/i18n/format";
import { VendorMobileRecordCard } from "@/components/vendor/mobile-record-card";
import { VendorSettlementPanel } from "@/components/vendor/vendor-settlement-panel";
import { VendorPageHeader } from "@/components/vendor/vendor-page-header";
import { UnderlineTabs, VendorSlideOver } from "@/components/vendor/vendor-primitives";

const MIN_WITHDRAWAL = 50;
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

function signedAmount(transaction: WalletTransaction) {
  return formatMYR(Math.abs(transaction.amount));
}

function transactionIcon(transaction: WalletTransaction) {
  if (transaction.direction === "credit") return <CheckCircleIcon size={18} className="text-emerald-600 dark:text-emerald-300" />;
  if (transaction.type === "withdrawal_reserve") return <ClockCircleIcon size={18} className="text-amber-600 dark:text-amber-300" />;
  return <CloseCircleIcon size={18} className="text-rose-600 dark:text-rose-300" />;
}

export default function VendorWalletPage() {
  const { t, i18n } = useTranslation("vendor");
  const locale = i18n.resolvedLanguage || i18n.language;
  const transactionTypeLabel = (type: WalletTransaction["type"]) => t(`ui.wallet.transactionType.${type}`);
  const referenceLabel = (transaction: WalletTransaction) => transaction.orderId
    ? t('ui.wallet.orderReference', { id: transaction.orderId.slice(0, 8).toUpperCase() })
    : transaction.withdrawalId
      ? t('ui.wallet.withdrawalReference', { id: transaction.withdrawalId.slice(0, 8).toUpperCase() })
      : t('ui.wallet.walletLedger');
  const { currentUser } = useAuth();
  const { isEventVendor } = useVendorRoleAuth();
  const [wallet, setWallet] = useState({ topup: 0, earnings: 0, pendingEarnings: 0 });
  const [withdrawals, setWithdrawals] = useState<WithdrawalRequest[]>([]);
  const [transactions, setTransactions] = useState<WalletTransaction[]>([]);
  const [destinations, setDestinations] = useState<PayoutDestinationItem[]>([]);
  const [showModal, setShowModal] = useState(false);
  const [form, setForm] = useState({ amount: "", destinationId: "" });
  const [withdrawalRequestId, setWithdrawalRequestId] = useState<string>(() => createRequestId());
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [loading, setLoading] = useState(true);
  const [activeFilter, setActiveFilter] = useState<TransactionFilter>("all");
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    if (!currentUser) return;
    let cancelled = false;

    const loadDestinations = async () => {
      const response = await fetch("/api/wallet/destinations", { cache: "no-store" });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error?.message || "Failed to load payout destinations");
      return (payload.data?.destinations ?? []) as PayoutDestinationItem[];
    };

    Promise.allSettled([
      getWalletBuckets(currentUser.id),
      getMyWithdrawals(currentUser.id),
      getWalletTransactions(currentUser.id),
      loadDestinations(),
    ]).then(([walletResult, withdrawalsResult, transactionsResult, destinationsResult]) => {
      if (cancelled) return;
      const failures: string[] = [];
      if (walletResult.status === "fulfilled") setWallet(walletResult.value);
      else failures.push(t('ui.wallet.balance'));
      if (withdrawalsResult.status === "fulfilled") setWithdrawals(withdrawalsResult.value);
      else failures.push(t('ui.wallet.withdrawals'));
      if (transactionsResult.status === "fulfilled") setTransactions(transactionsResult.value);
      else failures.push(t('ui.wallet.transactionHistory').toLowerCase());
      if (destinationsResult.status === "fulfilled") {
        const list = destinationsResult.value;
        setDestinations(list);
        const verified = list.filter((item) => item.status === "verified");
        const preferred = verified.find((item) => item.isDefault) ?? verified[0];
        setForm((current) => ({
          ...current,
          destinationId: current.destinationId && verified.some((item) => item.id === current.destinationId)
            ? current.destinationId
            : (preferred?.id ?? ""),
        }));
      } else {
        failures.push(t('ui.wallet.payoutDestination').toLowerCase());
      }
      if (failures.length > 0) setLoadError(t('ui.wallet.loadFailed', { items: failures.join(t('ui.wallet.listJoiner')) }));
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });

    return () => { cancelled = true; };
  }, [currentUser, refreshKey, t]);

  const verifiedDestinations = useMemo(
    () => destinations.filter((item) => item.status === "verified"),
    [destinations],
  );
  const displayGroups = getWithdrawalDisplayGroups(withdrawals, wallet.earnings);
  const { pending, pendingTotal: pendingWithdrawalAmount, availableEarnings: available } = displayGroups;
  const totalEarnings = available + wallet.pendingEarnings + pendingWithdrawalAmount;
  const canRequestWithdrawal = available >= MIN_WITHDRAWAL && pending.length === 0;
  const filteredTransactions = useMemo(() => filterTransactions(transactions, activeFilter), [transactions, activeFilter]);

  function openWithdrawModal() {
    setError("");
    setWithdrawalRequestId(createRequestId());
    setShowModal(true);
  }

  async function handleWithdraw(e: React.FormEvent) {
    e.preventDefault();
    if (!currentUser) return;
    setError("");
    const amount = parseFloat(form.amount);
    if (!amount || amount < MIN_WITHDRAWAL) {
      setError(t('ui.wallet.minimumError', { amount: formatMYRNumber(MIN_WITHDRAWAL) }));
      return;
    }
    if (amount > available) {
      setError(t('ui.wallet.insufficientBalance'));
      return;
    }
    if (!form.destinationId) {
      setError(t('ui.wallet.payoutDestination'));
      return;
    }
    setSubmitting(true);
    try {
      const response = await fetch("/api/wallet/withdrawals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requestId: withdrawalRequestId,
          amountRm: amount.toFixed(2),
          destinationId: form.destinationId,
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (response.status >= 400 && response.status < 500) {
          setWithdrawalRequestId(createRequestId());
        }
        setError(payload.error?.message || t('ui.wallet.submissionFailed'));
        return;
      }
      setShowModal(false);
      setForm((current) => ({ ...current, amount: "" }));
      setWithdrawalRequestId(createRequestId());
      setRefreshKey((value) => value + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('ui.wallet.submissionFailed'));
    } finally {
      setSubmitting(false);
    }
  }

  const amountNum = parseFloat(form.amount) || 0;
  const amountExceedsBalance = amountNum > available;
  const amountBelowMin = amountNum > 0 && amountNum < MIN_WITHDRAWAL;
  const withdrawalHelp = pending.length > 0
    ? t('ui.wallet.activeUnderReview')
    : t('ui.wallet.minimumError', { amount: formatMYRNumber(MIN_WITHDRAWAL) });
  const refresh = () => { setLoadError(""); setRefreshKey((value) => value + 1); };

  return (
    <div className="w-full space-y-8">
      <VendorPageHeader
        title={t('ui.wallet.title')}
        actions={<div className="flex flex-col items-end gap-1.5">
          <Button onClick={openWithdrawModal} disabled={!canRequestWithdrawal || loading} className="h-9 items-center justify-center gap-1.5 rounded-full px-3.5 text-xs font-semibold sm:min-h-10 sm:gap-2 sm:px-4 sm:text-sm">
            <RoundArrowDownIcon size={15} className="vp-ico-down" /> {t('ui.wallet.withdrawFunds')}
          </Button>
          <p className="hidden text-right text-xs text-muted-foreground sm:block">{withdrawalHelp}</p>
        </div>}
      />

      {loadError && (
        <div role="alert" className="vp-sheet-up-in flex flex-col gap-3 rounded-2xl bg-rose-500/10 px-4 py-3 text-sm text-rose-800 sm:flex-row sm:items-center sm:justify-between dark:text-rose-200">
          <span className="inline-flex items-center gap-2"><DangerCircleIcon size={16} /> {loadError}</span>
          <button type="button" onClick={refresh} className="vp-btn-danger group inline-flex cursor-pointer items-center gap-2 px-3.5 py-1.5 text-sm font-semibold outline-none">
            <RefreshIcon size={14} className="vp-ico-spin" /> {t('ui.common.tryAgain')}
          </button>
        </div>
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
          <p className="relative z-10 mt-4 break-words text-[1.75rem] font-semibold leading-none tracking-[-0.03em] tabular-nums sm:text-[2rem]">{formatMYR(available)}</p>
        </div>
        <div
          title={t('ui.wallet.pendingDescription')}
          className="vp-stage-tint vp-card-interactive flex min-w-0 flex-col justify-between rounded-[22px] px-6 py-5"
        >
          <p className="inline-flex items-center gap-2 text-xs font-medium text-muted-foreground">
            <span className="vp-live-dot" data-tone="amber" aria-hidden="true" />
            {t('ui.wallet.pendingEarnings')}
          </p>
          <p className="mt-4 break-words text-[1.75rem] font-semibold leading-none tracking-[-0.03em] tabular-nums text-foreground sm:text-[2rem]">{formatMYR(wallet.pendingEarnings)}</p>
        </div>
        <div
          title={t('ui.wallet.totalDescription')}
          className="vp-stage-tint vp-card-interactive flex min-w-0 flex-col justify-between rounded-[22px] px-6 py-5"
        >
          <p className="text-xs font-medium text-muted-foreground">{t('ui.wallet.totalEarnings')}</p>
          <p className="mt-4 break-words text-[1.75rem] font-semibold leading-none tracking-[-0.03em] tabular-nums text-primary sm:text-[2rem]">{formatMYR(totalEarnings)}</p>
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
                  <div key={withdrawal.id} className="flex items-center justify-between gap-4 py-4 first:pt-1 last:pb-0">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-foreground">{withdrawal.destination || t('ui.wallet.payoutDestination')}</p>
                      <p className="mt-1 text-xs text-muted-foreground">{t('ui.wallet.submittedOn', { date: formatDate(withdrawal.createdAt, locale) })}</p>
                      {withdrawal.requiresDualApproval && <span className="mt-2 inline-block rounded-full bg-amber-500/12 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-200">{t('ui.wallet.dualApprovalRequired')}</span>}
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="font-semibold tabular-nums text-foreground">{formatMYR(withdrawal.amount)}</p>
                      <StatusBadge status={withdrawal.status} />
                    </div>
                  </div>
                ))}
              </div>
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
                onChange={setActiveFilter}
                options={FILTERS.map((filter) => ({ value: filter, label: t(`ui.wallet.filters.${filter}`) }))}
              />
            </div>
            <div key={activeFilter} className="vp-panel-enter">
              {loading ? (
                <div className="flex items-center justify-center gap-2 py-14 text-sm text-muted-foreground">
                  <RefreshIcon size={18} className="animate-spin" /> {t('ui.wallet.loadingTransactions')}
                </div>
              ) : filteredTransactions.length === 0 ? (
                <div className="py-14 text-center">
                  <div className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-[var(--vp-surface-tint,rgba(15,27,76,0.03))] text-primary dark:bg-white/[0.06] dark:text-foreground"><WalletMoneyIcon size={22} /></div>
                  <h3 className="mt-4 text-sm font-semibold text-foreground">{transactions.length === 0 ? t('ui.wallet.noActivity') : t('ui.wallet.noMatches')}</h3>
                  <p className="mx-auto mt-1.5 max-w-sm text-sm leading-6 text-muted-foreground">{transactions.length === 0 ? t('ui.wallet.noActivityDescription') : t('ui.wallet.noMatchesDescription')}</p>
                  {transactions.length === 0 ? (
                    <a href="/vendor/orders" className="vp-btn-secondary mt-4 inline-flex items-center justify-center px-4 py-2 text-sm font-semibold outline-none">{t('ui.wallet.viewOrders')}</a>
                  ) : (
                    <button type="button" onClick={() => setActiveFilter("all")} className="vp-btn-secondary mt-4 inline-flex cursor-pointer items-center justify-center px-4 py-2 text-sm font-semibold outline-none">{t('ui.wallet.showAll')}</button>
                  )}
                </div>
              ) : (
                <>
                  <div className="hidden overflow-x-auto xl:block">
                    <table className="w-full min-w-[680px] text-left">
                      <thead className="border-b border-border/70 bg-transparent text-[12px] font-medium text-muted-foreground">
                        <tr>
                          <th className="py-3 pr-4 font-medium">{t('ui.wallet.dateColumn')}</th>
                          <th className="px-4 py-3 font-medium">{t('ui.wallet.descriptionColumn')}</th>
                          <th className="px-4 py-3 font-medium">{t('ui.wallet.referenceColumn')}</th>
                          <th className="px-4 py-3 font-medium">{t('ui.wallet.typeColumn')}</th>
                          <th className="py-3 pl-4 text-right font-medium">{t('ui.wallet.amountColumn')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/60">
                        {filteredTransactions.map((transaction) => (
                          <tr key={transaction.id} className="vp-row-interactive">
                            <td className="whitespace-nowrap py-4 pr-4 text-sm tabular-nums text-muted-foreground">{formatDate(transaction.createdAt, locale)}</td>
                            <td className="px-4 py-4">
                              <div className="flex items-center gap-3">
                                {transactionIcon(transaction)}
                                <div className="min-w-0">
                                  <p className="font-medium text-foreground">{transaction.note || transactionTypeLabel(transaction.type)}</p>
                                  <p className="mt-0.5 text-xs text-muted-foreground">{transaction.direction === "credit" ? t('ui.wallet.moneyAdded') : t('ui.wallet.moneyMovedOut')}</p>
                                </div>
                              </div>
                            </td>
                            <td className="whitespace-nowrap px-4 py-4 text-xs tabular-nums text-muted-foreground">{referenceLabel(transaction)}</td>
                            <td className="px-4 py-4"><span className="rounded-full bg-secondary/80 px-2.5 py-1 text-xs font-medium text-foreground">{transactionTypeLabel(transaction.type)}</span></td>
                            <td className={`whitespace-nowrap py-4 pl-4 text-right font-semibold tabular-nums ${transactionTone(transaction.direction) === "positive" ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300"}`}>{signedAmount(transaction)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div data-mobile-wallet-tx-list className="grid gap-3 py-3 sm:grid-cols-2 xl:hidden">
                    {filteredTransactions.map((transaction) => (
                      <VendorMobileRecordCard
                        key={transaction.id}
                        header={
                          <div className="flex min-w-0 flex-1 items-start justify-between gap-2.5">
                            <div className="flex min-w-0 items-start gap-2.5">
                              {transactionIcon(transaction)}
                              <div className="min-w-0">
                                <p className="break-words text-sm font-semibold leading-snug text-foreground">{transaction.note || transactionTypeLabel(transaction.type)}</p>
                                <p className="mt-0.5 text-xs tabular-nums text-muted-foreground">{formatDate(transaction.createdAt, locale)}</p>
                              </div>
                            </div>
                            <p className={`shrink-0 text-sm font-semibold tabular-nums ${transactionTone(transaction.direction) === "positive" ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300"}`}>{signedAmount(transaction)}</p>
                          </div>
                        }
                        footer={
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="inline-flex rounded-full bg-secondary/80 px-2.5 py-1 font-medium text-foreground">{transactionTypeLabel(transaction.type)}</span>
                            <span className="truncate font-mono tabular-nums text-muted-foreground">{referenceLabel(transaction)}</span>
                          </div>
                        }
                      >
                        <div className="rounded-xl bg-[var(--vp-soft,#f3f4f6)] px-3 py-2 text-xs text-muted-foreground dark:bg-white/[0.04]">
                          {transaction.direction === "credit" ? t('ui.wallet.moneyAdded') : t('ui.wallet.moneyMovedOut')}
                        </div>
                      </VendorMobileRecordCard>
                    ))}
                  </div>
                </>
              )}
            </div>
          </section>
        </div>

        <aside className="space-y-5 xl:sticky xl:top-6 xl:self-start">
          <section className="vp-stage-tint rounded-[22px] p-5">
            <div className="flex items-center gap-2.5">
              <div className="flex size-8 items-center justify-center rounded-xl bg-background/85 text-primary dark:bg-white/[0.08] dark:text-foreground"><BuildingsIcon size={16} /></div>
              <h2 className="text-[15px] font-semibold text-foreground">{t('ui.wallet.knowBefore')}</h2>
            </div>
            <dl className="mt-4 space-y-2.5 text-sm">
              <div className="flex items-start justify-between gap-4"><dt className="text-muted-foreground">{t('ui.wallet.minimumWithdrawal')}</dt><dd className="text-right font-semibold tabular-nums text-foreground">{formatMYR(MIN_WITHDRAWAL)}</dd></div>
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
              <button type="button" onClick={() => { setWithdrawalRequestId(createRequestId()); setForm((current) => ({ ...current, amount: available.toFixed(2) })); }} className="vp-btn-secondary cursor-pointer px-2.5 py-1 text-[11px] font-semibold outline-none">
                {t('ui.wallet.withdrawAll')}
              </button>
            </div>
            <input id="withdrawal-amount" type="number" min={MIN_WITHDRAWAL} step="0.01" required value={form.amount} onChange={(event) => { setWithdrawalRequestId(createRequestId()); setForm((current) => ({ ...current, amount: event.target.value })); }} placeholder={t('ui.wallet.minimumPlaceholder', { amount: formatMYRNumber(MIN_WITHDRAWAL) })} className="w-full rounded-xl border border-input bg-card px-3.5 py-2.5 text-sm text-foreground outline-none transition focus:border-primary focus:ring-4 focus:ring-primary/10 dark:border-border dark:bg-background" />
            {amountExceedsBalance && <p className="text-xs text-destructive">{t('ui.wallet.insufficientBalance')}</p>}
            {amountBelowMin && <p className="text-xs text-destructive">{t('ui.wallet.minimumError', { amount: formatMYRNumber(MIN_WITHDRAWAL) })}</p>}
          </div>
          <div className="space-y-1.5">
            <label htmlFor="payout-destination" className="text-xs font-semibold text-muted-foreground">{t('ui.wallet.payoutDestination')}</label>
            {verifiedDestinations.length > 0 ? (
              <select
                id="payout-destination"
                value={form.destinationId}
                onChange={(event) => { setWithdrawalRequestId(createRequestId()); setForm((current) => ({ ...current, destinationId: event.target.value })); }}
                className="w-full rounded-xl border border-input bg-card px-3.5 py-2.5 text-sm text-foreground outline-none focus:border-primary dark:border-border dark:bg-background"
              >
                {verifiedDestinations.map((destination) => (
                  <option key={destination.id} value={destination.id}>
                    {destination.displayLabel}
                  </option>
                ))}
              </select>
            ) : (
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-3 text-xs text-amber-800 dark:text-amber-200">
                <p>{t('ui.wallet.reserveNotice')}</p>
                <a href="/customer/wallet" className="mt-2 inline-flex font-semibold underline underline-offset-2">
                  {t('ui.wallet.payoutDestination')}
                </a>
              </div>
            )}
          </div>
          {parseFloat(form.amount) >= 500 && (
            <div className="rounded-2xl bg-amber-500/10 px-3.5 py-3 text-xs text-amber-800 ring-1 ring-amber-500/20 dark:text-amber-200">{t('ui.wallet.largeWithdrawalNotice')}</div>
          )}
          {error && <p className="text-xs text-destructive">{error}</p>}
          <div className="flex gap-2 pt-2">
            <Button type="submit" disabled={submitting || amountExceedsBalance || amountBelowMin || verifiedDestinations.length === 0 || !form.destinationId} className="flex-1 rounded-full">
              {submitting ? t('ui.wallet.submitting') : t('ui.wallet.submitRequest')}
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
