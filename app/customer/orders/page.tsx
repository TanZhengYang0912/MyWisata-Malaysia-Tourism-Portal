"use client";

import { useTranslation } from "react-i18next";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { CalendarDays, ChevronRight, Clock3, Package, ReceiptText, X } from "lucide-react";
import { Pagination } from "@/components/shared/pagination";
import { useAuth } from "@/components/providers/auth";
import { productImageUrl } from "@/lib/storage/product-image";
import { supabase } from "@/backend/supabase";
import { EmptyState } from "@/components/shared/empty-state";
import { STATUS_LABEL_KEYS } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DiscoveryToolbar } from "@/components/customer/discovery-filters";
import type { Order, Outlet } from "@/backend/core/types";
import { activityHref } from "@/lib/customer/activity-navigation";
import { CustomerPageShell, CustomerPageTitle } from "@/components/customer/customer-page-shell";
import { MyPassTrigger } from "@/components/customer/my-pass-dialog";
import { formatMYR } from "@/lib/i18n/format";
import { getMalaysiaDateRangeDefaults } from "@/lib/datetime/date-input";
import { formatOrderReference } from "@/lib/checkout/order-reference";
import { isInvalidMalaysiaDateRange } from "@/lib/datetime/malaysia";

import { useVisibleReviewRefresh } from "@/hooks/use-visible-review-refresh";

type OrderFilterStatus = "all" | "PAID" | "COMPLETED" | "CANCELLED" | "REFUNDED" | "PENDING_PAYMENT";
type OrderFilterType = "all" | "booking" | "product" | "mixed";

const STATUS_OPTIONS: { value: OrderFilterStatus; key: string }[] = [
  { value: "all", key: "ui.orders.allStatuses" },
  { value: "PAID", key: "ui.orders.paid" },
  { value: "COMPLETED", key: "ui.orders.completed" },
  { value: "PENDING_PAYMENT", key: "ui.orders.pendingPayment" },
  { value: "CANCELLED", key: "ui.orders.cancelled" },
  { value: "REFUNDED", key: "ui.orders.refunded" },
];
const PAGE_SIZE = 10;

function orderType(order: Order): Exclude<OrderFilterType, "all"> {
  const hasBooking = order.items.some((item) => Boolean(item.slotStartsAt));
  const hasProduct = order.items.some((item) => !item.slotStartsAt);
  return hasBooking && hasProduct ? "mixed" : hasBooking ? "booking" : "product";
}
function typeLabelKey(type: Exclude<OrderFilterType, "all">) {
  return type === "mixed" ? "ui.orders.mixedOrder" : type === "booking" ? "ui.orders.bookingOrder" : "ui.orders.productOrder";
}
function dateLabel(value: string, locale: string) {
  return new Date(value).toLocaleDateString(locale === "en" ? "en-MY" : locale, { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kuala_Lumpur" });
}
function OrderStatusDot({ status, refundedLabel }: { status: string; refundedLabel: string }) {
  const { t } = useTranslation("common");
  const label = status === "REFUNDED"
    ? refundedLabel
    : (STATUS_LABEL_KEYS[status] ? t(STATUS_LABEL_KEYS[status]) : status);
  const tone = status === "PAID" || status === "COMPLETED"
    ? { dot: "bg-emerald-600/80 dark:bg-emerald-400", text: "text-emerald-800/90 dark:text-emerald-300" }
    : status === "PENDING_PAYMENT"
      ? { dot: "bg-amber-500/85 dark:bg-amber-400", text: "text-amber-800/90 dark:text-amber-300" }
      : status === "CANCELLED"
        ? { dot: "bg-rose-500/75 dark:bg-rose-400", text: "text-rose-800/80 dark:text-rose-300" }
        : { dot: "bg-slate-400", text: "text-muted-foreground" };

  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${tone.text}`}>
      <span className={`size-1.5 shrink-0 rounded-full ${tone.dot}`} aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

export default function OrdersPage() {
  const { t: tCustomer, i18n } = useTranslation("customer");
  const { currentUser } = useAuth();
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<OrderFilterStatus>("all");
  const [type, setType] = useState<OrderFilterType>("all");
  const [outletId, setOutletId] = useState("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [filtersOpen, setFiltersOpen] = useState(false);
  type Snapshot = { owner: string; key: string; orders: Order[]; outlets: Pick<Outlet, "id" | "name">[]; total: number; page: number; stats: { total: number; paid: number; bookings: number } };
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [failureKey, setFailureKey] = useState<string | null>(null);
  const invalidDateRange = Boolean(from && to && isInvalidMalaysiaDateRange(from, to));
  const owner = currentUser?.id ?? "";
  const requestKey = JSON.stringify([owner, query, status, type, outletId, from, to, page]);
  const currentKey = useRef(requestKey);
  useEffect(() => { currentKey.current = requestKey; }, [requestKey]);
  const { refresh } = useVisibleReviewRefresh({
    enabled: Boolean(owner) && !invalidDateRange,
    identityKey: owner,
    intervalMs: null,
    initialRefresh: true,
    coalesceMs: 150,
    refreshKey: requestKey,
    onRefresh: async (signal) => {
      const key = requestKey;
      const params = new URLSearchParams({ query, status, type, outletId, from, to, page: String(page) });
      try {
        const response = await fetch(`/api/customer/orders?${params}`, { signal, cache: "no-store" });
        if (!response.ok) throw Object.assign(new Error("orders_unavailable"), { status: response.status });
        const payload = await response.json();
        if (signal.aborted || currentKey.current !== key) return;
        setSnapshot({ ...payload.data, owner, key });
        setFailureKey(null);
      } catch (error) {
        if (!signal.aborted && currentKey.current === key) setFailureKey(key);
        throw error;
      }
    },
  });
  useEffect(() => {
    if (!owner) return;
    const channel = supabase.channel(`customer-orders-${owner}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "orders", filter: `user_id=eq.${owner}` }, refresh)
      .on("postgres_changes", { event: "*", schema: "public", table: "bookings", filter: `customer_id=eq.${owner}` }, refresh)
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [owner, refresh]);
  const data = snapshot?.owner === owner ? snapshot : null;
  const currentData = data?.key === requestKey ? data : null;
  const outlets = data?.outlets ?? [];
  const outletMap = useMemo(() => new Map((data?.outlets ?? []).map((outlet) => [outlet.id, outlet])), [data?.outlets]);
  const error = failureKey === requestKey ? tCustomer("ui.orders.loadError") : "";
  const total = currentData?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const visiblePage = currentData?.page ?? 1;
  const pagedOrders = currentData?.orders ?? [];
  const stats = data?.stats ?? { total: 0, paid: 0, bookings: 0 };
  const loading = !currentData && !error && !invalidDateRange;

  function primeDateRange() {
    const defaults = getMalaysiaDateRangeDefaults();
    setFrom((value) => value || defaults.from);
    setTo((value) => value || defaults.to);
    setPage(1);
  }

  function clearFilters() { setPage(1); setQuery(""); setStatus("all"); setType("all"); setOutletId("all"); setFrom(""); setTo(""); }
  const hasFilters = Boolean(query || status !== "all" || type !== "all" || outletId !== "all" || from || to);
  const activeFilterCount = [status !== "all", type !== "all", outletId !== "all", Boolean(from), Boolean(to)].filter(Boolean).length;

  return (
    <div className="min-h-full bg-background">
      <CustomerPageTitle
        eyebrow={tCustomer("accountGroups.paymentsVerification")}
        title={tCustomer("ui.orders.title")}
        description={data ? (
          <span className="flex flex-wrap items-center gap-x-2 gap-y-2.5 text-xs text-muted-foreground *:trim-text">
            <span>
              <span className="tabular-nums font-semibold text-foreground">{stats.total}</span> {tCustomer("ui.orders.summaryOrders")}
            </span>
            <span className="text-muted-foreground/40" aria-hidden="true">·</span>
            <span>
              <span className="tabular-nums font-semibold text-foreground">{stats.paid}</span> {tCustomer("ui.orders.summaryPaid")}
            </span>
            <span className="text-muted-foreground/40" aria-hidden="true">·</span>
            <span>
              <span className="tabular-nums font-semibold text-foreground">{stats.bookings}</span> {tCustomer("ui.orders.summaryBookings")}
            </span>
          </span>
        ) : undefined}
        actions={(
          <>
            {currentUser && <MyPassTrigger />}
            <Link
              href={activityHref("itinerary")}
              className="inline-flex h-9 items-center rounded-full border border-slate-200/90 bg-white px-4 text-xs font-medium text-foreground shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition hover:border-slate-300 hover:bg-slate-50 active:scale-[0.98] dark:border-border dark:bg-secondary/60 dark:hover:bg-secondary"
            >
              {tCustomer("ui.calendar.viewItinerary")}
            </Link>
            <Link
              href="/customer"
              className="inline-flex h-9 items-center rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground shadow-[0_4px_12px_-4px_rgba(1,0,102,0.35)] transition hover:bg-primary/90 active:scale-[0.98]"
            >
              {tCustomer("ui.actions.continueExploring")}
            </Link>
          </>
        )}
      />
      <CustomerPageShell wide className="pt-0 sm:pt-0">

        {/* Underline Status Tabs — 1-click filtering without opening drawer */}
        <div>
          <nav
            aria-label={tCustomer("ui.labels.status")}
            className="-mt-3 flex items-center gap-6 overflow-x-auto border-b border-slate-200/80 hide-scrollbar dark:border-border"
          >
            {STATUS_OPTIONS.map((option) => {
              const active = status === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => { setStatus(option.value); setPage(1); }}
                  className={`relative shrink-0 cursor-pointer whitespace-nowrap trim-text pt-3 pb-4 text-sm transition-colors focus-visible:outline-none focus-visible:text-primary ${
                    active
                      ? "font-semibold text-primary"
                      : "font-medium text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <span>{tCustomer(option.key)}</span>
                  {active && (
                    <span className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-primary" aria-hidden="true" />
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Search & Filter Drawer */}
        <Dialog open={filtersOpen} onOpenChange={setFiltersOpen}>
          <DiscoveryToolbar
            className="mt-4"
            query={query}
            onQueryChange={(value) => { setQuery(value); setPage(1); }}
            placeholder={tCustomer("ui.orders.search")}
            searchLabel={tCustomer("ui.orders.search")}
            maxLength={200}
            filterCount={activeFilterCount}
            labels={{ filters: tCustomer("ui.orders.filters") }}
          />
          <DialogContent
            id="order-filters"
            aria-describedby={undefined}
            className="fixed inset-y-0 right-0 left-auto top-0 z-50 flex h-dvh max-h-dvh w-full max-w-[420px] translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden rounded-none border-y-0 border-r-0 bg-white p-0 shadow-2xl duration-200 data-[state=open]:slide-in-from-right data-[state=closed]:slide-out-to-right dark:bg-card sm:max-w-[420px]"
          >
            <DialogHeader className="shrink-0 border-b border-slate-100 px-6 py-5 pr-14 dark:border-border/60">
              <DialogTitle className="text-base font-semibold text-foreground">{tCustomer("ui.orders.filters")}</DialogTitle>
            </DialogHeader>
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-6">
              <label className="block text-xs font-medium text-muted-foreground">
                <span>{tCustomer("ui.labels.status")}</span>
                <select
                  value={status}
                  onChange={(event) => { setStatus(event.target.value as OrderFilterStatus); setPage(1); }}
                  aria-label={tCustomer("ui.labels.status")}
                  className="mt-1.5 h-10 w-full rounded-xl border border-slate-200/90 bg-white px-3 text-sm text-foreground outline-none transition focus:border-primary dark:border-border dark:bg-secondary/40"
                >
                  {STATUS_OPTIONS.map((option) => <option key={option.value} value={option.value}>{tCustomer(option.key)}</option>)}
                </select>
              </label>
              <label className="block text-xs font-medium text-muted-foreground">
                <span>{tCustomer("ui.orders.allTypes")}</span>
                <select
                  value={type}
                  onChange={(event) => { setType(event.target.value as OrderFilterType); setPage(1); }}
                  aria-label={tCustomer("ui.orders.allTypes")}
                  className="mt-1.5 h-10 w-full rounded-xl border border-slate-200/90 bg-white px-3 text-sm text-foreground outline-none transition focus:border-primary dark:border-border dark:bg-secondary/40"
                >
                  <option value="all">{tCustomer("ui.orders.allTypes")}</option>
                  <option value="booking">{tCustomer("ui.orders.bookingOrder")}</option>
                  <option value="product">{tCustomer("ui.orders.productOrder")}</option>
                  <option value="mixed">{tCustomer("ui.orders.mixedOrder")}</option>
                </select>
              </label>
              <label className="block text-xs font-medium text-muted-foreground">
                <span>{tCustomer("ui.orders.allOutlets")}</span>
                <select
                  value={outletId}
                  onChange={(event) => { setOutletId(event.target.value); setPage(1); }}
                  aria-label={tCustomer("ui.orders.allOutlets")}
                  className="mt-1.5 h-10 w-full rounded-xl border border-slate-200/90 bg-white px-3 text-sm text-foreground outline-none transition focus:border-primary dark:border-border dark:bg-secondary/40"
                >
                  <option value="all">{tCustomer("ui.orders.allOutlets")}</option>
                  {outlets.map((outlet) => <option key={outlet.id} value={outlet.id}>{outlet.name}</option>)}
                </select>
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="block text-xs font-medium text-muted-foreground">
                  <span>{tCustomer("ui.orders.fromDate")}</span>
                  <input
                    type="date"
                    value={from}
                    onFocus={primeDateRange}
                    onChange={(event) => { setFrom(event.target.value); setPage(1); }}
                    aria-label={tCustomer("ui.orders.fromDate")}
                    className="mt-1.5 h-10 w-full rounded-xl border border-slate-200/90 bg-white px-3 text-sm text-foreground outline-none transition focus:border-primary dark:border-border dark:bg-secondary/40"
                  />
                </label>
                <label className="block text-xs font-medium text-muted-foreground">
                  <span>{tCustomer("ui.orders.toDate")}</span>
                  <input
                    type="date"
                    value={to}
                    onFocus={primeDateRange}
                    onChange={(event) => { setTo(event.target.value); setPage(1); }}
                    aria-label={tCustomer("ui.orders.toDate")}
                    className="mt-1.5 h-10 w-full rounded-xl border border-slate-200/90 bg-white px-3 text-sm text-foreground outline-none transition focus:border-primary dark:border-border dark:bg-secondary/40"
                  />
                </label>
              </div>
              {invalidDateRange && <p role="alert" className="text-xs font-medium text-destructive">{tCustomer("ui.orders.invalidDateRange")}</p>}
            </div>
            <div className="flex shrink-0 items-center gap-4 border-t border-slate-100 bg-white px-6 py-4 dark:border-border/60 dark:bg-card">
              <button
                type="button"
                onClick={clearFilters}
                className="cursor-pointer px-1 py-1.5 text-xs font-semibold text-muted-foreground transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
              >
                {tCustomer("ui.actions.clearFilters")}
              </button>
              <Button type="button" className="h-10 flex-1 font-semibold" disabled={invalidDateRange} onClick={() => setFiltersOpen(false)}>
                {currentData ? tCustomer("ui.explore.showResultsCount", { count: total }) : tCustomer("ui.actions.apply")}
              </Button>
            </div>
          </DialogContent>
        </Dialog>

        {invalidDateRange && (
          <p role="alert" className="mt-3 rounded-2xl border border-destructive/25 bg-destructive/5 px-4 py-3 text-sm text-destructive">
            {tCustomer("ui.orders.invalidDateRange")}
          </p>
        )}

        {error && (
          <div role="alert" className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-destructive/25 bg-destructive/5 px-4 py-3 text-sm text-destructive">
            <span>{error}</span>
            <Button type="button" variant="outline" size="sm" onClick={refresh}>{tCustomer("ui.actions.retry")}</Button>
          </div>
        )}

        {/* Result count + clear filters + sort label */}
        {(currentData || hasFilters) && (
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 px-1">
            <div className="flex flex-wrap items-center gap-3">
              {currentData && (
                <p className="text-xs font-medium text-muted-foreground">
                  {tCustomer("ui.orders.found", { count: total })}
                </p>
              )}
              {hasFilters && (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-slate-100/90 px-2.5 py-1 text-xs font-medium text-foreground transition hover:bg-slate-200/80 dark:bg-secondary/60 dark:hover:bg-secondary"
                >
                  <X size={12} aria-hidden="true" />
                  <span>{tCustomer("ui.actions.clearFilters")}</span>
                </button>
              )}
            </div>
            <span className="hidden items-center gap-1.5 text-xs text-muted-foreground sm:inline-flex">
              <Clock3 size={13} aria-hidden="true" />
              <span>{tCustomer("ui.labels.newestFirst")}</span>
            </span>
          </div>
        )}

        {/* Unified Single-Layer White Order Ledger */}
        {loading ? (
          <div role="status" className="mt-4 overflow-hidden rounded-2xl border border-slate-200/80 bg-white divide-y divide-slate-100 dark:border-border dark:bg-card dark:divide-border/60">
            <p className="px-6 py-10 text-center text-sm text-muted-foreground">{tCustomer("ui.states.loading")}</p>
          </div>
        ) : error && !currentData ? null : invalidDateRange ? null : total === 0 ? (
          <div className="mt-5">
            <EmptyState
              icon={<Package size={40} />}
              title={hasFilters ? tCustomer("ui.orders.noMatch") : tCustomer("ui.states.noOrders")}
              description={hasFilters ? tCustomer("ui.orders.tryFilters") : tCustomer("ui.orders.emptyDescription")}
              action={hasFilters
                ? <Button variant="outline" onClick={clearFilters}>{tCustomer("ui.actions.clearFilters")}</Button>
                : <Link href="/customer"><Button>{tCustomer("ui.actions.viewExperiences")}</Button></Link>}
            />
          </div>
        ) : (
          <>
            <div className="mt-3 overflow-hidden rounded-2xl border border-slate-200/80 bg-white divide-y divide-slate-100 dark:border-border dark:bg-card dark:divide-border/60">
              {pagedOrders.map((order) => {
                const kind = orderType(order);
                const orderOutlets = [...new Set(order.items.map((item) => outletMap.get(item.outletId)?.name).filter(Boolean))];
                const primaryItem = order.items.find((item) => item.imageUrl) ?? order.items[0];
                const itemQtyCount = order.items.reduce((sum, item) => sum + item.qty, 0);

                return (
                  <Link
                    key={order.id}
                    href={`/customer/orders/${order.id}`}
                    className="group flex flex-col gap-3 px-4 py-4 transition-colors hover:bg-slate-50/80 focus-visible:bg-slate-50/80 focus-visible:outline-none dark:hover:bg-muted/25 dark:focus-visible:bg-muted/25 sm:flex-row sm:items-center sm:gap-5 sm:px-6 sm:py-4.5"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-4">
                      <div className="relative h-14 w-14 shrink-0 overflow-hidden rounded-xl bg-slate-100 text-muted-foreground dark:bg-secondary sm:h-16 sm:w-16">
                        {primaryItem?.imageUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={productImageUrl(primaryItem.imageUrl) || ""}
                            alt={primaryItem.activityName}
                            loading="lazy"
                            className="h-full w-full object-cover transition duration-500 group-hover:scale-105"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center">
                            {kind === "booking"
                              ? <CalendarDays size={22} className="opacity-70" />
                              : kind === "mixed"
                                ? <ReceiptText size={22} className="opacity-70" />
                                : <Package size={22} className="opacity-70" />}
                          </div>
                        )}
                        {order.items.length > 1 && (
                          <span className="absolute bottom-1 right-1 rounded-md bg-slate-900/75 px-1.5 py-0.5 text-[10px] font-semibold text-white backdrop-blur-xs">
                            +{order.items.length - 1}
                          </span>
                        )}
                      </div>

                      <div className="min-w-0 flex-1">
                        <p className="break-words text-[15px] font-semibold leading-snug text-foreground transition-colors group-hover:text-primary">
                          {order.items.slice(0, 2).map((item) => `${item.qty}× ${item.activityName}`).join(" · ")}
                          {order.items.length > 2 ? <span className="font-normal text-muted-foreground">{tCustomer("ui.orders.moreItems", { count: order.items.length - 2 })}</span> : ""}
                        </p>
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                          <span className="whitespace-nowrap font-[family-name:var(--font-mono)] text-[11.5px] font-medium text-foreground/75">
                            {formatOrderReference(order.id, order.displayId)}
                          </span>
                          <span className="text-muted-foreground/40" aria-hidden="true">·</span>
                          <span className="min-w-0 break-words">{orderOutlets.join(" · ") || tCustomer("ui.orders.marketplace")}</span>
                          <span className="hidden text-muted-foreground/40 md:inline" aria-hidden="true">·</span>
                          <span className="hidden md:inline">{tCustomer(typeLabelKey(kind))}</span>
                        </div>
                      </div>
                    </div>

                    {/* Right aligned status, date/count, price, chevron */}
                    <div className="flex items-center justify-between gap-4 border-t border-slate-100 pt-3 dark:border-border/50 sm:ml-auto sm:shrink-0 sm:justify-end sm:gap-6 sm:border-0 sm:pt-0">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 sm:flex-col sm:items-end sm:gap-0.5">
                        <OrderStatusDot status={order.status} refundedLabel={tCustomer("ui.orders.refunded")} />
                        <span className="tabular-nums text-xs text-muted-foreground">
                          {dateLabel(order.createdAt, i18n.resolvedLanguage || i18n.language)} · {tCustomer("ui.orders.itemCount", { count: itemQtyCount })}
                        </span>
                      </div>

                      <div className="flex items-center gap-2.5">
                        <span className="tabular-nums text-base font-bold text-foreground sm:min-w-[5.75rem] sm:text-right">
                          {formatMYR(order.total)}
                        </span>
                        <ChevronRight
                          size={16}
                          aria-hidden="true"
                          className="shrink-0 text-muted-foreground/50 transition-transform group-hover:translate-x-0.5 group-hover:text-primary"
                        />
                      </div>
                    </div>
                  </Link>
                );
              })}
            </div>

            <Pagination
              ariaLabel={tCustomer("ui.orders.paginationLabel")}
              currentPage={visiblePage}
              totalPages={pageCount}
              totalItems={total}
              pageSize={PAGE_SIZE}
              onPageChange={setPage}
            />
          </>
        )}
      </CustomerPageShell>
    </div>
  );
}
