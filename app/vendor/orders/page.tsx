"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslation } from "react-i18next";
import { BoxMinimalisticIcon } from "@solar-icons/react/linear/box-minimalistic";
import { CheckIcon } from "@solar-icons/react/linear/check";
import { CopyIcon } from "@solar-icons/react/linear/copy";
import { EyeIcon } from "@solar-icons/react/linear/eye";
import { QuestionCircleIcon } from "@solar-icons/react/linear/question-circle";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { StatusBadge } from "@/components/vendor/status-badge";
import { localizeVendorFallback } from "@/lib/vendor/localize-fallback";
import CompactThumbnail from "@/components/vendor/compact-thumbnail";
import { Pagination as SharedPagination } from "@/components/shared/pagination";
import BatchActionBar from "@/components/vendor/batch-action-bar";
import ActionConfirmationDialog from "@/components/vendor/action-confirmation-dialog";
import { useActionFeedback } from "@/components/providers/action-feedback";
import { useDebounce } from "@/hooks/use-debounce";
import { exportToCsv, fetchAllPages, generateCsvContent, downloadCsvFile, type CsvColumn } from "@/lib/export-csv";
import { productImageUrl } from "@/lib/storage/product-image";
import { formatMYR } from "@/lib/i18n/format";
import { formatDateTime } from "@/lib/i18n/format";
import { getMalaysiaTodayDate, malaysiaCsvDateTime } from "@/lib/datetime/malaysia";
import { DEFAULT_LOCALE, isAppLocale } from "@/lib/i18n/locale";
import type { StayBookingDetails } from "@/backend/core/types";
import CenteredDetailModal from "@/components/ui/centered-detail-modal";
import { VendorPageHeader } from "@/components/vendor/vendor-page-header";
import {
  MobilePageSelectionBar,
  PageSelectionCheckbox,
  VendorCustomerAvatar,
  VendorExportMenu,
} from "@/components/vendor/vendor-primitives";
import { FilterDateRange, FilterSegmented, isInvalidDateRange } from "@/components/vendor/compact-filter-bar";
import { VendorListFilters } from "@/components/vendor/vendor-list-filters";
import { VendorMobileRecordCard } from "@/components/vendor/mobile-record-card";
import {
  getBatchFulfilmentActions,
  getItemFulfilmentAction,
  getOrderFulfilmentAction,
  requiresQrScanBeforeFulfilment,
  type FulfilmentAction,
} from "@/lib/vendor/order-actions";
import { hasOpenBooking } from "@/lib/food/generic-fulfil-policy";
import { formatStayRange } from "@/lib/customer/booking-view";
import { requestErrorMessage } from "@/lib/request-error-message";

interface OrderItemData {
  id: string;
  order_id: string;
  product_name: string;
  variant_name: string | null;
  slot_starts_at: string | null;
  quantity: number;
  line_total: number;
  fulfil_status: string;
  food_fulfilment_mode?: "dine_in" | "takeaway" | null;
  food_qr_scanned_at?: string | null;
  retail_qr_scanned_at?: string | null;
  event_location_id?: string | null;
  event_listing_id?: string | null;
  stay_details?: StayBookingDetails | null;
  bookings?: Array<{ status: string }> | { status: string } | null;
  nights?: number | null;
  created_at: string;
  outlets?: { id?: string; name?: string; city?: string; state?: string };
  products?:
    | { cover_url?: string | null; product_type?: string | null; requires_booking?: boolean | null; categories?: { slug?: string } | { slug?: string }[] | null }
    | Array<{ cover_url?: string | null; product_type?: string | null; requires_booking?: boolean | null; categories?: { slug?: string } | { slug?: string }[] | null }>;
}
interface VendorOrderData {
  id: string;
  display_id?: string;
  status: string;
  paid_at?: string | null;
  completed_at?: string | null;
  created_at: string;
  users?:
    | { full_name?: string; email?: string; avatar_url?: string | null }
    | Array<{ full_name?: string; email?: string; avatar_url?: string | null }>;
  /** What the vendor sells the items for after vouchers; matches the Dashboard and Wallet. */
  vendor_total: number;
  vendor_items_subtotal: number;
  vendor_items: OrderItemData[];
  outlets_summary: string;
  vendor_fulfil_status: string;
  /** A customer asked for a refund: nothing may be handed over until it is decided. */
  refund_active?: boolean;
  product_summary: string;
}
interface Pagination {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

interface OrderFilters {
  q: string;
  fulfilStatus: string;
  orderStatus: string;
  from: string;
  to: string;
}

const EMPTY_FILTERS: OrderFilters = {
  q: "",
  fulfilStatus: "",
  orderStatus: "",
  from: "",
  to: "",
};

const ORDER_STATUS_OPTIONS = [
  "paid",
  "completed",
  "pending_payment",
  "cancelled",
  "refunded",
] as const;

const FULFILMENT_STATUS_OPTIONS = [
  "pending",
  "fulfilled",
  "cancelled",
] as const;

type ConfirmationTarget =
  | {
      kind: "order";
      order: VendorOrderData;
      action: FulfilmentAction;
      itemIds: string[];
      skippedCount: number;
    }
  | {
      kind: "item";
      orderId: string;
      item: OrderItemData;
      action: FulfilmentAction;
    }
  | {
      kind: "batch";
      action: FulfilmentAction;
      selectedOrderCount: number;
      eligibleCount: number;
      allFilteredSelected: boolean;
    };

function customerFor(order: VendorOrderData) {
  const customer = Array.isArray(order.users) ? order.users[0] : order.users;
  return customer || {};
}
function imageFor(item: OrderItemData) {
  const product = Array.isArray(item.products)
    ? item.products[0]
    : item.products;
  return productImageUrl(product?.cover_url) || undefined;
}
function categorySlugFor(item: OrderItemData) {
  const product = Array.isArray(item.products) ? item.products[0] : item.products;
  const category = Array.isArray(product?.categories) ? product.categories[0] : product?.categories;
  return category?.slug;
}

function fulfilmentItemFor(item: OrderItemData) {
  const product = Array.isArray(item.products) ? item.products[0] : item.products;
  return {
    fulfilStatus: item.fulfil_status,
    categorySlug: item.food_fulfilment_mode ? "food" : categorySlugFor(item),
    foodQrScannedAt: item.food_qr_scanned_at,
    retailQrScannedAt: item.retail_qr_scanned_at,
    productType: product?.product_type,
    requiresBooking: product?.requires_booking,
    awaitsCheckIn: hasOpenBooking(item.bookings),
    eventLocationId: item.event_location_id,
    eventListingId: item.event_listing_id,
  };
}

function displayFulfilStatus(status: string) {
  return status === "ready" ? "pending" : status;
}

function isPreparingFoodOrder(order: VendorOrderData) {
  if (order.status !== "paid" || displayFulfilStatus(order.vendor_fulfil_status) !== "pending") return false;
  const pendingItems = order.vendor_items.filter((item) => displayFulfilStatus(item.fulfil_status) === "pending");
  return pendingItems.length > 0 && pendingItems.every((item) => fulfilmentItemFor(item).categorySlug === "food");
}

function OrderFulfilmentHeader({
  stats,
}: {
  stats: { attention: number; fulfilled: number; totalSales: number };
}) {
  const { t } = useTranslation("vendor");
  const popoverId = useId();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);

  const total = stats.attention + stats.fulfilled;

  const cancelClose = useCallback(() => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const scheduleClose = useCallback(() => {
    if (pinned) return;
    cancelClose();
    closeTimerRef.current = setTimeout(() => {
      setOpen(false);
      closeTimerRef.current = null;
    }, 180);
  }, [cancelClose, pinned]);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!open) return;

    function handlePointerDown(event: PointerEvent) {
      if (!containerRef.current?.contains(event.target as Node)) {
        cancelClose();
        setPinned(false);
        setOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        cancelClose();
        setPinned(false);
        setOpen(false);
      }
    }

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [cancelClose, open]);

  const fulfilledPercent = total > 0 ? Math.round((stats.fulfilled / total) * 100) : 0;
  const attentionPercent = total > 0 ? Math.round((stats.attention / total) * 100) : 0;

  const segments = [
    {
      key: "fulfilled",
      label: t("ui.orders.completed"),
      count: stats.fulfilled,
      percent: fulfilledPercent,
      width: total > 0 ? (stats.fulfilled / total) * 100 : 0,
      barClass: "bg-emerald-500/85",
      dotClass: "bg-emerald-500",
    },
    {
      key: "attention",
      label: t("ui.orders.needsAttention"),
      count: stats.attention,
      percent: attentionPercent,
      width: total > 0 ? (stats.attention / total) * 100 : 0,
      barClass: "bg-amber-400",
      dotClass: "bg-amber-400",
    },
  ];

  return (
    <div
      ref={containerRef}
      className="relative w-full max-w-[25rem] space-y-2"
      onBlur={(event) => {
        if (!containerRef.current?.contains(event.relatedTarget as Node | null)) {
          cancelClose();
          setPinned(false);
          setOpen(false);
        }
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <span className="inline-flex flex-wrap items-center gap-2 tabular-nums">
          <span
            className="vp-live-dot"
            data-tone={stats.attention > 0 ? "amber" : undefined}
            aria-hidden="true"
          />
          <span>{t("ui.orders.pageOrderTotal")}</span>
          <span aria-hidden="true" className="text-muted-foreground/60">·</span>
          <span className="font-semibold text-foreground">{formatMYR(stats.totalSales)}</span>
        </span>

        {total > 0 && (
          <span className="inline-flex items-center gap-1 text-xs font-medium tabular-nums text-muted-foreground">
            <span className="whitespace-nowrap">
              {t("ui.orders.progress.completedSummary", { percent: fulfilledPercent })}
            </span>
            <button
              type="button"
              aria-label={t("ui.orders.progress.helpAriaLabel")}
              aria-expanded={open}
              aria-controls={popoverId}
              data-vp-no-lift=""
              onPointerEnter={(event) => {
                if (event.pointerType === "mouse") {
                  cancelClose();
                  setOpen(true);
                }
              }}
              onPointerLeave={(event) => {
                if (event.pointerType === "mouse") {
                  scheduleClose();
                }
              }}
              onFocus={() => {
                cancelClose();
                setOpen(true);
              }}
              onClick={() => {
                cancelClose();
                setPinned((current) => {
                  const next = !current;
                  setOpen(next);
                  return next;
                });
              }}
              className={`inline-flex size-5 items-center justify-center rounded-full transition-colors ${
                open
                  ? "bg-secondary text-foreground"
                  : "text-muted-foreground/75 hover:bg-secondary/80 hover:text-foreground"
              }`}
            >
              <QuestionCircleIcon size={14} aria-hidden="true" />
            </button>
          </span>
        )}
      </div>

      {total > 0 && (
        <div
          role="progressbar"
          aria-label={t("ui.orders.progress.progressAriaLabel", {
            completed: stats.fulfilled,
            total,
            percent: fulfilledPercent,
          })}
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={stats.fulfilled}
          onPointerEnter={(event) => {
            if (open && event.pointerType === "mouse") {
              cancelClose();
            }
          }}
          onPointerLeave={(event) => {
            if (open && event.pointerType === "mouse") {
              scheduleClose();
            }
          }}
          className="vp-progress-rail"
        >
          {segments.map((segment) =>
            segment.count > 0 ? (
              <span
                key={segment.key}
                title={`${segment.label}: ${t("ui.orders.progress.segmentRatio", {
                  value: segment.count,
                  percent: segment.percent,
                })}`}
                className={`h-full rounded-full transition-[width] duration-500 ${segment.barClass}`}
                style={{ width: `${segment.width}%` }}
              />
            ) : null,
          )}
        </div>
      )}

      {open && total > 0 && (
        <div
          id={popoverId}
          role="region"
          aria-label={t("ui.orders.progress.legendTitle")}
          onPointerEnter={(event) => {
            if (event.pointerType === "mouse") {
              cancelClose();
            }
          }}
          onPointerLeave={(event) => {
            if (event.pointerType === "mouse") {
              scheduleClose();
            }
          }}
          className="absolute left-0 top-full z-40 w-[min(18.5rem,calc(100vw-2rem))] pt-2 sm:left-auto sm:right-0"
        >
          <div className="vp-pop-in rounded-2xl border border-[var(--vp-line)] bg-[var(--vp-pane)] p-3.5 text-left shadow-[var(--vp-lift)] backdrop-blur-xl">
            <p className="text-xs font-semibold text-foreground">
              {t("ui.orders.progress.legendTitle")}
            </p>
            <p className="mt-0.5 text-[11.5px] tabular-nums text-muted-foreground">
              {t("ui.orders.progress.legendSubtitle", {
                completed: stats.fulfilled,
                total,
              })}
            </p>

            <ul className="mt-2.5 space-y-1.5">
              {segments.map((segment) => (
                <li
                  key={segment.key}
                  className="flex items-center justify-between gap-3 text-xs"
                >
                  <span className="inline-flex min-w-0 items-center gap-2 text-foreground/90">
                    <span
                      className={`size-2 shrink-0 rounded-full ${segment.dotClass}`}
                      aria-hidden="true"
                    />
                    <span className="truncate">{segment.label}</span>
                  </span>
                  <span
                    className={`shrink-0 font-medium tabular-nums ${
                      segment.count > 0 ? "text-foreground" : "text-muted-foreground"
                    }`}
                  >
                    {t("ui.orders.progress.segmentRatio", {
                      value: segment.count,
                      percent: segment.percent,
                    })}
                  </span>
                </li>
              ))}
            </ul>

            <div className="mt-2.5 flex items-start gap-2 border-t border-[var(--vp-line)] pt-2.5 text-[11px] leading-4 text-muted-foreground">
              <span
                className="vp-live-dot mt-1 shrink-0"
                data-tone={stats.attention > 0 ? "amber" : undefined}
                aria-hidden="true"
              />
              <span>{t("ui.orders.progress.liveDotNote")}</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function VendorOrdersPage() {
  const { t, i18n } = useTranslation("vendor");
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const router = useRouter();
  const searchParams = useSearchParams();
  const linkedOrderId = searchParams.get("orderId") ?? "";
  const { user } = useAuth();
  const { showFeedback } = useActionFeedback();

  const [copiedOrderId, setCopiedOrderId] = useState<string | null>(null);
  const copiedOrderTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copiedOrderTimerRef.current !== null) {
        window.clearTimeout(copiedOrderTimerRef.current);
      }
    };
  }, []);

  async function copyOrderId(orderId: string) {
    try {
      await navigator.clipboard.writeText(orderId);
      setCopiedOrderId(orderId);
      if (copiedOrderTimerRef.current !== null) {
        window.clearTimeout(copiedOrderTimerRef.current);
      }
      copiedOrderTimerRef.current = window.setTimeout(() => {
        setCopiedOrderId(null);
        copiedOrderTimerRef.current = null;
      }, 1600);
      showFeedback("success", t("ui.orders.orderIdCopied", { id: orderId }));
    } catch {
      showFeedback("error", t("ui.orders.orderIdCopyFailed", { id: orderId }));
    }
  }
  const vendorId = user?.activeVendorId;
  const [items, setItems] = useState<VendorOrderData[]>([]);
  const [selectedItem, setSelectedItem] = useState<VendorOrderData | null>(
    null,
  );
  const [pagination, setPagination] = useState<Pagination>({
    page: 1,
    pageSize: 10,
    total: 0,
    totalPages: 1,
  });
  const [filters, setFilters] = useState<OrderFilters>(EMPTY_FILTERS);
  const [draftFilters, setDraftFilters] =
    useState<OrderFilters>(EMPTY_FILTERS);
  const [filtersOpen, setFiltersOpen] = useState(false);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [serverStats, setServerStats] = useState<{
    attention: number;
    fulfilled: number;
    totalSales: number;
  } | null>(null);
  const [outletCount, setOutletCount] = useState<number>(1);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [allFilteredSelected, setAllFilteredSelected] = useState(false);
  const [batchMessage, setBatchMessage] = useState("");
  const [pendingConfirmation, setPendingConfirmation] =
    useState<ConfirmationTarget | null>(null);
  const [confirmationBusy, setConfirmationBusy] = useState(false);

  const [exporting, setExporting] = useState(false);

  const debouncedQ = useDebounce(filters.q, 300);
  const ordersAbortRef = useRef<AbortController | null>(null);

  const listParams = useCallback(() => new URLSearchParams({
    q: debouncedQ,
    fulfil_status: filters.fulfilStatus,
    order_status: filters.orderStatus,
    from: filters.from,
    to: filters.to,
  }), [debouncedQ, filters.fulfilStatus, filters.orderStatus, filters.from, filters.to]);

  const loadOrders = useCallback(
    async (page = 1) => {
      if (!vendorId) return;
      ordersAbortRef.current?.abort();
      const controller = new AbortController();
      ordersAbortRef.current = controller;
      setLoading(true);
      setError("");
      try {
        const params = listParams();
        params.set("page", String(page));
        params.set("pageSize", "10");
        if (linkedOrderId) params.set("orderId", linkedOrderId);
        const response = await fetch(
          `/api/vendors/${vendorId}/orders?${params}`,
          { cache: "no-store", signal: controller.signal },
        );
        const payload = await response.json();
        if (controller.signal.aborted) return;
        if (!response.ok)
          throw new Error(payload.error?.message || t("ui.orders.loadFailed"));
        setItems(payload.data?.items || []);
        if (payload.data?.stats) setServerStats(payload.data.stats);
        if (typeof payload.data?.outletCount === "number") {
          setOutletCount(payload.data.outletCount);
        }
        setPagination(
          payload.data?.pagination || {
            page,
            pageSize: 10,
            total: 0,
            totalPages: 1,
          },
        );
      } catch (requestError) {
        if (controller.signal.aborted) return;
        setError(
          requestErrorMessage(requestError, t("ui.orders.loadFailed")),
        );
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    },
    [linkedOrderId, listParams, t, vendorId],
  );

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadOrders(1);
    return () => {
      ordersAbortRef.current?.abort();
    };
  }, [loadOrders]);

  useEffect(() => {
    if (!linkedOrderId || loading) return;
    const linkedOrder = items.find((order) => order.id === linkedOrderId);
    if (!linkedOrder) return;
    // Apply the order deep link after the list arrives, then remove its one-time query parameter.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSelectedItem(linkedOrder);
    const nextParams = new URLSearchParams(searchParams.toString());
    nextParams.delete("orderId");
    const nextQuery = nextParams.toString();
    router.replace(nextQuery ? `/vendor/orders?${nextQuery}` : "/vendor/orders", { scroll: false });
  }, [items, linkedOrderId, loading, router, searchParams]);

  function clearSelectionAfterFilterChange() {
    setSelectedIds([]);
    setAllFilteredSelected(false);
  }

  function applyQuickFilter(value: string) {
    const nextFilters = { ...filters, fulfilStatus: value };
    setFilters(nextFilters);
    setDraftFilters(nextFilters);
    clearSelectionAfterFilterChange();
  }

  function applyAdvancedFilters() {
    if (isInvalidDateRange(draftFilters)) return;
    setFilters(draftFilters);
    setFiltersOpen(false);
    clearSelectionAfterFilterChange();
  }

  const pageStats = useMemo(() => {
    let attention = 0;
    let fulfilled = 0;
    let totalSales = 0;
    for (const order of items) {
      if (order.status !== 'paid' && order.status !== 'completed') continue;
      const fulfilStatus = displayFulfilStatus(order.vendor_fulfil_status);
      if (fulfilStatus === 'pending') attention++;
      else if (fulfilStatus === 'fulfilled') fulfilled++;
      totalSales += Number(order.vendor_total) || 0;
    }
    return { attention, fulfilled, totalSales };
  }, [items]);

  const stats = serverStats ?? pageStats;
  const showOutletColumn = outletCount > 1;
  const pageIds = items.map((order) => order.id);
  const selectedOnPageCount = pageIds.filter((id) => selectedIds.includes(id)).length;
  const allOnPageSelected = pageIds.length > 0 && selectedOnPageCount === pageIds.length;
  const someOnPageSelected = selectedOnPageCount > 0 && !allOnPageSelected;

  function toggleSelectCurrentPage() {
    setAllFilteredSelected(false);
    if (allOnPageSelected) {
      setSelectedIds((current) => current.filter((id) => !pageIds.includes(id)));
    } else {
      setSelectedIds((current) => [...new Set([...current, ...pageIds])]);
    }
  }
  const tableGridClass = showOutletColumn
    ? "xl:grid-cols-[32px_minmax(145px,1.1fr)_minmax(190px,1.5fr)_minmax(100px,0.9fr)_96px_104px_132px]"
    : "xl:grid-cols-[32px_minmax(140px,1.2fr)_minmax(230px,1.8fr)_104px_112px_132px]";

  function secondaryOrderStatusLabel(order: VendorOrderData): string | null {
    if (order.refund_active) return t("ui.orders.refundReview");
    if (order.status === "pending_payment" || order.status === "refunded" || (order.status === "cancelled" && order.vendor_fulfil_status !== "cancelled")) {
      return t(`ui.status.${order.status}`);
    }
    return null;
  }

  const selectedOrders = useMemo(
    () => items.filter((order) => selectedIds.includes(order.id)),
    [items, selectedIds],
  );
  const selectedEntries = useMemo(
    () =>
      selectedOrders.filter((order) => !order.refund_active).flatMap((order) =>
        order.vendor_items.map((item) => ({
          orderStatus: order.status,
          ...fulfilmentItemFor(item),
        })),
      ),
    [selectedOrders],
  );
  const batchCounts = useMemo(
    () => getBatchFulfilmentActions(selectedEntries),
    [selectedEntries],
  );
  const batchActions = useMemo(() => {
    return [
      batchCounts.fulfilled > 0
        ? {
            value: "fulfilled",
            label: t("ui.orders.batchActionCount", {
              action: t("ui.orders.fulfilSelected"),
              count: batchCounts.fulfilled,
            }),
          }
        : null,
    ].filter((action): action is { value: string; label: string } =>
      Boolean(action),
    );
  }, [batchCounts.fulfilled, t]);

  async function exportAllOrders(save: (rows: VendorOrderData[]) => void) {
    if (!vendorId || !items.length || exporting) return;
    setExporting(true);
    try {
      save(await fetchAllPages<VendorOrderData>(`/api/vendors/${vendorId}/orders`, listParams()));
    } catch {
      showFeedback("error", t("actions.exportFailed"));
    } finally {
      setExporting(false);
    }
  }

  function handleExportOrders(rows: VendorOrderData[]) {
    const columns: CsvColumn<VendorOrderData>[] = [
      { header: "Order ID", accessor: (o) => o.display_id || o.id },
      {
        header: "Customer",
        accessor: (o) => customerFor(o).full_name || "Guest",
      },
      { header: "Email", accessor: (o) => customerFor(o).email || "" },
      { header: "Products", accessor: (o) => o.product_summary },
      { header: "Outlets", accessor: (o) => o.outlets_summary },
      {
        header: "Total (MYR)",
        accessor: (o) => formatMYR(Number(o.vendor_total)),
      },
      { header: "Fulfilment Status", accessor: (o) => o.vendor_fulfil_status },
      { header: "Order Status", accessor: (o) => o.status },
      {
        header: "Date",
        accessor: (o) => malaysiaCsvDateTime(o.created_at),
      },
    ];
    exportToCsv(
      `orders-${getMalaysiaTodayDate()}`,
      columns,
      rows,
    );
  }

  function handleExportReadableOrders(rows: VendorOrderData[]) {
    const columns: CsvColumn<VendorOrderData>[] = [
      { header: t("ui.orders.csv.orderId"), accessor: (o) => o.display_id || o.id },
      { header: t("ui.orders.csv.customer"), accessor: (o) => customerFor(o).full_name || t("ui.bookings.guest") },
      { header: t("ui.orders.csv.email"), accessor: (o) => customerFor(o).email || "" },
      { header: t("ui.orders.csv.products"), accessor: (o) => o.product_summary },
      { header: t("ui.orders.csv.outlets"), accessor: (o) => localizeVendorFallback(o.outlets_summary, t) },
      { header: t("ui.orders.csv.total"), accessor: (o) => formatMYR(Number(o.vendor_total)) },
      { header: t("ui.orders.csv.fulfilmentStatus"), accessor: (o) => i18n.exists(`ui.status.${o.vendor_fulfil_status}`, { ns: "vendor" }) ? t(`ui.status.${o.vendor_fulfil_status}`) : o.vendor_fulfil_status },
      { header: t("ui.orders.csv.orderStatus"), accessor: (o) => i18n.exists(`ui.status.${o.status}`, { ns: "vendor" }) ? t(`ui.status.${o.status}`) : o.status },
      { header: t("ui.orders.csv.date"), accessor: (o) => formatDateTime(o.created_at, locale, { timeZone: "Asia/Kuala_Lumpur" }) },
    ];
    downloadCsvFile(`orders-${getMalaysiaTodayDate()}-${locale}`, generateCsvContent(columns, rows));
  }

  function eligibleItemsFor(order: VendorOrderData, action: FulfilmentAction) {
    return order.vendor_items.filter(
      (item) =>
        getItemFulfilmentAction(order.status, item.fulfil_status, fulfilmentItemFor(item)) === action,
    );
  }

  function requestOrderAction(
    order: VendorOrderData,
    action: FulfilmentAction,
  ) {
    const eligibleItems = eligibleItemsFor(order, action);
    if (!eligibleItems.length) {
      showFeedback("error", t("ui.orders.noEligibleAction"));
      return;
    }
    setPendingConfirmation({
      kind: "order",
      order,
      action,
      itemIds: eligibleItems.map((item) => item.id),
      skippedCount: order.vendor_items.length - eligibleItems.length,
    });
  }

  function requestItemAction(
    order: VendorOrderData,
    item: OrderItemData,
    action: FulfilmentAction,
  ) {
    if (getItemFulfilmentAction(order.status, item.fulfil_status, fulfilmentItemFor(item)) !== action) {
      showFeedback("error", t("ui.orders.noEligibleAction"));
      return;
    }
    setPendingConfirmation({ kind: "item", orderId: order.id, item, action });
  }

  function requestBatchAction(action: string) {
    if (action !== "fulfilled") return;
    const eligibleCount = selectedEntries.filter(
      (item) =>
        getItemFulfilmentAction(item.orderStatus, item.fulfilStatus, item) === action,
    ).length;
    if (!eligibleCount && !allFilteredSelected) {
      showFeedback("error", t("ui.orders.noEligibleAction"));
      return;
    }
    setPendingConfirmation({
      kind: "batch",
      action,
      selectedOrderCount: allFilteredSelected
        ? pagination.total
        : selectedIds.length,
      eligibleCount,
      allFilteredSelected,
    });
  }

  async function confirmRequestedAction() {
    if (!vendorId || !pendingConfirmation) return;
    const target = pendingConfirmation;
    setConfirmationBusy(true);
    try {
      let response: Response;
      if (target.kind === "item") {
        response = await fetch(
          `/api/vendors/${vendorId}/orders/${target.item.id}/fulfil`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ status: target.action }),
          },
        );
      } else {
        const ids =
          target.kind === "order"
            ? target.itemIds
            : selectedOrders.flatMap((order) =>
                order.vendor_items.map((item) => item.id),
              );
        response = await fetch(`/api/vendors/${vendorId}/batch`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            entity: "orders",
            action: target.action,
            ids,
            selectAllFiltered:
              target.kind === "batch" && target.allFilteredSelected,
            filters: target.kind === "batch" ? filters : {},
          }),
        });
      }
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        const message = payload.error?.message || t("ui.orders.updateFailed");
        setError(message);
        showFeedback("error", message);
        return;
      }
      const updated = Number(payload.data?.updated || 0);
      const skipped = Number(
        payload.data?.skipped ||
          (target.kind === "order" ? target.skippedCount : 0),
      );
      if (target.kind === "item") {
        showFeedback("success", t("ui.orders.itemFulfilled"));
        setSelectedItem((current) =>
          current && current.id === target.orderId
            ? {
                ...current,
                vendor_items: current.vendor_items.map((item) =>
                  item.id === target.item.id
                    ? { ...item, fulfil_status: target.action }
                    : item,
                ),
              }
            : current,
        );
      } else if (skipped) {
        const summary = t("ui.orders.skippedActionSummary", {
          updated,
          skipped,
        });
        showFeedback("success", summary);
        if (target.kind === "batch") setBatchMessage(summary);
        setSelectedItem(null);
      } else {
        const summary =
          target.kind === "batch"
            ? t("ui.orders.batchSummary", { count: updated })
            : t("ui.orders.orderFulfilled");
        showFeedback("success", summary);
        if (target.kind === "batch") setBatchMessage(summary);
        if (target.kind === "order") setSelectedItem(null);
      }
      setPendingConfirmation(null);
      if (target.kind === "batch") {
        setSelectedIds([]);
        setAllFilteredSelected(false);
      }
      void loadOrders(target.kind === "batch" ? 1 : pagination.page);
    } catch {
      const message = t("ui.orders.updateTryAgain");
      setError(message);
      showFeedback("error", message);
    } finally {
      setConfirmationBusy(false);
    }
  }

  function clearFilters() {
    setFilters(EMPTY_FILTERS);
    setDraftFilters(EMPTY_FILTERS);
    setFiltersOpen(false);
    clearSelectionAfterFilterChange();
  }
  function toggleSelected(orderId: string) {
    setAllFilteredSelected(false);
    setSelectedIds((current) =>
      current.includes(orderId)
        ? current.filter((id) => id !== orderId)
        : [...current, orderId],
    );
  }

  const selectedOrderAction = selectedItem && !selectedItem.refund_active
    ? getOrderFulfilmentAction(
        selectedItem.status,
        selectedItem.vendor_items.map(fulfilmentItemFor),
      )
    : null;
  const confirmationTitle =
    pendingConfirmation?.kind === "batch"
      ? t("ui.orders.confirmBatchFulfilTitle")
      : t("ui.orders.confirmFulfilTitle");
  const confirmationDescription =
    pendingConfirmation?.kind === "batch"
      ? pendingConfirmation.allFilteredSelected
        ? t("ui.orders.confirmBatchAllDescription", {
            eligible: pendingConfirmation.eligibleCount,
          })
        : t("ui.orders.confirmBatchDescription", {
            selected: pendingConfirmation.selectedOrderCount,
            eligible: pendingConfirmation.eligibleCount,
          })
      : pendingConfirmation?.kind === "item"
        ? t("ui.orders.confirmItemFulfilDescription")
        : t("ui.orders.confirmFulfilDescription");
  const confirmationLabel = t("ui.orders.fulfil");

  return (
    <div className="space-y-7 pb-0 lg:pb-24">
      <VendorPageHeader
        title={t("ui.orders.title")}
        description={<OrderFulfilmentHeader stats={stats} />}
        actions={
          <VendorExportMenu
            label={t("actions.export")}
            disabled={loading || exporting || items.length === 0}
            options={[
              {
                key: "readable",
                label: t("actions.exportReadableCsv"),
                onSelect: () => void exportAllOrders(handleExportReadableOrders),
              },
              {
                key: "raw",
                label: t("actions.exportCsv"),
                onSelect: () => void exportAllOrders(handleExportOrders),
              },
            ]}
          />
        }
      />

      <BatchActionBar
        dock
        selectedCount={selectedIds.length}
        total={pagination.total}
        allFilteredSelected={allFilteredSelected}
        onSelectAllFiltered={() => {
          setAllFilteredSelected(true);
          setSelectedIds(items.map((item) => item.id));
        }}
        onClear={() => {
          setSelectedIds([]);
          setAllFilteredSelected(false);
          setBatchMessage("");
        }}
        onApply={requestBatchAction}
        actions={batchActions}
        busy={confirmationBusy}
        noActionsLabel={t("ui.orders.batchNoEligibleActions")}
        message={batchMessage}
      />

      {error && (
        <div
          className="rounded-xl border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-200"
          role="alert"
        >
          {error}
        </div>
      )}
      <section className="min-w-0">
        <VendorListFilters
          embedded
          tabs={{
            ariaLabel: t("ui.listFilters.quickStatus"),
            value: filters.fulfilStatus === "pending" || filters.fulfilStatus === "ready" ? "attention" : filters.fulfilStatus,
            onChange: applyQuickFilter,
            options: [
              { value: "", label: t("ui.orders.allOrders") },
              { value: "attention", label: t("ui.orders.needsAttention"), count: stats.attention },
              { value: "fulfilled", label: t("ui.orders.completed"), count: stats.fulfilled },
              { value: "cancelled", label: t("ui.status.cancelled") },
            ],
          }}
          query={filters.q}
          onQueryChange={(q) => {
            setFilters((current) => ({ ...current, q }));
            setDraftFilters((current) => ({ ...current, q }));
            clearSelectionAfterFilterChange();
          }}
          placeholder={t("ui.orders.searchPlaceholder")}
          chips={[
            ...(filters.orderStatus ? [{
              key: "orderStatus",
              label: t(`ui.status.${filters.orderStatus}`),
              onRemove: () => {
                const nextFilters = { ...filters, orderStatus: "" };
                setFilters(nextFilters);
                setDraftFilters(nextFilters);
                clearSelectionAfterFilterChange();
              },
            }] : []),
            ...(filters.from || filters.to ? [{
              key: "dateRange",
              label: `${t("ui.orders.dateRange")}: ${filters.from || "…"} – ${filters.to || "…"}`,
              onRemove: () => {
                const nextFilters = { ...filters, from: "", to: "" };
                setFilters(nextFilters);
                setDraftFilters(nextFilters);
                clearSelectionAfterFilterChange();
              },
            }] : []),
          ]}
          onClearAll={clearFilters}
          drawerTitle={t("ui.orders.advancedFilters")}
          open={filtersOpen}
          onOpenChange={(open) => {
            if (open) setDraftFilters(filters);
            setFiltersOpen(open);
          }}
          onApply={applyAdvancedFilters}
          applyDisabled={isInvalidDateRange(draftFilters)}
          resultCountLabel={t("ui.orders.applyFilters")}
        >
          <div className="space-y-2">
            <p className="text-xs font-semibold text-foreground">{t("ui.listFilters.quickStatus")}</p>
            <FilterSegmented
              layout="grid"
              ariaLabel={t("ui.listFilters.quickStatus")}
              options={[
                { value: "", label: t("ui.orders.allOrders") },
                { value: "attention", label: t("ui.orders.needsAttention") },
                { value: "fulfilled", label: t("ui.orders.completed") },
                { value: "cancelled", label: t("ui.status.cancelled") },
              ]}
              value={draftFilters.fulfilStatus === "pending" || draftFilters.fulfilStatus === "ready" ? "attention" : draftFilters.fulfilStatus}
              onChange={(fulfilStatus) => setDraftFilters((current) => ({ ...current, fulfilStatus }))}
            />
          </div>
          <label className="block space-y-2 text-xs font-semibold text-foreground">
            <span>{t("ui.orders.fulfilmentStatus")}</span>
            <select
              value={draftFilters.fulfilStatus}
              onChange={(event) => setDraftFilters((current) => ({ ...current, fulfilStatus: event.target.value }))}
              className="vp-filter-field font-normal outline-none"
            >
              <option value="">{t("ui.orders.allItems")}</option>
              <option value="attention">{t("ui.orders.needsAttention")}</option>
              {FULFILMENT_STATUS_OPTIONS.map((status) => <option key={status} value={status}>{t(`ui.status.${status}`)}</option>)}
            </select>
          </label>
          <label className="block space-y-2 text-xs font-semibold text-foreground">
            <span>{t("ui.orders.orderStatusFilter")}</span>
            <select
              value={draftFilters.orderStatus}
              onChange={(event) => setDraftFilters((current) => ({ ...current, orderStatus: event.target.value }))}
              className="vp-filter-field font-normal outline-none"
            >
              <option value="">{t("ui.orders.allOrderStates")}</option>
              {ORDER_STATUS_OPTIONS.map((status) => <option key={status} value={status}>{t(`ui.status.${status}`)}</option>)}
            </select>
          </label>
          <div className="border-t border-border/70 pt-4">
            <FilterDateRange
              legend={t("ui.orders.dateRange")}
              value={{ from: draftFilters.from, to: draftFilters.to }}
              onChange={(range) => setDraftFilters((current) => ({ ...current, ...range }))}
            />
          </div>
        </VendorListFilters>
        {loading ? (
          <div className="grid gap-3 py-3 sm:grid-cols-2 xl:grid-cols-1 xl:gap-3 xl:p-5">
            {Array.from({ length: 6 }).map((_, index) => (
              <div
                key={index}
                className="h-40 animate-pulse rounded-2xl bg-gray-100 dark:bg-muted xl:h-16 xl:rounded-xl"
              />
            ))}
          </div>
        ) : items.length === 0 ? (
          // A failed load is not an empty shop: the alert above already explains it.
          error ? null : <div className="px-6 py-16 text-center text-sm text-muted-foreground">
            <BoxMinimalisticIcon
              className="mx-auto mb-3 opacity-30"
              size={34}
              aria-hidden="true"
            />
            <p>{t("ui.orders.noMatches")}</p>
          </div>
        ) : (
          <>
            <MobilePageSelectionBar
              checked={allOnPageSelected}
              indeterminate={someOnPageSelected}
              onChange={() => toggleSelectCurrentPage()}
              label={t("ui.orders.selectCurrentPage")}
              selectedCount={selectedOnPageCount}
              pageCount={items.length}
            />
            <div data-mobile-order-list className="grid gap-3 py-3 sm:grid-cols-2 xl:hidden">
              {items.map((order) => {
                const customer = customerFor(order);
                const displayOrderId = order.display_id || `#${order.id.slice(0, 8)}`;
                const primaryItem = order.vendor_items[0];
                const secondaryStatus = secondaryOrderStatusLabel(order);
                const isSelected = selectedIds.includes(order.id);
                const orderAction = order.refund_active ? null : getOrderFulfilmentAction(
                  order.status,
                  order.vendor_items.map(fulfilmentItemFor),
                );
                const actionLabel =
                  orderAction === "review"
                    ? t("ui.orders.reviewItems")
                  : orderAction === "fulfilled"
                    ? t("ui.orders.fulfil")
                    : "";
                const handleCardClick = (event: React.MouseEvent<HTMLElement>) => {
                  if ((event.target as HTMLElement).closest("button, a, input, select, textarea, label")) return;
                  setSelectedItem(order);
                };

                return (
                  <VendorMobileRecordCard
                    key={order.id}
                    onClick={handleCardClick}
                    className={
                      isSelected
                        ? "cursor-pointer border-primary/35 bg-primary/[0.025] dark:bg-primary/[0.06]"
                        : "cursor-pointer hover:border-foreground/15"
                    }
                    header={
                      <>
                        <div className="flex min-w-0 flex-1 items-start gap-2">
                          <label
                            onClick={(event) => event.stopPropagation()}
                            className="-ml-1.5 -mt-0.5 flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg hover:bg-muted/60"
                          >
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => toggleSelected(order.id)}
                              aria-label={t("ui.orders.selectOrder", {
                                id: order.display_id || order.id.slice(0, 8),
                              })}
                            />
                          </label>
                          <div className="flex min-w-0 flex-1 items-center gap-2.5">
                            <VendorCustomerAvatar
                              name={customer.full_name || t("ui.orders.guest")}
                              src={customer.avatar_url}
                              size="sm"
                            />
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-sm font-semibold text-foreground">
                                {customer.full_name || t("ui.orders.guest")}
                              </p>
                              <div className="mt-0.5 flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
                                <span className="truncate font-mono">{displayOrderId}</span>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  data-vp-copy-btn=""
                                  data-copied={copiedOrderId === displayOrderId ? "true" : undefined}
                                  aria-label={t("ui.orders.copyOrderId", { id: displayOrderId })}
                                  title={t("ui.orders.copyOrderId", { id: displayOrderId })}
                                  onClick={() => void copyOrderId(displayOrderId)}
                                  className="size-6 shrink-0 rounded-md text-muted-foreground hover:bg-secondary hover:text-primary focus-visible:ring-2 focus-visible:ring-primary/40"
                                >
                                  {copiedOrderId === displayOrderId ? (
                                    <CheckIcon size={13} className="text-emerald-600 dark:text-emerald-300" aria-hidden="true" />
                                  ) : (
                                    <CopyIcon size={13} className="vp-ico-tilt" aria-hidden="true" />
                                  )}
                                </Button>
                              </div>
                            </div>
                          </div>
                        </div>
                        <div className="shrink-0 pt-0.5">
                          <StatusBadge status={displayFulfilStatus(order.vendor_fulfil_status)} label={isPreparingFoodOrder(order) ? t("ui.orders.preparing") : undefined} />
                        </div>
                      </>
                    }
                    footer={
                      <div className="flex items-center justify-between gap-2.5">
                        <div className="min-w-0">
                          <p className="whitespace-nowrap text-[15px] font-semibold tabular-nums text-foreground">
                            {formatMYR(Number(order.vendor_total))}
                          </p>
                          {secondaryStatus && (
                            <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
                              {secondaryStatus}
                            </span>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          {orderAction ? (
                            <Button
                              type="button"
                              onClick={() =>
                                orderAction === "review"
                                  ? setSelectedItem(order)
                                  : requestOrderAction(order, orderAction)
                              }
                              aria-label={`${actionLabel} ${displayOrderId}`}
                              className="h-9 gap-1.5 whitespace-nowrap px-3.5 text-xs font-semibold"
                            >
                              {orderAction === "review" ? (
                                <EyeIcon size={14} aria-hidden="true" />
                              ) : (
                                <BoxMinimalisticIcon size={14} aria-hidden="true" />
                              )}
                              <span>{actionLabel}</span>
                            </Button>
                          ) : null}
                          {orderAction !== "review" && (
                            <Button
                              type="button"
                              variant="outline"
                              onClick={() => setSelectedItem(order)}
                              aria-label={`${t("ui.orders.viewDetails")} ${displayOrderId}`}
                              title={t("ui.orders.viewDetails")}
                              className="h-9 shrink-0 whitespace-nowrap px-3 text-xs font-medium"
                            >
                              <span>{t("ui.orders.viewDetails")}</span>
                            </Button>
                          )}
                        </div>
                      </div>
                    }
                  >
                    <div className="flex min-w-0 items-center gap-3 rounded-xl bg-[var(--vp-soft,#f3f4f6)] px-3 py-2.5 dark:bg-white/[0.04]">
                      <div className="flex shrink-0 items-center gap-1">
                        {order.vendor_items.slice(0, 2).map((item, index) => (
                          <CompactThumbnail
                            key={index}
                            src={imageFor(item)}
                            alt={item.product_name}
                            kind="product"
                          />
                        ))}
                        {order.vendor_items.length > 2 && (
                          <span className="ml-1 text-xs font-medium text-muted-foreground">
                            +{order.vendor_items.length - 2}
                          </span>
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <button
                          type="button"
                          onClick={() => setSelectedItem(order)}
                          className="line-clamp-2 text-left text-[13.5px] font-semibold leading-snug text-foreground transition-colors hover:text-primary"
                        >
                          {primaryItem?.product_name || order.product_summary}
                        </button>
                        <p className="mt-0.5 truncate text-xs text-muted-foreground">
                          {order.vendor_items.length > 1
                            ? `+${order.vendor_items.length - 1} · ${t("ui.orders.itemCount", { count: order.vendor_items.length })}`
                            : `${primaryItem?.quantity ?? 1}×${primaryItem?.variant_name ? ` ${primaryItem.variant_name}` : ""}`}
                        </p>
                      </div>
                    </div>
                    {showOutletColumn && (
                      <p className="truncate text-xs text-muted-foreground">
                        {localizeVendorFallback(order.outlets_summary, t)}
                      </p>
                    )}
                  </VendorMobileRecordCard>
                );
              })}
            </div>
            <div className="hidden overflow-x-auto xl:block">
              <div className="xl:min-w-[912px]">
                <div className={`hidden ${tableGridClass} items-center gap-4 border-b border-border bg-transparent px-2 py-3 text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground xl:grid`}>
                  <div className="flex items-center">
                    <PageSelectionCheckbox
                      checked={allOnPageSelected}
                      indeterminate={someOnPageSelected}
                      onChange={() => toggleSelectCurrentPage()}
                      ariaLabel={t('ui.orders.selectCurrentPage')}
                    />
                  </div>
                  <span>{t('ui.orders.customerColumn')}</span>
                  <span>{t("ui.orders.itemsColumn")}</span>
                  {showOutletColumn && <span>{t("ui.orders.outletColumn")}</span>}
                  <span className="text-right">{t("ui.orders.totalColumn")}</span>
                  <span>{t("ui.orders.statusColumn")}</span>
                  <span className="text-right">
                    {t("ui.orders.actionColumn")}
                  </span>
                </div>
                <div className="divide-y divide-border">
                  {items.map((order) => {
                    const customer = customerFor(order);
                    const displayOrderId = order.display_id || `#${order.id.slice(0, 8)}`;
                    const primaryItem = order.vendor_items[0];
                    const secondaryStatus = secondaryOrderStatusLabel(order);
                    const orderAction = order.refund_active ? null : getOrderFulfilmentAction(
                      order.status,
                      order.vendor_items.map(fulfilmentItemFor),
                    );
                    const actionLabel =
                      orderAction === "review"
                        ? t("ui.orders.reviewItems")
                      : orderAction === "fulfilled"
                        ? t("ui.orders.fulfil")
                        : "";
                    return (
                      <article
                        key={order.id}
                        onClick={() => setSelectedItem(order)}
                        className={`group vp-row-interactive grid cursor-pointer gap-3 px-2 py-4.5 ${tableGridClass} xl:items-center xl:gap-4`}
                      >
                        <div onClick={(event) => event.stopPropagation()}>
                          <input
                            type="checkbox"
                            checked={selectedIds.includes(order.id)}
                            onChange={() => toggleSelected(order.id)}
                            aria-label={t("ui.orders.selectOrder", {
                              id: order.display_id || order.id.slice(0, 8),
                            })}
                          />
                        </div>
                        <div className="flex min-w-0 items-center gap-2.5">
                          <VendorCustomerAvatar
                            name={customer.full_name || t("ui.orders.guest")}
                            src={customer.avatar_url}
                          />
                          <div className="min-w-0 flex-1">
                            <button
                              type="button"
                              onClick={(event) => {
                                event.stopPropagation();
                                setSelectedItem(order);
                              }}
                              className="block max-w-full truncate text-left text-sm font-semibold text-foreground hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 rounded-sm"
                            >
                              {customer.full_name || t("ui.orders.guest")}
                            </button>
                            <div className="mt-0.5 flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
                              <span className="whitespace-nowrap font-mono">{displayOrderId}</span>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                data-vp-copy-btn=""
                                data-copied={copiedOrderId === displayOrderId ? "true" : undefined}
                                aria-label={t("ui.orders.copyOrderId", { id: displayOrderId })}
                                title={t("ui.orders.copyOrderId", { id: displayOrderId })}
                                onClick={(event) => {
                                  event.stopPropagation();
                                  void copyOrderId(displayOrderId);
                                }}
                                className="vp-copy-trigger size-6 shrink-0 rounded-md text-muted-foreground hover:bg-secondary hover:text-primary focus-visible:ring-2 focus-visible:ring-primary/40"
                              >
                                {copiedOrderId === displayOrderId ? (
                                  <CheckIcon size={13} className="text-emerald-600 dark:text-emerald-300" aria-hidden="true" />
                                ) : (
                                  <CopyIcon size={13} className="vp-ico-tilt" aria-hidden="true" />
                                )}
                              </Button>
                            </div>
                          </div>
                        </div>
                        <div className="flex min-w-0 items-center gap-3">
                          <div className="flex shrink-0 items-center gap-1">
                            {order.vendor_items.slice(0, 2).map((item, i) => (
                              <CompactThumbnail
                                key={i}
                                src={imageFor(item)}
                                alt={item.product_name}
                                kind="product"
                              />
                            ))}
                            {order.vendor_items.length > 2 && (
                              <span className="ml-1 text-xs font-medium text-muted-foreground">
                                +{order.vendor_items.length - 2}
                              </span>
                            )}
                          </div>
                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold text-foreground">
                              {primaryItem?.product_name || order.product_summary}
                            </p>
                            <p className="mt-0.5 truncate text-xs text-muted-foreground">
                              {order.vendor_items.length > 1
                                ? `+${order.vendor_items.length - 1} · ${t("ui.orders.itemCount", { count: order.vendor_items.length })}`
                                : `${primaryItem?.quantity ?? 1}×${primaryItem?.variant_name ? ` ${primaryItem.variant_name}` : ""}`}
                            </p>
                          </div>
                        </div>
                        {showOutletColumn && (
                          <p className="truncate text-xs text-muted-foreground">
                            {localizeVendorFallback(order.outlets_summary, t)}
                          </p>
                        )}
                        <p className="whitespace-nowrap text-right text-sm font-semibold tabular-nums text-foreground">
                          {formatMYR(Number(order.vendor_total))}
                        </p>
                        <div>
                          <StatusBadge status={displayFulfilStatus(order.vendor_fulfil_status)} label={isPreparingFoodOrder(order) ? t("ui.orders.preparing") : undefined} />
                          {secondaryStatus && (
                            <span className="mt-1 block text-[11px] text-muted-foreground">
                              {secondaryStatus}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center justify-end gap-2" onClick={(event) => event.stopPropagation()}>
                          {orderAction ? (
                            <button
                              type="button"
                              onClick={() =>
                                orderAction === "review"
                                  ? setSelectedItem(order)
                                  : requestOrderAction(order, orderAction)
                              }
                              aria-label={`${actionLabel} ${displayOrderId}`}
                              className="vp-btn-row-action inline-flex h-9 shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap px-3.5 text-xs font-semibold outline-none"
                            >
                              {orderAction === "review" ? (
                                <EyeIcon size={14} className="vp-ico-tilt" aria-hidden="true" />
                              ) : (
                                <BoxMinimalisticIcon size={14} className="vp-ico-tilt" aria-hidden="true" />
                              )}
                              <span>{actionLabel}</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setSelectedItem(order)}
                              aria-label={`${t("ui.orders.viewDetails")} ${displayOrderId}`}
                              className="inline-flex h-9 shrink-0 cursor-pointer items-center justify-center rounded-full px-3 text-xs font-semibold text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                            >
                              {t("ui.orders.viewDetails")}
                            </button>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              </div>
            </div>
            <SharedPagination
              currentPage={pagination.page}
              totalPages={pagination.totalPages}
              totalItems={pagination.total}
              pageSize={pagination.pageSize}
              onPageChange={(page) => {
                setPagination((current) => ({ ...current, page }));
                loadOrders(page);
              }} className="mt-0 border-t border-border px-0 py-3" />
          </>
        )}
      </section>

      {selectedItem && (
        <CenteredDetailModal
          eyebrow={t('ui.orders.orderDetails')}
          title={selectedItem.display_id || `#${selectedItem.id.slice(0, 8)}`}
          closeLabel={t("ui.orders.close")}
          onClose={() => setSelectedItem(null)}
          size="lg"
        >
            <div className="mt-6 flex flex-col gap-4">
              <div className="grid grid-cols-2 gap-3">
                <div className="vp-stage-tint rounded-[18px] p-4">
                  <p className="text-xs text-muted-foreground">
                    {t('ui.orders.customerColumn')}
                  </p>
                  <div className="mt-2 flex min-w-0 items-center gap-2.5">
                    <VendorCustomerAvatar
                      name={customerFor(selectedItem).full_name || t("ui.orders.guest")}
                      src={customerFor(selectedItem).avatar_url}
                    />
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-foreground">
                        {customerFor(selectedItem).full_name ||
                          t("ui.orders.guest")}
                      </p>
                      <p className="truncate text-xs text-muted-foreground">
                        {customerFor(selectedItem).email || t("ui.orders.noEmail")}
                      </p>
                    </div>
                  </div>
                </div>
                <div className="vp-stage-tint rounded-[18px] p-4">
                  <p className="text-xs text-muted-foreground">
                    {t("ui.orders.totalYourItems")}
                  </p>
                  <p className="mt-1 font-semibold tabular-nums text-foreground">
                    {formatMYR(Number(selectedItem.vendor_total))}
                  </p>
                  {Number(selectedItem.vendor_items_subtotal) !== Number(selectedItem.vendor_total) && (
                    <p className="mt-0.5 flex flex-wrap gap-x-1.5 text-xs tabular-nums text-muted-foreground">
                      <span>{t("transactions.itemsSubtotal")}</span>
                      <span>{formatMYR(Number(selectedItem.vendor_items_subtotal))}</span>
                    </p>
                  )}
                </div>
              </div>
              <div className="vp-stage-tint flex flex-col gap-3 rounded-[18px] p-4 sm:flex-row sm:items-center sm:justify-between">
                <span className="text-sm text-muted-foreground">
                  {t("ui.orders.overallFulfilment")}
                </span>
                <div className="flex flex-wrap items-center justify-between gap-3 sm:justify-end">
                  <StatusBadge status={displayFulfilStatus(selectedItem.vendor_fulfil_status)} label={isPreparingFoodOrder(selectedItem) ? t("ui.orders.preparing") : undefined} />
                  {selectedOrderAction && selectedOrderAction !== "review" ? (
                    <button
                      type="button"
                      onClick={() =>
                        requestOrderAction(selectedItem, selectedOrderAction)
                      }
                      className="vp-btn-primary inline-flex min-w-[13rem] flex-none cursor-pointer items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold outline-none"
                    >
                      <BoxMinimalisticIcon size={15} className="vp-ico-tilt" aria-hidden="true" />{" "}
                      {t("ui.orders.fulfilOrder")}
                    </button>
                  ) : null}
                </div>
              </div>
            </div>
            <div className="mt-6">
              <h3 className="mb-3 text-sm font-semibold text-foreground">
                {t("ui.orders.orderItems")}
              </h3>
              <div className="divide-y divide-border/70">
                {selectedItem.vendor_items.map((item) => {
                  const itemAction = getItemFulfilmentAction(
                    selectedItem.status,
                    item.fulfil_status,
                    fulfilmentItemFor(item),
                  );
                  return (
                    <div
                      key={item.id}
                      className="vp-row-interactive flex flex-col gap-3 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="flex items-center gap-3">
                        <CompactThumbnail
                          src={imageFor(item)}
                          alt={item.product_name}
                          kind="product"
                        />
                        <div>
                          <p className="font-semibold text-gray-900 dark:text-foreground">
                            {item.quantity}× {item.product_name}
                          </p>
                          <p className="mt-1 text-xs text-gray-500 dark:text-muted-foreground">
                            {item.variant_name || t("ui.orders.standard")} ·{" "}
                            {item.outlets?.name}
                          </p>
                          {item.food_fulfilment_mode && (
                            <p className="mt-1 text-xs font-semibold text-primary">
                              {t("ui.orders.foodServiceMode", {
                                service: t("ui.orders.foodService"),
                                mode: item.food_fulfilment_mode === "dine_in"
                                  ? t("ui.scanner.customerFoodMode.dine_in")
                                  : t("ui.scanner.customerFoodMode.takeaway"),
                              })}
                            </p>
                          )}
                          {!selectedItem.refund_active && requiresQrScanBeforeFulfilment(selectedItem.status, item.fulfil_status, fulfilmentItemFor(item)) && (
                            <Link href="/vendor/scanner" className="mt-1 inline-block text-xs font-medium text-primary underline">{hasOpenBooking(item.bookings) ? t("ui.orders.checkInToFulfil") : t("ui.orders.scanToFulfil")}</Link>
                          )}
                          {item.food_fulfilment_mode === "dine_in" && item.food_qr_scanned_at && (item.fulfil_status === "pending" || item.fulfil_status === "ready") && (
                            <p className="mt-1 text-xs font-semibold text-emerald-700 dark:text-emerald-200">{t("ui.orders.dineInArrivalConfirmed")}</p>
                          )}
                          {categorySlugFor(item) === "accommodation" && item.stay_details && (
                            <div className="mt-3 rounded-lg border border-border bg-secondary/30 p-3 text-xs text-foreground">
                              <p className="font-semibold">{t("ui.orders.stayDetails")}</p>
                              <dl className="mt-2 grid gap-x-4 gap-y-1 sm:grid-cols-2">
                                {item.slot_starts_at && (
                                  <div className="sm:col-span-2"><dt className="text-muted-foreground">{t("ui.orders.stayDates")}</dt><dd className="font-medium">{formatStayRange(item.slot_starts_at, item.nights ?? 1)} · {t("ui.orders.stayNights", { count: item.nights ?? 1 })}</dd></div>
                                )}
                                <div><dt className="text-muted-foreground">{t("ui.orders.primaryGuest")}</dt><dd className="font-medium">{item.stay_details.primaryGuestName}</dd></div>
                                <div><dt className="text-muted-foreground">{t("ui.orders.adults")}</dt><dd className="font-medium">{item.stay_details.adults}</dd></div>
                                <div><dt className="text-muted-foreground">{t("ui.orders.estimatedArrival")}</dt><dd className="font-medium">{t(`ui.orders.arrivalLabels.${item.stay_details.estimatedArrival}`, { nsSeparator: false })}</dd></div>
                                {item.stay_details.additionalGuestNames?.length ? <div><dt className="text-muted-foreground">{t("ui.orders.additionalGuests")}</dt><dd className="font-medium">{item.stay_details.additionalGuestNames.join(", ")}</dd></div> : null}
                                {item.stay_details.specialRequest ? <div className="sm:col-span-2"><dt className="text-muted-foreground">{t("ui.orders.specialRequest")}</dt><dd className="whitespace-pre-wrap font-medium">{item.stay_details.specialRequest}</dd></div> : null}
                              </dl>
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-3">
                        <StatusBadge
                          status={displayFulfilStatus(item.fulfil_status)}
                          label={selectedItem.status === "paid" && displayFulfilStatus(item.fulfil_status) === "pending" && fulfilmentItemFor(item).categorySlug === "food" ? t("ui.orders.preparing") : undefined}
                        />
                        {itemAction && selectedOrderAction === "review" && (
                          <button
                            type="button"
                            onClick={() =>
                              requestItemAction(selectedItem, item, itemAction)
                            }
                            aria-label={t("ui.orders.fulfil")}
                            className="vp-btn-row-action inline-flex min-h-10 shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap px-3.5 py-2 text-xs font-semibold outline-none"
                          >
                            <BoxMinimalisticIcon size={14} aria-hidden="true" />
                            <span>{t("ui.orders.fulfil")}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
            {selectedItem.refund_active && (
              <p role="status" className="mt-5 rounded-xl bg-amber-50 dark:bg-amber-500/10 px-4 py-3 text-xs font-semibold leading-5 text-amber-800 dark:text-amber-200">
                {t("ui.orders.refundReviewHint")}
              </p>
            )}
            {selectedOrderAction === "review" && (
              <p className="mt-5 rounded-xl bg-amber-50 dark:bg-amber-500/10 px-4 py-3 text-xs font-semibold leading-5 text-amber-800 dark:text-amber-200">
                {t("ui.orders.mixedOrderHint")}
              </p>
            )}
        </CenteredDetailModal>
      )}

      <ActionConfirmationDialog
        open={Boolean(pendingConfirmation)}
        title={confirmationTitle}
        description={confirmationDescription}
        confirmLabel={confirmationLabel}
        busy={confirmationBusy}
        onCancel={() => {
          if (!confirmationBusy) setPendingConfirmation(null);
        }}
        onConfirm={() => void confirmRequestedAction()}
      />
    </div>
  );
}
