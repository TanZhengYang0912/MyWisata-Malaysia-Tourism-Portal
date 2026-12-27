"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ChevronRight, RefreshCw, Megaphone, Save, Search } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Pagination } from "@/components/shared/pagination";
import { AdminFilterBar, adminFilterControlClassName } from "@/components/admin/filter-bar";
import { AdminMetricGrid, AdminPageHeader, AdminPageShell } from "@/components/admin/admin-page-shell";
import { AdminHubTabs } from "@/components/admin/hub-tabs";
import { EmptyState } from "@/components/shared/empty-state";
import { StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useActionFeedback } from "@/components/providers/action-feedback";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { EventPromotionReview } from "@/components/admin/event-promotion-review";

import { useVisibleReviewRefresh } from "@/hooks/use-visible-review-refresh";
import { ReviewRefreshStatus } from "@/components/admin/review-refresh-status";

interface AdminEventPromotion {
  id: string;
  vendorId: string;
  vendorName: string;
  title: string;
  startDate: string;
  endDate: string;
  status: "pending" | "approved" | "paid" | "rejected" | "changes_requested" | "paused";
  createdAt: string;
}

type StatusFilter = "all" | AdminEventPromotion["status"];

export default function AdminEventPromotionsPage() {
  const { t } = useTranslation("admin");
  const { showFeedback } = useActionFeedback();
  const [promotions, setPromotions] = useState<AdminEventPromotion[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("pending");
  const [costPerDayRm, setCostPerDayRm] = useState("100");
  const [maxConcurrent, setMaxConcurrent] = useState("4");
  const [savingCost, setSavingCost] = useState(false);

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  // null until the first successful load, so the stat cards never show a fake 0.
  const [counts, setCounts] = useState<Record<string, number> | null>(null);
  const [reviewId, setReviewId] = useState<string | null>(null);

  const load = useCallback(async (signal?: AbortSignal) => {
    if (!signal) setLoading(true);
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize), search });
      if (statusFilter !== "all") params.set("status", statusFilter);
      const response = await fetch(`/api/admin/event-promotions?${params}`, { cache: "no-store", signal });
      if (response.status === 401 || response.status === 403) { setPromotions([]); throw Object.assign(new Error(t("reviewRefresh.denied")), { status: response.status }); }
      if (response.status === 403 || response.status === 401) setPromotions([]);
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error?.message ?? t("eventPromotions.errors.load"));
      setPromotions(body.data?.promotions ?? []);
      setTotal(body.data?.total ?? 0);
      setTotalPages(body.data?.totalPages ?? 0);
      setCounts(body.data?.counts ?? {});
      if (body.data?.page && body.data.page !== page) setPage(body.data.page);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("eventPromotions.errors.load"));
      if (signal) throw err;
    } finally {
      if (!signal) setLoading(false);
    }
  }, [t, page, pageSize, search, statusFilter]);

  const loadSettings = useCallback(async () => {
    try {
      const response = await fetch("/api/admin/event-promotion-settings", { cache: "no-store" });
      const body = await response.json().catch(() => ({}));
      if (response.ok && typeof body.data?.costPerDaySen === "number") {
        setCostPerDayRm((body.data.costPerDaySen / 100).toString());
      }
      if (response.ok && typeof body.data?.maxConcurrent === "number") {
        setMaxConcurrent(body.data.maxConcurrent.toString());
      }
    } catch {
      // Keep the defaults (RM100/day, 4 concurrent) on failure.
    }
  }, []);

  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { void Promise.resolve().then(() => loadSettings()); }, [loadSettings]);

  async function saveSettings() {
    const rm = Number(costPerDayRm);
    const cap = Number(maxConcurrent);
    if (!Number.isFinite(rm) || rm < 0 || !Number.isInteger(cap) || cap < 1) {
      showFeedback("error", t("eventPromotions.settings.invalid"));
      return;
    }
    setSavingCost(true);
    try {
      const response = await fetch("/api/admin/event-promotion-settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ costPerDaySen: Math.round(rm * 100), maxConcurrent: cap }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error?.message ?? t("eventPromotions.settings.saveError"));
      showFeedback("success", t("eventPromotions.settings.saved"));
    } catch (err) {
      showFeedback("error", err instanceof Error ? err.message : t("eventPromotions.settings.saveError"));
    } finally {
      setSavingCost(false);
    }
  }

  const visible = promotions;
  const metric = (key: string) => counts
    ? counts[key] ?? 0
    : loading ? <span aria-hidden="true" className="inline-block h-7 w-10 animate-pulse rounded-md bg-muted align-middle motion-reduce:animate-none" /> : "—";
  const reviewRefresh = useVisibleReviewRefresh({ enabled: true, onRefresh: load });

  return (
    <AdminPageShell>
      <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground"><Button type="button" size="sm" variant="outline" onClick={reviewRefresh.refresh}>{t("actions.refresh")}</Button><ReviewRefreshStatus refresh={reviewRefresh} /></div>
      <AdminPageHeader
        eyebrow={<><Megaphone size={18} /> {t("eventPromotions.eyebrow")}</>}
        title={t("eventPromotions.title")}
      />
      <AdminHubTabs />
      {error && <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{error}</p>}

      <section className="flex flex-wrap items-end gap-3 rounded-xl border border-border bg-card p-4">
        <label htmlFor="event-promotion-cost-per-day" className="min-w-[200px] flex-1">
          <span className="mb-1 block text-xs font-semibold text-muted-foreground">{t("eventPromotions.settings.costPerDay")}</span>
          <span className="relative block max-w-[160px]">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-muted-foreground">{t("eventPromotions.settings.currencyPrefix")}</span>
            <input
              id="event-promotion-cost-per-day"
              type="number"
              min={0}
              step={0.01}
              value={costPerDayRm}
              onChange={(event) => setCostPerDayRm(event.target.value)}
              className={`${adminFilterControlClassName} w-full pl-9`}
            />
          </span>
        </label>
        <label htmlFor="event-promotion-max-concurrent" className="min-w-[200px] flex-1">
          <span className="mb-1 block text-xs font-semibold text-muted-foreground">{t("eventPromotions.settings.maxConcurrent")}</span>
          <input
            id="event-promotion-max-concurrent"
            type="number"
            min={1}
            step={1}
            value={maxConcurrent}
            onChange={(event) => setMaxConcurrent(event.target.value)}
            className={`${adminFilterControlClassName} w-full max-w-[160px]`}
          />
        </label>
        <Button type="button" size="sm" disabled={savingCost} onClick={() => void saveSettings()}>
          <Save size={14} aria-hidden="true" /> {t("eventPromotions.settings.save")}
        </Button>
      </section>

      <AdminMetricGrid items={[
        { label: t("eventPromotions.metrics.pending"), value: metric("pending"), active: statusFilter === "pending", onClick: () => { setStatusFilter("pending"); setPage(1); } },
        { label: t("eventPromotions.metrics.changesRequested"), value: metric("changes_requested"), active: statusFilter === "changes_requested", onClick: () => { setStatusFilter("changes_requested"); setPage(1); } },
        { label: t("eventPromotions.metrics.approved"), value: metric("approved"), active: statusFilter === "approved", onClick: () => { setStatusFilter("approved"); setPage(1); } },
        { label: t("eventPromotions.metrics.paid"), value: metric("paid"), active: statusFilter === "paid", onClick: () => { setStatusFilter("paid"); setPage(1); } },
        { label: t("eventPromotions.metrics.total"), value: metric("all"), active: statusFilter === "all", onClick: () => { setStatusFilter("all"); setPage(1); } },
      ]} />

      <AdminFilterBar>
        <label className="relative min-w-[220px] flex-1">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder={t("eventPromotions.filters.search")} aria-label={t("eventPromotions.filters.search")} className={`${adminFilterControlClassName} w-full pl-9`} />
        </label>
        <select value={statusFilter} onChange={(event) => { setStatusFilter(event.target.value as StatusFilter); setPage(1); }} aria-label={t("eventPromotions.filters.status")} className={adminFilterControlClassName}>
          <option value="all">{t("eventPromotions.filters.allStatuses")}</option>
          <option value="pending">{t("eventPromotions.status.pending")}</option>
          <option value="changes_requested">{t("eventPromotions.status.changesRequested")}</option>
          <option value="approved">{t("eventPromotions.status.approved")}</option>
          <option value="paid">{t("eventPromotions.status.paid")}</option>
          <option value="paused">{t("eventPromotions.status.paused")}</option>
          <option value="rejected">{t("eventPromotions.status.rejected")}</option>
        </select>
        <select aria-label={t("catalogue.pagination.pageSize")} className={adminFilterControlClassName} value={pageSize} onChange={(event) => { setPageSize(Number(event.target.value)); setPage(1); }}>{[10,25,50].map(size => <option key={size} value={size}>{t("ui.pagination.perPage", { count: size })}</option>)}</select>
        <Button variant="outline" onClick={() => void load()} disabled={loading}><RefreshCw size={14} />{t("actions.refresh")}</Button>
      </AdminFilterBar>

      <section className="overflow-hidden rounded-2xl border border-border bg-card">
        {loading ? (
          <p className="p-8 text-center text-sm text-muted-foreground">{t("eventPromotions.loading")}</p>
        ) : visible.length === 0 ? (
          <EmptyState icon={<Megaphone size={28} />} title={t("eventPromotions.empty.title")} description={t("eventPromotions.empty.description")} />
        ) : (
          <div className="divide-y divide-border">
            {visible.map((promotion) => (
              <Link
                key={promotion.id}
                href={`/admin/event-promotions/${promotion.id}`}
                // A plain click reviews in a dialog; new-tab clicks still open the detail page.
                onClick={(event) => { if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return; event.preventDefault(); setReviewId(promotion.id); }}
                className="vp-row-interactive flex items-center justify-between gap-3 px-5 py-4"
              >
                <div className="min-w-0">
                  <p className="truncate font-semibold text-foreground">{promotion.title}</p>
                  <p className="text-xs text-muted-foreground">
                    {promotion.vendorName} · {promotion.startDate === promotion.endDate ? promotion.startDate : `${promotion.startDate} – ${promotion.endDate}`}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  <StatusBadge status={promotion.status} />
                  <ChevronRight size={16} className="text-muted-foreground" aria-hidden="true" />
                </div>
              </Link>
            ))}
          </div>
        )}
        <Pagination currentPage={page} totalPages={totalPages} totalItems={total} pageSize={pageSize} onPageChange={setPage} disabled={loading} className="mt-0 border-t border-border px-5 py-3" />
      </section>
      <Dialog open={Boolean(reviewId)} onOpenChange={(open) => { if (!open) setReviewId(null); }}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain sm:max-w-4xl">
          <DialogTitle className="sr-only">{t("eventPromotions.reviewHeading")}</DialogTitle>
          {reviewId && <EventPromotionReview id={reviewId} onDone={() => void load()} />}
        </DialogContent>
      </Dialog>
    </AdminPageShell>
  );
}
