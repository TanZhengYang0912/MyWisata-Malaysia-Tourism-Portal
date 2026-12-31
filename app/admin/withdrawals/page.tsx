"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { RefreshCw, Search, ShieldCheck } from "lucide-react";
import { DEFAULT_LOCALE, isAppLocale } from "@/lib/i18n/locale";
import { formatMYRFromSen } from "@/lib/i18n/format";
import { Pagination } from "@/components/shared/pagination";
import { AdminFilterBar, adminFilterControlClassName } from "@/components/admin/filter-bar";
import { AdminMetricGrid, AdminPageHeader, AdminPageShell } from "@/components/admin/admin-page-shell";
import { WithdrawalReviewQueueRow } from "@/components/admin/withdrawal-review-queue-row";
import { useActionFeedback } from "@/components/providers/action-feedback";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import type { WithdrawalListItem, WithdrawalListSummary } from "@/lib/wallet/withdrawal-review";
import { useVisibleReviewRefresh } from "@/hooks/use-visible-review-refresh";

const PAGE_SIZES = [15, 25, 50, 100] as const;
const STATUS_OPTIONS = [
  { value: "review", labelKey: "withdrawals.status.needsReview" },
  ...["pending", "pending_second_approval", "hold", "overdue", "approved", "processing", "paid", "completed", "rejected", "failed"].map((value) => ({ value, labelKey: `withdrawals.status.${value}` })),
];

const ENUM_VALUE_KEYS: Record<string, string> = {
  low: "withdrawals.risk.low",
  review: "withdrawals.risk.review",
  high: "withdrawals.risk.high",
  pending: "withdrawals.status.pending",
  pending_second_approval: "withdrawals.status.pending_second_approval",
  hold: "withdrawals.status.hold",
  overdue: "withdrawals.status.overdue",
  approved: "withdrawals.status.approved",
  processing: "withdrawals.status.processing",
  paid: "withdrawals.status.paid",
  completed: "withdrawals.status.completed",
  rejected: "withdrawals.status.rejected",
  failed: "withdrawals.status.failed",
};

export default function AdminWithdrawalsPage() {
  const { t, i18n } = useTranslation("admin");
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const { showFeedback } = useActionFeedback();
  const [items, setItems] = useState<WithdrawalListItem[]>([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<(typeof PAGE_SIZES)[number]>(15);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [status, setStatus] = useState("review");
  const [risk, setRisk] = useState("");
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const trimmed = search.trim();
    const timer = window.setTimeout(() => setDebouncedSearch(trimmed), trimmed ? 300 : 0);
    return () => window.clearTimeout(timer);
  }, [search]);
  const [referenceNow, setReferenceNow] = useState<number | null>(null);
  const [summary, setSummary] = useState<WithdrawalListSummary | null>(null);
  const listEpochRef = useRef(0);
  const manualLoadEpochRef = useRef(0);
  const isActiveRef = useRef(true);

  useEffect(() => {
    isActiveRef.current = true;
    return () => {
      isActiveRef.current = false;
    };
  }, []);

  const loadList = useCallback(async (signal?: AbortSignal) => {
    const requestEpoch = ++listEpochRef.current;
    const isManual = !signal;
    if (isManual) {
      manualLoadEpochRef.current = requestEpoch;
      setLoading(true);
    }
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 8_000);
    const onExternalAbort = () => controller.abort();
    signal?.addEventListener("abort", onExternalAbort);
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
      if (status) params.set("status", status);
      if (risk) params.set("risk", risk);
      if (debouncedSearch) params.set("search", debouncedSearch);
      const response = await fetch(`/api/admin/withdrawals?${params.toString()}`, { cache: "no-store", signal: controller.signal });
      if (!isActiveRef.current || requestEpoch !== listEpochRef.current) return;
      if (response.status === 401 || response.status === 403) {
        setItems([]);
        setTotal(0);
        setTotalPages(0);
        setSummary(null);
        throw Object.assign(new Error(t("reviewRefresh.denied")), { status: response.status });
      }
      const body = await response.json().catch(() => ({})) as { data?: { items: WithdrawalListItem[]; total: number; page?: number; totalPages: number; summary?: WithdrawalListSummary }; error?: { message?: string } };
      if (!isActiveRef.current || requestEpoch !== listEpochRef.current) return;
      if (!response.ok || !body.data) throw new Error(body.error?.message ?? t("withdrawals.errors.loadRequests"));
      setItems(body.data.items);
      setTotal(body.data.total);
      setTotalPages(body.data.totalPages);
      setSummary(body.data.summary ?? null);
      if (typeof body.data.page === "number" && body.data.page !== page) {
        setPage(body.data.page);
      }
      setReferenceNow(Date.now());
    } catch (loadError) {
      if (!isActiveRef.current || requestEpoch !== listEpochRef.current) return;
      if (signal) throw loadError;
      const message = loadError instanceof Error && loadError.name !== "AbortError"
        ? loadError.message
        : t("withdrawals.errors.loadRequests");
      showFeedback("error", message);
    } finally {
      signal?.removeEventListener("abort", onExternalAbort);
      window.clearTimeout(timeout);
      // Clear loading when either the latest manual load finishes or a newer background refresh supersedes it.
      if (isActiveRef.current && (
        (isManual && requestEpoch >= manualLoadEpochRef.current)
        || (!isManual && requestEpoch === listEpochRef.current)
      )) {
        setLoading(false);
      }
    }
  }, [debouncedSearch, page, pageSize, risk, showFeedback, status, t]);

  const reviewRefresh = useVisibleReviewRefresh({ enabled: true, onRefresh: loadList });

  useEffect(() => { queueMicrotask(() => { void loadList(); }); }, [loadList]);

  const displayStatus = (value: string | null | undefined) => value
    ? t(ENUM_VALUE_KEYS[value] ?? "withdrawals.status.unknown")
    : t("withdrawals.status.notAssessed");
  const formatAge = (createdAt: string) => {
    const createdAtTime = new Date(createdAt).getTime();
    const hours = Math.max(0, Math.floor(((referenceNow ?? createdAtTime) - createdAtTime) / 3_600_000));
    if (hours < 1) return t("withdrawals.age.lessThanHour");
    if (hours < 24) return t("withdrawals.age.hours", { count: hours });
    return t("withdrawals.age.daysHours", { days: Math.floor(hours / 24), hours: hours % 24 });
  };

  const visiblePayoutValue = items.reduce((sum, item) => sum + item.amountSen, 0);
  const visibleHighRisk = items.filter((item) => item.riskLevel === "high").length;
  const visibleOverdue = items.filter((item) => item.status === "overdue").length;

  return (
    <AdminPageShell>
      <AdminPageHeader
        eyebrow={<><ShieldCheck size={14} /> {t("withdrawals.header.eyebrow")}</>}
        title={t("withdrawals.header.title")}
        actions={<div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span role="status">{reviewRefresh.hasRefreshError ? t("reviewRefresh.stale") : t("dashboard.lastRefreshed")} · {referenceNow ? new Date(referenceNow).toLocaleTimeString(locale) : "—"}</span>
          <Button type="button" size="sm" variant="outline" onClick={reviewRefresh.refresh}>
            <RefreshCw size={14} /> {t("actions.refresh")}
          </Button>
        </div>}
      />

      <div aria-label={t("withdrawals.accessibility.reviewSummary")}>
        <AdminMetricGrid items={[
          { label: t("withdrawals.metrics.needsAction"), value: summary?.totalMatching ?? total },
          { label: t("withdrawals.metrics.pendingPayoutValue"), value: formatMYRFromSen(summary?.totalAmountSen ?? visiblePayoutValue, locale) },
          { label: t("withdrawals.metrics.highRisk"), value: summary?.highRiskCount ?? visibleHighRisk },
          { label: t("withdrawals.metrics.overdue"), value: summary?.overdueCount ?? visibleOverdue },
        ]} />
      </div>

      <AdminFilterBar>
        <div className="relative min-w-[220px] flex-1"><Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" /><input value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); setPage(1); setDebouncedSearch(search.trim()); } }} placeholder={t("withdrawals.filters.searchCustomerOrEmail")} className={`${adminFilterControlClassName} w-full pl-9`} /></div>
        <select value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }} className={adminFilterControlClassName}><option value="">{t("withdrawals.filters.allStatuses")}</option>{STATUS_OPTIONS.map((item) => <option key={item.value} value={item.value}>{t(item.labelKey)}</option>)}</select>
        <select value={risk} onChange={(event) => { setRisk(event.target.value); setPage(1); }} className={adminFilterControlClassName}><option value="">{t("withdrawals.filters.allRiskLevels")}</option><option value="low">{t("withdrawals.risk.low")}</option><option value="review">{t("withdrawals.risk.review")}</option><option value="high">{t("withdrawals.risk.high")}</option></select>
        <select value={pageSize} onChange={(event) => { setPageSize(Number(event.target.value) as (typeof PAGE_SIZES)[number]); setPage(1); }} className={adminFilterControlClassName}>{PAGE_SIZES.map((size) => <option key={size} value={size}>{t("withdrawals.filters.perPage", { count: size })}</option>)}</select>
      </AdminFilterBar>

      <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-[0_1px_10px_rgba(1,0,102,0.06)]">
        <div className="border-b border-border px-5 py-4"><h2 className="font-bold text-foreground">{t("withdrawals.queue.title", { count: total })}</h2></div>
        <div className="hidden overflow-x-auto lg:block">
          <div className="min-w-[940px]">
            <div className="grid grid-cols-[minmax(210px,1.35fr)_120px_145px_150px_120px_145px_32px] items-center gap-4 border-b border-border bg-muted/30 px-5 py-3 text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground"><span>{t("withdrawals.table.customer")}</span><span>{t("withdrawals.table.amount")}</span><span>{t("withdrawals.table.riskPriority")}</span><span>{t("withdrawals.table.approvalProgress")}</span><span>{t("withdrawals.table.ageSla")}</span><span>{t("withdrawals.table.status")}</span><span aria-hidden="true" /></div>
            {loading && items.length === 0 ? <div className="p-8 text-center text-sm text-muted-foreground">{t("withdrawals.loading")}</div> : items.length === 0 ? <EmptyState title={t("withdrawals.empty.noRequests")} /> : <div className="divide-y divide-border">{items.map((item) => <WithdrawalReviewQueueRow key={item.id} item={item} locale={locale} t={(key, options) => t(key, options)} formatAmount={formatMYRFromSen} formatAge={formatAge} displayStatus={displayStatus} />)}</div>}
          </div>
        </div>
        <div className="space-y-3 p-3 lg:hidden">
          {loading && items.length === 0 ? <div className="p-8 text-center text-sm text-muted-foreground">{t("withdrawals.loading")}</div> : items.length === 0 ? <EmptyState title={t("withdrawals.empty.noRequests")} /> : items.map((item) => <WithdrawalReviewQueueRow key={item.id} item={item} locale={locale} t={(key, options) => t(key, options)} formatAmount={formatMYRFromSen} formatAge={formatAge} displayStatus={displayStatus} compact />)}
        </div>
        <Pagination currentPage={page} totalPages={totalPages} totalItems={total} pageSize={pageSize} onPageChange={setPage} disabled={loading} className="mt-0 border-t border-border px-5 py-3" />
      </section>
    </AdminPageShell>
  );
}
