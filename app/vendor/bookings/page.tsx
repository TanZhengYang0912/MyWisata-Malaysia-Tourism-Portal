"use client";
/* eslint-disable react-hooks/set-state-in-effect */

import { useCallback, useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTranslation } from "react-i18next";
import { AddCircleIcon } from "@solar-icons/react/linear/add-circle";
import { AltArrowRightIcon } from "@solar-icons/react/linear/alt-arrow-right";
import { CheckIcon } from "@solar-icons/react/linear/check";
import { ClockCircleIcon as ClockCircleBoldIcon } from "@solar-icons/react/bold/clock-circle";
import { ClockCircleIcon } from "@solar-icons/react/linear/clock-circle";
import { CloseIcon } from "@solar-icons/react/linear/close";
import { DisketteIcon } from "@solar-icons/react/linear/diskette";
import { EyeIcon } from "@solar-icons/react/linear/eye";
import { MapPointIcon } from "@solar-icons/react/linear/map-point";
import { QrCodeIcon } from "@solar-icons/react/linear/qr-code";
import { UsersGroupRoundedIcon as UsersGroupRoundedBoldIcon } from "@solar-icons/react/bold/users-group-rounded";
import { UsersGroupRoundedIcon } from "@solar-icons/react/linear/users-group-rounded";
import Link from "next/link";
import { useAuth } from "@/hooks/use-auth";
import { StatusBadge } from "@/components/ui/badge";
import SlotForm from "@/components/vendor/slot-form";
import { Pagination as SharedPagination } from "@/components/shared/pagination";
import BatchActionBar from "@/components/vendor/batch-action-bar";
import CompactThumbnail from "@/components/vendor/compact-thumbnail";
import {
  outletLocation,
  outletShortName,
  outletIdLabel,
} from "@/lib/outlet-display";
import { useActionFeedback } from "@/components/providers/action-feedback";
import { useAppDialog } from "@/components/providers/app-dialog";
import { selectBookingOutlet } from "@/lib/vendor/booking-scope";
import { useDebounce } from "@/hooks/use-debounce";
import { downloadCsvFile, exportToCsv, generateCsvContent, type CsvColumn } from "@/lib/export-csv";
import { productImageUrl } from "@/lib/storage/product-image";
import { formatDateTime, formatMYR } from "@/lib/i18n/format";
import { DEFAULT_LOCALE, isAppLocale } from "@/lib/i18n/locale";
import { getBookingSlotAvailability } from "@/lib/customer/booking-slot-presenter";
import { formatStayRange } from "@/lib/customer/booking-view";
import { VendorPageHeader } from "@/components/vendor/vendor-page-header";
import {
  MobilePageSelectionBar,
  PageSelectionCheckbox,
  UnderlineSectionTabs,
  UnderlineSectionTabsContent,
  UnderlineSectionTabsList,
  VendorExportMenu,
  VendorSlideOver,
} from "@/components/vendor/vendor-primitives";
import { FilterDateField, FilterSegmented } from "@/components/vendor/compact-filter-bar";
import { VendorListFilters } from "@/components/vendor/vendor-list-filters";
import {
  getMalaysiaDateInputValue,
  getMalaysiaDateRangeDefaults,
  getMalaysiaDateShortcutDates,
  type MalaysiaDateShortcut,
} from "@/lib/datetime/date-input";
import { getMalaysiaTodayDate } from "@/lib/datetime/malaysia";

type Tab = "reservations" | "operating-hours";
type DayKey = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";
type DaySchedule = {
  open?: string;
  close?: string;
  closed?: boolean;
  note?: string;
};
type DateException = {
  date: string;
  open?: string;
  close?: string;
  closed?: boolean;
  note?: string;
};
type OperatingHours = Record<string, DaySchedule>;
interface Pagination {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}
interface Outlet {
  id: string;
  name: string;
  city?: string | null;
  state?: string | null;
  status: string;
  operating_hours?: OperatingHours | null;
}
interface Product {
  id: string;
  name: string;
  outlet_id: string;
  status: string;
  requires_booking: boolean;
  cover_url?: string | null;
}
interface Booking {
  id: string;
  display_id?: string;
  status: string;
  created_at: string;
  check_in_at?: string | null;
  customer?: { full_name?: string; email?: string };
  orderItem?: {
    product_name?: string;
    quantity?: number;
    nights?: number;
    products?: { categories?: { slug?: string } | null } | null;
    line_total?: number;
    outlets?: { id?: string; name?: string; city?: string; state?: string };
  };
  slot?: {
    starts_at?: string;
    ends_at?: string;
    capacity?: number;
    booked?: number;
    outlets?: { id?: string; name?: string; city?: string; state?: string };
    products?: {
      name?: string;
      cover_url?: string | null;
      base_price?: number;
    };
  };
}
interface Slot {
  id: string;
  product_id: string;
  outlet_id: string;
  starts_at: string;
  ends_at: string;
  capacity: number;
  booked: number;
  price_override: number | null;
  status: string;
  products?: { name?: string; base_price?: number; cover_url?: string | null };
  outlets?: { id?: string; name?: string; city?: string; state?: string };
}

const emptyPagination = { page: 1, pageSize: 10, total: 0, totalPages: 1 };
const dayLabels: DayKey[] = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

function dateLabel(
  value: string | undefined,
  locale: string,
  fallback: string,
) {
  return value
    ? new Intl.DateTimeFormat(locale, {
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      }).format(new Date(value))
    : fallback;
}
function outletLabel(outlet: Outlet | null | undefined, fallback: string) {
  return outlet
    ? `${outletShortName(outlet.name)} · ${outletLocation(outlet.city, outlet.state)}`
    : fallback;
}
function scheduleFor(outlet?: Outlet | null): Record<DayKey, DaySchedule> {
  return dayLabels.reduce(
    (result, day) => {
      result[day] = {
        open: outlet?.operating_hours?.[day]?.open || "09:00",
        close: outlet?.operating_hours?.[day]?.close || "18:00",
        closed: Boolean(outlet?.operating_hours?.[day]?.closed),
        note: outlet?.operating_hours?.[day]?.note || "",
      };
      return result;
    },
    {} as Record<DayKey, DaySchedule>,
  );
}
function exceptionEntries(outlet?: Outlet | null) {
  return Object.entries(outlet?.operating_hours || {})
    .filter(([key]) => /^\d{4}-\d{2}-\d{2}$/.test(key))
    .map(([date, value]) => ({ date, ...value }));
}

function slotReference(slot: Slot): string {
  const datePart = /^\d{4}-\d{2}-\d{2}/.test(slot.starts_at)
    ? slot.starts_at.slice(0, 10).replaceAll("-", "")
    : "UNDATED";
  const suffix = slot.id.replaceAll("-", "").slice(-4).toUpperCase();
  return `SLT-${datePart}-${suffix}`;
}

function getSlotDisplayStatus(slot: Slot): string {
  if (slot.status === "cancelled") return slot.status;

  const availability = getBookingSlotAvailability({
    id: slot.id,
    activityId: slot.product_id,
    startsAt: slot.starts_at,
    endsAt: slot.ends_at,
    capacity: slot.capacity,
    booked: slot.booked,
    status: slot.status,
  });

  if (availability === "available" || availability === "full") {
    return availability;
  }

  return "expired";
}

function scheduleSignature(schedule: Record<DayKey, DaySchedule>): string {
  return dayLabels
    .map((day) => {
      const value = schedule[day] || {};
      return [
        day,
        value.open || "09:00",
        value.close || "18:00",
        Boolean(value.closed),
      ].join(":");
    })
    .join("|");
}

function exceptionSignature(exceptions: DateException[]): string {
  return exceptions
    .map((exception) =>
      [
        exception.date,
        exception.open || "09:00",
        exception.close || "18:00",
        Boolean(exception.closed),
        exception.note || "",
      ].join(":"),
    )
    .sort()
    .join("|");
}

async function loadScopedItems<T>(
  endpoint: string,
  errorMessage: string,
): Promise<T[]> {
  const items: T[] = [];
  for (let page = 1; ; page += 1) {
    const separator = endpoint.includes("?") ? "&" : "?";
    const response = await fetch(
      `${endpoint}${separator}page=${page}&pageSize=24`,
      { cache: "no-store" },
    );
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error?.message || errorMessage);
    const pageItems = (payload.data?.items || []) as T[];
    items.push(...pageItems);
    if (page >= Number(payload.data?.pagination?.totalPages || 1)) return items;
  }
}

function loadScopedProducts(vendorId: string, errorMessage: string) {
  return loadScopedItems<Product>(
    `/api/vendors/${vendorId}/products?view=booking_metadata&sort=name`,
    errorMessage,
  );
}

export default function VendorBookingsPage() {
  const { t, i18n } = useTranslation("vendor");
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const { user, isVendorOwner, isOutletManager } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const linkedBookingId = searchParams.get("bookingId") ?? "";
  const { showFeedback } = useActionFeedback();
  const { confirm } = useAppDialog();
  const vendorId = user?.activeVendorId;
  const [tab, setTab] = useState<Tab>(searchParams.get("tab") === "operating-hours" ? "operating-hours" : "reservations");
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [outlets, setOutlets] = useState<Outlet[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [pagination, setPagination] = useState<Pagination>(emptyPagination);
  const [stats, setStats] = useState<Record<string, number>>({});
  const [filters, setFilters] = useState({
    q: "",
    status: "",
    from: "",
    to: "",
    outletId: "",
    productId: searchParams.get("productId") ?? "",
  });
  const [scheduleOutletId, setScheduleOutletId] = useState("");
  const [scheduleDraft, setScheduleDraft] =
    useState<Record<DayKey, DaySchedule>>(scheduleFor());
  const [exceptions, setExceptions] = useState<DateException[]>([]);
  const [loading, setLoading] = useState(true);
  const [metadataLoading, setMetadataLoading] = useState(true);
  const [savingSchedule, setSavingSchedule] = useState(false);
  const [saveMessage, setSaveMessage] = useState("");
  const [error, setError] = useState("");
  const [selectedBooking, setSelectedBooking] = useState<Booking | null>(null);
  const [showSlotForm, setShowSlotForm] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [allFilteredSelected, setAllFilteredSelected] = useState(false);
  const [batchBusy, setBatchBusy] = useState(false);
  const [batchMessage, setBatchMessage] = useState("");

  useEffect(() => {
    if (searchParams.get("create") !== "1" || !user) return;

    setShowSlotForm(true);
    const nextParams = new URLSearchParams(searchParams.toString());
    nextParams.delete("create");
    const nextQuery = nextParams.toString();
    router.replace(nextQuery ? `${pathname}?${nextQuery}` : pathname, { scroll: false });
  }, [pathname, router, searchParams, user]);

  function primeDateRange() {
    const defaults = getMalaysiaDateRangeDefaults();
    setFilters((current) => ({
      ...current,
      from: current.from || defaults.from,
      to: current.to || defaults.to,
    }));
  }

  const selectedScheduleOutlet =
    outlets.find((outlet) => outlet.id === scheduleOutletId) || outlets[0];
  const selectedOutletProducts = products.filter(
    (product) =>
      product.outlet_id === (selectedScheduleOutlet?.id || "") &&
      product.requires_booking &&
      product.status === "active",
  );
  const filteredProducts = filters.outletId
    ? products.filter(
        (product) =>
          product.outlet_id === filters.outletId && product.requires_booking,
      )
    : products.filter((product) => product.requires_booking);

  useEffect(() => {
    if (!vendorId) return;
    setMetadataLoading(true);
    Promise.all([
      loadScopedItems<Outlet>(
        `/api/vendors/${vendorId}/outlets?view=booking_metadata&sort=name`,
        t("ui.bookings.loadOutletsFailed"),
      ),
      loadScopedProducts(vendorId, t("ui.bookings.loadSetupFailed")),
    ])
      .then(([outletItems, productItems]) => {
        setOutlets(
          outletItems.map((outlet) => ({
            ...outlet,
            name: `${outletShortName(outlet.name)} · ${outletIdLabel(outlet.id)}`,
          })),
        );
        setProducts(productItems);
        setScheduleOutletId((current) => current || outletItems[0]?.id || "");
      })
      .catch((requestError) =>
        setError(
          requestError instanceof Error
            ? requestError.message
            : t("ui.bookings.loadSetupFailed"),
        ),
      )
      .finally(() => setMetadataLoading(false));
  }, [t, vendorId]);

  useEffect(() => {
    setScheduleDraft(scheduleFor(selectedScheduleOutlet));
    setExceptions(exceptionEntries(selectedScheduleOutlet));
  }, [selectedScheduleOutlet]);

  const debouncedQ = useDebounce(filters.q, 300);

  const loadData = useCallback(
    async (requestedPage = 1) => {
      if (!vendorId) return;
      setLoading(true);
      setError("");
      const params = new URLSearchParams({
        page: String(requestedPage),
        pageSize: "10",
        q: debouncedQ,
        status: filters.status,
        from: filters.from,
        to: filters.to,
      });
      if (filters.outletId) params.set("outletId", filters.outletId);
      if (filters.productId) params.set("productId", filters.productId);
      if (tab === "reservations" && linkedBookingId) params.set("bookingId", linkedBookingId);
      const endpoint = tab === "reservations" ? "bookings" : "slots";
      try {
        const response = await fetch(
          `/api/vendors/${vendorId}/${endpoint}?${params}`,
          { cache: "no-store" },
        );
        const payload = await response.json();
        if (!response.ok)
          throw new Error(
            payload.error?.message || t("ui.bookings.loadFailed"),
          );
        setPagination(payload.data?.pagination || emptyPagination);
        if (tab === "reservations") {
          setBookings(payload.data?.items || []);
          setStats(payload.data?.stats || {});
        } else setSlots(payload.data?.items || []);
      } catch (requestError) {
        setError(
          requestError instanceof Error
            ? requestError.message
            : t("ui.bookings.loadFailed"),
        );
      } finally {
        setLoading(false);
      }
    },
    [
      debouncedQ,
      filters.status,
      filters.from,
      filters.to,
      filters.outletId,
      filters.productId,
      linkedBookingId,
      tab,
      t,
      vendorId,
    ],
  );

  useEffect(() => {
    void loadData(1);
  }, [loadData]);

  useEffect(() => {
    if (!linkedBookingId || tab !== "reservations" || loading) return;
    const linkedBooking = bookings.find((booking) => booking.id === linkedBookingId);
    if (!linkedBooking) return;
    setSelectedBooking(linkedBooking);
    const nextParams = new URLSearchParams(searchParams.toString());
    nextParams.delete("bookingId");
    const nextQuery = nextParams.toString();
    router.replace(nextQuery ? `${pathname}?${nextQuery}` : pathname, { scroll: false });
  }, [bookings, linkedBookingId, loading, pathname, router, searchParams, tab]);

  function handleExportBookings() {
    if (!bookings.length) return;
    const columns: CsvColumn<Booking>[] = [
      { header: "Reference", accessor: (b) => b.display_id || b.id },
      { header: "Customer", accessor: (b) => b.customer?.full_name || "Guest" },
      { header: "Email", accessor: (b) => b.customer?.email || "" },
      {
        header: "Product / Experience",
        accessor: (b) =>
          b.slot?.products?.name || b.orderItem?.product_name || "",
      },
      {
        header: "Date & Time",
        accessor: (b) =>
          b.slot?.starts_at ? new Date(b.slot.starts_at).toLocaleString() : "",
      },
      { header: "Quantity", accessor: (b) => b.orderItem?.quantity ?? 1 },
      { header: "Status", accessor: (b) => b.status },
      {
        header: "Check In Time",
        accessor: (b) =>
          b.check_in_at ? new Date(b.check_in_at).toLocaleString() : "",
      },
    ];
    exportToCsv(
      `bookings-${getMalaysiaTodayDate()}`,
      columns,
      bookings,
    );
  }

  function handleExportReadableBookings() {
    if (!bookings.length) return;
    const columns: CsvColumn<Booking>[] = [
      { header: t("ui.bookings.csv.reference"), accessor: (b) => b.display_id || b.id },
      { header: t("ui.bookings.csv.customer"), accessor: (b) => b.customer?.full_name || t("ui.bookings.guest") },
      { header: t("ui.bookings.csv.email"), accessor: (b) => b.customer?.email || "" },
      { header: t("ui.bookings.csv.experience"), accessor: (b) => b.slot?.products?.name || b.orderItem?.product_name || "" },
      { header: t("ui.bookings.csv.dateTime"), accessor: (b) => b.slot?.starts_at ? formatDateTime(b.slot.starts_at, locale, { timeZone: "Asia/Kuala_Lumpur" }) : "" },
      { header: t("ui.bookings.csv.quantity"), accessor: (b) => b.orderItem?.quantity ?? 1 },
      { header: t("ui.bookings.csv.status"), accessor: (b) => i18n.exists(`ui.status.${b.status}`) ? t(`ui.status.${b.status}`) : b.status },
      { header: t("ui.bookings.csv.checkInTime"), accessor: (b) => b.check_in_at ? formatDateTime(b.check_in_at, locale, { timeZone: "Asia/Kuala_Lumpur" }) : "" },
    ];
    downloadCsvFile(`bookings-${getMalaysiaTodayDate()}-${locale}`, generateCsvContent(columns, bookings));
  }

  async function checkIn(bookingId: string) {
    if (!vendorId) return;
    try {
      const response = await fetch(
        `/api/vendors/${vendorId}/bookings/${bookingId}/checkin`,
        { method: "POST" },
      );
      if (!response.ok) {
        const payload = await response.json();
        const message =
          payload.error?.message || t("ui.bookings.checkInFailed");
        setError(message);
        showFeedback("error", message);
        return;
      }
      showFeedback("success", t("ui.bookings.checkedIn"));
      setSelectedBooking(null);
      loadData(pagination.page);
    } catch {
      setError(t("ui.bookings.checkInFailed"));
      showFeedback("error", t("ui.bookings.checkInTryAgain"));
    }
  }
  async function cancelSlot(slotId: string) {
    if (!vendorId || !(await confirm(t("ui.bookings.cancelSlotConfirm"))))
      return;
    try {
      const response = await fetch(`/api/vendors/${vendorId}/slots/${slotId}`, {
        method: "DELETE",
      });
      if (!response.ok) {
        const payload = await response.json();
        const message =
          payload.error?.message || t("ui.bookings.cancelSlotFailed");
        setError(message);
        showFeedback("error", message);
        return;
      }
      showFeedback("success", t("ui.bookings.slotCancelled"));
      loadData(pagination.page);
    } catch {
      setError(t("ui.bookings.cancelSlotFailed"));
      showFeedback("error", t("ui.bookings.cancelSlotTryAgain"));
    }
  }
  async function saveSchedule() {
    if (!isOutletManager || !vendorId || !selectedScheduleOutlet) return;
    setSavingSchedule(true);
    setSaveMessage("");
    setError("");
    const operatingHours: OperatingHours = { ...scheduleDraft };
    exceptions
      .filter((exception) => exception.date)
      .forEach((exception) => {
        operatingHours[exception.date] = {
          open: exception.open || "09:00",
          close: exception.close || "18:00",
          closed: Boolean(exception.closed),
          note: exception.note || "",
        };
      });
    try {
      const response = await fetch(
        `/api/vendors/${vendorId}/outlets/${selectedScheduleOutlet.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ operatingHours }),
        },
      );
      const payload = await response.json();
      if (!response.ok)
        throw new Error(
          payload.error?.message || t("ui.bookings.saveHoursFailed"),
        );
      const persistedOperatingHours = payload.data?.operating_hours as
        OperatingHours | undefined;
      if (!persistedOperatingHours)
        throw new Error(t("ui.bookings.savedHoursMissing"));
      setOutlets((current) =>
        current.map((outlet) =>
          outlet.id === selectedScheduleOutlet.id
            ? { ...outlet, operating_hours: persistedOperatingHours }
            : outlet,
        ),
      );
      setSaveMessage(t("ui.bookings.hoursSaved"));
      showFeedback("success", t("ui.bookings.hoursSaved"));
    } catch (requestError) {
      const message =
        requestError instanceof Error
          ? requestError.message
          : t("ui.bookings.saveHoursFailed");
      setError(message);
      showFeedback("error", message);
    } finally {
      setSavingSchedule(false);
    }
  }
  function clearFilters() {
    setFilters({
      q: "",
      status: "",
      from: "",
      to: "",
      outletId: "",
      productId: "",
    });
    setSelectedIds([]);
    setAllFilteredSelected(false);
  }
  function toggleSelected(id: string) {
    setAllFilteredSelected(false);
    setSelectedIds((current) =>
      current.includes(id)
        ? current.filter((item) => item !== id)
        : [...current, id],
    );
  }
  async function applyBatch(action: string) {
    if (!vendorId) return;
    setBatchBusy(true);
    setBatchMessage("");
    const entity = tab === "reservations" ? "bookings" : "slots";
    const response = await fetch(`/api/vendors/${vendorId}/batch`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        entity,
        action,
        ids: selectedIds,
        selectAllFiltered: allFilteredSelected,
        filters,
      }),
    });
    const payload = await response.json();
    setBatchBusy(false);
    if (!response.ok) {
      setError(payload.error?.message || t("ui.common.batchFailed"));
      return;
    }
    setBatchMessage(
      payload.data?.skipped
        ? t("ui.bookings.batchSummarySkipped", {
            updated: payload.data.updated,
            skipped: payload.data.skipped,
          })
        : t("ui.bookings.batchSummary", {
            count: payload.data?.updated || 0,
            entity: t(`ui.bookings.entities.${entity}`),
          }),
    );
    setSelectedIds([]);
    setAllFilteredSelected(false);
    loadData(1);
  }

  function switchTab(nextTab: Tab) {
    setTab(nextTab);
    setPagination(emptyPagination);
    setSelectedIds([]);
    setAllFilteredSelected(false);
    setBatchMessage("");
    setFilters((current) => ({ ...current, status: "", q: "" }));
  }
  function setOutletFilter(outletId: string) {
    setFilters((current) => ({ ...current, outletId, productId: "" }));
    if (tab === "operating-hours" && outletId) setScheduleOutletId(outletId);
  }

  const showOutletColumn = outlets.length > 1;
  const reservationGridClass = showOutletColumn
    ? "xl:grid-cols-[32px_minmax(130px,1.1fr)_minmax(180px,1.5fr)_minmax(115px,0.9fr)_112px_112px_150px]"
    : "xl:grid-cols-[32px_minmax(140px,1.2fr)_minmax(220px,1.8fr)_116px_116px_150px]";

  return (
    <div className="space-y-5">
      <VendorPageHeader
        title={t("ui.bookings.title")}
        actions={<div className="flex flex-nowrap items-center gap-1.5 sm:gap-2">
          {isOutletManager && (
            <Link
              href="/vendor/scanner"
              aria-label={t("ui.bookings.openScanner")}
              title={t("ui.bookings.openScanner")}
              className="vp-btn-secondary inline-flex size-9 items-center justify-center p-0 text-xs font-semibold outline-none sm:h-10 sm:w-auto sm:gap-2 sm:px-4 sm:text-sm"
            >
              <QrCodeIcon size={15} aria-hidden="true" />
              <span className="hidden sm:inline">{t("ui.bookings.openScanner")}</span>
            </Link>
          )}
          {tab === "reservations" && (
            <VendorExportMenu
              label={t("actions.export")}
              disabled={loading || bookings.length === 0}
              options={[
                {
                  key: "readable",
                  label: t("actions.exportReadableCsv"),
                  onSelect: handleExportReadableBookings,
                },
                {
                  key: "raw",
                  label: t("actions.exportCsv"),
                  onSelect: handleExportBookings,
                },
              ]}
            />
          )}
          <button
            type="button"
            onClick={() => setShowSlotForm(true)}
            className="vp-btn-primary inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 px-3 text-xs font-semibold outline-none sm:h-10 sm:gap-2 sm:px-4 sm:text-sm"
          >
            <AddCircleIcon size={16} aria-hidden="true" /> {t("ui.bookings.addSlot")}
          </button>
        </div>}
      />

      <UnderlineSectionTabs<Tab> value={tab} onValueChange={switchTab} className="space-y-6">
        <UnderlineSectionTabsList<Tab>
          ariaLabel={t("ui.bookings.workspaceTabs")}
          options={[
            {
              value: "reservations",
              label: t("ui.bookings.reservations"),
              icon: tab === "reservations" ? <UsersGroupRoundedBoldIcon size={15} aria-hidden="true" /> : <UsersGroupRoundedIcon size={15} aria-hidden="true" />,
            },
            {
              value: "operating-hours",
              label: t("ui.bookings.operatingHours"),
              icon: tab === "operating-hours" ? <ClockCircleBoldIcon size={15} aria-hidden="true" /> : <ClockCircleIcon size={15} aria-hidden="true" />,
            },
          ]}
        />

      {tab === "reservations" && (
        <BatchActionBar
          selectedCount={selectedIds.length}
          total={pagination.total}
          allFilteredSelected={allFilteredSelected}
          onSelectAllFiltered={() => {
            setAllFilteredSelected(true);
            setSelectedIds(bookings.map((booking) => booking.id));
          }}
          onClear={() => {
            setSelectedIds([]);
            setAllFilteredSelected(false);
            setBatchMessage("");
          }}
          onApply={applyBatch}
          actions={[
            { value: "check_in", label: t("ui.bookings.checkInSelected") },
          ]}
          busy={batchBusy}
          message={batchMessage}
        />
      )}
      {tab === "operating-hours" && (
        <BatchActionBar
          selectedCount={selectedIds.length}
          total={pagination.total}
          allFilteredSelected={allFilteredSelected}
          onSelectAllFiltered={() => {
            setAllFilteredSelected(true);
            setSelectedIds(slots.map((slot) => slot.id));
          }}
          onClear={() => {
            setSelectedIds([]);
            setAllFilteredSelected(false);
            setBatchMessage("");
          }}
          onApply={applyBatch}
          actions={[
            { value: "cancel", label: t("ui.bookings.cancelSelectedSlots") },
            { value: "restore", label: t("ui.bookings.restoreSelectedSlots") },
          ]}
          busy={batchBusy}
          message={batchMessage}
        />
      )}
      {error && (
        <div className="rounded-xl border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-200">
          {error}
        </div>
      )}

      <UnderlineSectionTabsContent value="reservations" className="vp-panel-enter">
        <section className="min-w-0">
          <VendorListFilters
            embedded
            tabs={{
              ariaLabel: t("ui.bookings.statusFilter"),
              value: filters.status,
              onChange: (status) => setFilters((current) => ({ ...current, status })),
              options: [
                { value: "", label: t("ui.bookings.allBookings"), count: (stats.confirmed || 0) + (stats.checked_in || 0) + (stats.cancelled || 0) },
                { value: "confirmed", label: t("ui.status.confirmed"), count: stats.confirmed || 0 },
                { value: "checked_in", label: t("ui.status.checked_in"), count: stats.checked_in || 0 },
                { value: "cancelled", label: t("ui.status.cancelled"), count: stats.cancelled || 0 },
              ],
            }}
            query={filters.q}
            onQueryChange={(q) => setFilters((current) => ({ ...current, q }))}
            placeholder={t("ui.bookings.searchPlaceholder")}
            chips={[
              ...(filters.outletId ? [{ key: 'outlet', label: outlets.find((outlet) => outlet.id === filters.outletId)?.name ?? filters.outletId, onRemove: () => setOutletFilter('') }] : []),
              ...(filters.productId ? [{ key: 'experience', label: products.find((product) => product.id === filters.productId)?.name ?? filters.productId, onRemove: () => setFilters((current) => ({ ...current, productId: '' })) }] : []),
              ...(filters.from ? [{ key: 'from', label: `${t('filters.from')}: ${filters.from}`, onRemove: () => setFilters((current) => ({ ...current, from: '' })) }] : []),
              ...(filters.to ? [{ key: 'to', label: `${t('filters.to')}: ${filters.to}`, onRemove: () => setFilters((current) => ({ ...current, to: '' })) }] : []),
            ]}
            onClearAll={clearFilters}
            drawerTitle={t('ui.listFilters.drawerTitle')}
          >
            <div className="space-y-2">
              <p className="text-sm font-semibold text-foreground">{t("ui.bookings.statusFilter")}</p>
              <FilterSegmented
                layout="grid"
                ariaLabel={t("ui.bookings.statusFilter")}
                options={[
                  { value: "", label: t("ui.bookings.allBookings") },
                  { value: "confirmed", label: t("ui.status.confirmed") },
                  { value: "checked_in", label: t("ui.status.checked_in") },
                  { value: "cancelled", label: t("ui.status.cancelled") },
                ]}
                value={filters.status}
                onChange={(status) => setFilters((current) => ({ ...current, status }))}
              />
            </div>
            {outlets.length > 1 && (
              <label className="block space-y-2 text-sm font-semibold text-foreground">
                <span>{t("ui.bookings.allOutlets")}</span>
                <select
                  value={filters.outletId}
                  onChange={(event) => setOutletFilter(event.target.value)}
                  aria-label={t("ui.bookings.allOutlets")}
                  className="h-11 w-full rounded-xl border border-input bg-card px-3 text-sm font-normal outline-none focus:border-primary focus:ring-2 focus:ring-primary/15 dark:border-border dark:bg-background"
                >
                  <option value="">{t("ui.bookings.allOutlets")}</option>
                  {outlets.map((outlet) => (
                    <option key={outlet.id} value={outlet.id}>
                      {outletShortName(outlet.name)} · {outletLocation(outlet.city, outlet.state)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="block space-y-2 text-sm font-semibold text-foreground">
              <span>{t("ui.bookings.allExperiences")}</span>
              <select
                value={filters.productId}
                onChange={(event) => setFilters((current) => ({ ...current, productId: event.target.value }))}
                aria-label={t("ui.bookings.allExperiences")}
                className="h-11 w-full rounded-xl border border-input bg-card px-3 text-sm font-normal outline-none focus:border-primary focus:ring-2 focus:ring-primary/15 dark:border-border dark:bg-background"
              >
                <option value="">{t("ui.bookings.allExperiences")}</option>
                {filteredProducts.map((product) => (
                  <option key={product.id} value={product.id}>{product.name}</option>
                ))}
              </select>
            </label>
            <div className="grid gap-2 sm:grid-cols-2">
              <FilterDateField label={t("filters.from")} value={filters.from} onFocus={primeDateRange} onChange={(from) => setFilters((current) => ({ ...current, from }))} className="w-full" />
              <FilterDateField label={t("filters.to")} value={filters.to} min={filters.from || undefined} onFocus={primeDateRange} onChange={(to) => setFilters((current) => ({ ...current, to }))} className="w-full" />
            </div>
          </VendorListFilters>

          {loading ? (
            <div className="space-y-3 p-5">
              {Array.from({ length: 5 }).map((_, index) => (
                <div
                  key={index}
                  className="h-16 animate-pulse rounded-xl bg-gray-100 dark:bg-muted"
                />
              ))}
            </div>
          ) : bookings.length === 0 ? (
            <div className="px-6 py-16 text-center text-sm text-muted-foreground">
              <p>{t("ui.bookings.noMatches")}</p>
              <button
                type="button"
                onClick={clearFilters}
                className="mt-2 text-xs font-semibold text-primary hover:underline"
              >
                {t("ui.common.clearFilters")}
              </button>
            </div>
          ) : (() => {
            const pageIds = bookings.map((booking) => booking.id);
            const selectedOnPageCount = pageIds.filter((id) => selectedIds.includes(id)).length;
            const allOnPageSelected = pageIds.length > 0 && selectedOnPageCount === pageIds.length;
            const someOnPageSelected = selectedOnPageCount > 0 && !allOnPageSelected;
            const toggleSelectCurrentPage = () => {
              setAllFilteredSelected(false);
              if (allOnPageSelected) {
                setSelectedIds((current) => current.filter((id) => !pageIds.includes(id)));
              } else {
                setSelectedIds((current) => [...new Set([...current, ...pageIds])]);
              }
            };
            return (
            <>
              <MobilePageSelectionBar
                checked={allOnPageSelected}
                indeterminate={someOnPageSelected}
                onChange={() => toggleSelectCurrentPage()}
                label={t("ui.bookings.selectCurrentPage")}
                selectedCount={selectedOnPageCount}
                pageCount={bookings.length}
              />
            <div className="overflow-x-auto">
              <div className="xl:min-w-[900px]">
                <div className={`hidden ${reservationGridClass} items-center gap-4 border-b border-border bg-transparent px-1 py-3 text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground xl:grid xl:px-2`}>
                  <div className="flex items-center">
                    <PageSelectionCheckbox
                      checked={allOnPageSelected}
                      indeterminate={someOnPageSelected}
                      onChange={() => toggleSelectCurrentPage()}
                      ariaLabel={t("ui.bookings.selectCurrentPage")}
                    />
                  </div>
                  <span>{t("ui.orders.customerColumn")}</span>
                  <span>{t("ui.orders.itemsColumn")}</span>
                  {showOutletColumn && <span>{t("ui.orders.outletColumn")}</span>}
                  <span className="text-right">{t("ui.orders.totalColumn")}</span>
                  <span>{t("ui.orders.statusColumn")}</span>
                  <span className="text-right">
                    {t("ui.orders.actionColumn")}
                  </span>
                </div>
                <div className="divide-y divide-border">
                  {bookings.map((booking) => {
                    const bookingOutlet = selectBookingOutlet(
                      booking.orderItem?.outlets,
                      booking.slot?.outlets,
                    );
                    const lineTotal = Number(
                      booking.orderItem?.line_total ||
                        booking.slot?.products?.base_price ||
                        0,
                    );
                    return (
                      <article
                        key={booking.id}
                        onClick={() => setSelectedBooking(booking)}
                        className={`grid cursor-pointer gap-3 px-1 py-4 transition hover:bg-muted/60 dark:hover:bg-secondary/40 ${reservationGridClass} xl:items-center xl:gap-4 xl:px-2`}
                      >
                        <div onClick={(event) => event.stopPropagation()}>
                          <input
                            type="checkbox"
                            checked={selectedIds.includes(booking.id)}
                            onChange={() => toggleSelected(booking.id)}
                            aria-label={t("ui.bookings.selectBooking", {
                              id: booking.display_id || booking.id.slice(0, 8),
                            })}
                          />
                        </div>
                        <div className="min-w-0">
                          <button
                            type="button"
                            onClick={(event) => {
                              event.stopPropagation();
                              setSelectedBooking(booking);
                            }}
                            className="block max-w-full truncate text-left font-medium text-foreground hover:text-primary"
                          >
                            {booking.customer?.full_name ||
                              t("ui.bookings.guest")}
                          </button>
                          <p className="mt-1 whitespace-nowrap font-mono text-xs text-muted-foreground">
                            {booking.display_id || `#${booking.id.slice(0, 8)}`}
                          </p>
                        </div>
                        <div className="flex min-w-0 items-center gap-3">
                          <CompactThumbnail
                            src={productImageUrl(
                              booking.slot?.products?.cover_url,
                            )}
                            alt={
                              booking.slot?.products?.name ||
                              booking.orderItem?.product_name ||
                              t("ui.bookings.experience")
                            }
                            kind="experience"
                          />
                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold text-foreground">
                              {booking.orderItem?.product_name ||
                                booking.slot?.products?.name ||
                                t("ui.bookings.experience")}
                            </p>
                            <p className="mt-1 truncate text-xs text-muted-foreground">
                              {t("ui.bookings.quantityDate", {
                                quantity: booking.orderItem?.quantity || 1,
                                date: booking.slot?.starts_at && booking.orderItem?.products?.categories?.slug === "accommodation"
                                  ? formatStayRange(booking.slot.starts_at, booking.orderItem?.nights ?? 1)
                                  : dateLabel(
                                  booking.slot?.starts_at,
                                  locale,
                                  t("ui.bookings.noTime"),
                                ),
                              })}
                            </p>
                          </div>
                        </div>
                        {showOutletColumn && (
                          <div className="text-xs text-muted-foreground">
                            <p className="truncate font-medium text-foreground">
                              {outletShortName(bookingOutlet?.name)}
                            </p>
                            <p className="mt-0.5 truncate">
                              {outletLocation(
                                bookingOutlet?.city,
                                bookingOutlet?.state,
                              )}
                            </p>
                          </div>
                        )}
                        <div className="xl:text-right">
                          <p className="whitespace-nowrap text-sm font-semibold tabular-nums text-foreground">
                            {lineTotal > 0
                              ? formatMYR(lineTotal)
                              : t("ui.bookings.freeToExplore")}
                          </p>
                          <p className="mt-0.5 text-xs text-muted-foreground">
                            {booking.orderItem?.quantity || 1}{" "}
                            {t("ui.bookings.guests").toLowerCase()}
                          </p>
                        </div>
                        <div>
                          <StatusBadge status={booking.status} />
                          {booking.check_in_at && (
                            <span className="mt-1 block text-[11px] text-muted-foreground">
                              {new Intl.DateTimeFormat(locale, {
                                hour: "2-digit",
                                minute: "2-digit",
                              }).format(new Date(booking.check_in_at))}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center justify-end gap-2 border-t border-border pt-3 xl:border-0 xl:pt-0" onClick={(event) => event.stopPropagation()}>
                          {booking.status === "confirmed" ? (
                            <button
                              type="button"
                              onClick={() => checkIn(booking.id)}
                              title={t("ui.bookings.checkIn")}
                              className="vp-btn-row-action inline-flex h-9 cursor-pointer items-center gap-1.5 px-3.5 text-xs font-semibold outline-none"
                            >
                              <CheckIcon size={14} aria-hidden="true" />
                              <span>{t("ui.bookings.checkIn")}</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setSelectedBooking(booking)}
                              className="inline-flex h-9 cursor-pointer items-center rounded-full px-3 text-xs font-semibold text-muted-foreground transition-colors hover:bg-muted hover:text-primary"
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
            </>
            );
          })()}

          {!loading && (
            <SharedPagination
              currentPage={pagination.page}
              totalPages={pagination.totalPages}
              totalItems={pagination.total}
              pageSize={pagination.pageSize}
              onPageChange={(page) => {
                setPagination((current) => ({ ...current, page }));
                loadData(page);
              }} className="mt-0 border-t border-border px-0 py-3" />
          )}
        </section>
      </UnderlineSectionTabsContent>
      <UnderlineSectionTabsContent value="operating-hours" className="vp-panel-enter">
        <OperatingHoursPanel
          metadataLoading={metadataLoading}
          outlets={outlets}
          products={selectedOutletProducts}
          selectedOutlet={selectedScheduleOutlet}
          canEdit={isOutletManager}
          showOwnerScopeBanner={isVendorOwner && !isOutletManager}
          scheduleDraft={scheduleDraft}
          setScheduleDraft={setScheduleDraft}
          exceptions={exceptions}
          setExceptions={setExceptions}
          saveSchedule={saveSchedule}
          savingSchedule={savingSchedule}
          saveMessage={saveMessage}
          setScheduleOutletId={(id) => {
            setScheduleOutletId(id);
            setFilters((current) => ({
              ...current,
              outletId: id,
              productId: "",
            }));
          }}
          slots={slots}
          loading={loading}
          selectedIds={selectedIds}
          setSelectedIds={setSelectedIds}
          toggleSelected={toggleSelected}
          cancelSlot={cancelSlot}
          pagination={pagination}
          loadData={loadData}
        />
      </UnderlineSectionTabsContent>
      </UnderlineSectionTabs>

      {showSlotForm && vendorId && (
        <div className="vp-scrim-in fixed inset-0 z-50 flex items-center justify-center bg-slate-950/35 p-4 backdrop-blur-[2px] dark:bg-black/55">
          <div className="vp-sheet-up-in max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-[24px] border border-border bg-card p-6 shadow-[0_24px_60px_-18px_rgba(15,23,42,0.22)] dark:shadow-2xl">
            <SlotForm
              vendorId={vendorId}
              outlets={outlets}
              products={products}
              onSuccess={() => {
                setShowSlotForm(false);
                setTab("operating-hours");
                loadData(1);
              }}
              onClose={() => setShowSlotForm(false)}
            />
          </div>
        </div>
      )}
      <VendorSlideOver
        open={Boolean(selectedBooking)}
        onClose={() => setSelectedBooking(null)}
        title={selectedBooking?.customer?.full_name || t("ui.bookings.guest")}
        subtitle={selectedBooking ? (selectedBooking.display_id || `#${selectedBooking.id}`) : undefined}
        closeLabel={t("ui.bookings.close")}
        headerExtra={
          <p className="mb-1 text-[11px] font-semibold uppercase tracking-[0.07em] text-primary">
            {t("ui.bookings.reservationDetails")}
          </p>
        }
        footer={selectedBooking ? (
          <div className="flex gap-2">
            {selectedBooking.status === "confirmed" && (
              <button
                type="button"
                onClick={() => checkIn(selectedBooking.id)}
                className="vp-btn-primary inline-flex flex-1 cursor-pointer items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold outline-none"
              >
                <CheckIcon size={15} aria-hidden="true" /> {t("ui.bookings.checkIn")}
              </button>
            )}
            <button
              type="button"
              onClick={() => setSelectedBooking(null)}
              className="vp-btn-secondary cursor-pointer px-5 py-2.5 text-sm font-semibold outline-none"
            >
              {t("ui.bookings.close")}
            </button>
          </div>
        ) : undefined}
      >
        {selectedBooking && (
          <div className="space-y-4 text-sm">
            <div className="flex items-center gap-4 rounded-2xl border border-border bg-muted/60 p-3.5 dark:bg-secondary/40">
              <CompactThumbnail
                src={productImageUrl(selectedBooking.slot?.products?.cover_url)}
                alt={
                  selectedBooking.slot?.products?.name ||
                  selectedBooking.orderItem?.product_name ||
                  t("ui.bookings.experience")
                }
                size="md"
              />
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground">{t("ui.bookings.experience")}</p>
                <p className="mt-0.5 font-semibold text-foreground">
                  {selectedBooking.orderItem?.product_name || selectedBooking.slot?.products?.name}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {selectedBooking.slot?.starts_at && selectedBooking.orderItem?.products?.categories?.slug === "accommodation" ? formatStayRange(selectedBooking.slot.starts_at, selectedBooking.orderItem?.nights ?? 1) : <>
                    {dateLabel(selectedBooking.slot?.starts_at, locale, t("ui.bookings.noDate"))}{" "}–{" "}
                    {selectedBooking.slot?.ends_at
                      ? new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(new Date(selectedBooking.slot.ends_at))
                      : ""}
                  </>}
                </p>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-2xl border border-border bg-muted/50 p-4">
                <p className="text-xs text-muted-foreground">{t("ui.bookings.guests")}</p>
                <p className="mt-1 text-base font-bold tabular-nums text-foreground">
                  {selectedBooking.orderItem?.quantity || 1}
                </p>
              </div>
              <div className="rounded-2xl border border-border bg-muted/50 p-4">
                <p className="text-xs text-muted-foreground">{t("ui.bookings.status")}</p>
                <div className="mt-1">
                  <StatusBadge status={selectedBooking.status} />
                </div>
              </div>
            </div>
            <div className="space-y-1.5 rounded-2xl border border-border bg-muted/50 p-4 text-xs text-muted-foreground">
              <p className="text-sm font-medium text-foreground">
                {selectedBooking.customer?.email || t("ui.bookings.noEmailProvided")}
              </p>
              <p>
                {t("ui.bookings.outletValue", {
                  outlet:
                    selectBookingOutlet(
                      selectedBooking.orderItem?.outlets,
                      selectedBooking.slot?.outlets,
                    )?.name || t("ui.bookings.malaysiaOutlet"),
                })}
              </p>
            </div>
          </div>
        )}
      </VendorSlideOver>
    </div>
  );
}

interface OperatingHoursPanelProps {
  metadataLoading: boolean;
  outlets: Outlet[];
  products: Product[];
  selectedOutlet?: Outlet;
  canEdit: boolean;
  showOwnerScopeBanner: boolean;
  scheduleDraft: Record<DayKey, DaySchedule>;
  setScheduleDraft: React.Dispatch<
    React.SetStateAction<Record<DayKey, DaySchedule>>
  >;
  exceptions: DateException[];
  setExceptions: React.Dispatch<React.SetStateAction<DateException[]>>;
  saveSchedule: () => void;
  savingSchedule: boolean;
  saveMessage: string;
  setScheduleOutletId: (id: string) => void;
  slots: Slot[];
  loading: boolean;
  selectedIds: string[];
  setSelectedIds: React.Dispatch<React.SetStateAction<string[]>>;
  toggleSelected: (id: string) => void;
  cancelSlot: (id: string) => void;
  pagination: Pagination;
  loadData: (page?: number) => void;
}

interface WeeklyOperatingHoursRowProps {
  day: DayKey;
  label: string;
  value: DaySchedule;
  canEdit: boolean;
  labels: {
    open: string;
    closed: string;
    opensAt: string;
    closesAt: string;
  };
  onChange: (patch: Partial<DaySchedule>) => void;
}

function WeeklyOperatingHoursRow({
  day,
  label,
  value,
  canEdit,
  labels,
  onChange,
}: WeeklyOperatingHoursRowProps) {
  const isOpen = !value.closed;
  const disabled = !canEdit || !isOpen;

  return (
    <div
      data-day={day}
      className="grid gap-3 py-3 transition-colors md:grid-cols-[minmax(110px,0.8fr)_120px_minmax(280px,1.4fr)] md:items-center"
    >
      <div className="min-w-0">
        <p className={`text-sm font-semibold ${isOpen ? "text-foreground" : "text-muted-foreground"}`}>{label}</p>
      </div>

      <label
        className={`inline-flex h-9 items-center justify-center gap-2 rounded-full px-3 text-xs font-semibold transition-colors ${isOpen ? "bg-primary/[0.08] text-primary" : "bg-muted/70 text-muted-foreground"} ${canEdit ? "cursor-pointer hover:bg-primary/[0.13]" : "cursor-not-allowed opacity-70"}`}
      >
        <input
          type="checkbox"
          disabled={!canEdit}
          checked={isOpen}
          onChange={(event) => onChange({ closed: !event.target.checked })}
        />
        <span>{isOpen ? labels.open : labels.closed}</span>
      </label>

      <div className="flex min-w-0 items-center gap-2">
        <label
          className={`min-w-0 flex-1 rounded-xl border px-2 ${isOpen ? "border-input bg-card dark:border-border dark:bg-background" : "border-border/60 bg-muted/40"}`}
        >
          <span className="sr-only">{labels.opensAt}</span>
          <input
            type="time"
            disabled={disabled}
            value={value.open || "09:00"}
            onChange={(event) => onChange({ open: event.target.value })}
            className="h-9 min-w-0 w-full bg-transparent px-1 text-sm font-semibold tabular-nums text-foreground outline-none disabled:cursor-not-allowed disabled:text-muted-foreground"
          />
        </label>
        <span
          aria-hidden="true"
          className="shrink-0 text-sm font-semibold text-muted-foreground/50"
        >
          –
        </span>
        <label
          className={`min-w-0 flex-1 rounded-xl border px-2 ${isOpen ? "border-input bg-card dark:border-border dark:bg-background" : "border-border/60 bg-muted/40"}`}
        >
          <span className="sr-only">{labels.closesAt}</span>
          <input
            type="time"
            disabled={disabled}
            value={value.close || "18:00"}
            onChange={(event) => onChange({ close: event.target.value })}
            className="h-9 min-w-0 w-full bg-transparent px-1 text-sm font-semibold tabular-nums text-foreground outline-none disabled:cursor-not-allowed disabled:text-muted-foreground"
          />
        </label>
      </div>
    </div>
  );
}

function OperatingHoursPanel({
  metadataLoading,
  outlets,
  products,
  selectedOutlet,
  canEdit,
  showOwnerScopeBanner,
  scheduleDraft,
  setScheduleDraft,
  exceptions,
  setExceptions,
  saveSchedule,
  savingSchedule,
  saveMessage,
  setScheduleOutletId,
  slots,
  loading,
  selectedIds,
  setSelectedIds,
  toggleSelected,
  cancelSlot,
  pagination,
  loadData,
}: OperatingHoursPanelProps) {
  const { t, i18n } = useTranslation("vendor");
  const locale = i18n.resolvedLanguage || i18n.language;
  const showOutletSelector = metadataLoading || outlets.length > 1;
  const [isScheduleEditorOpen, setScheduleEditorOpen] = useState(false);
  const scheduleDirty =
    scheduleSignature(scheduleDraft) !==
      scheduleSignature(scheduleFor(selectedOutlet)) ||
    exceptionSignature(exceptions) !==
      exceptionSignature(exceptionEntries(selectedOutlet));
  const scheduleGroups = dayLabels.reduce(
    (groups, day) => {
      const value = scheduleDraft[day] || {};
      const key = value.closed
        ? "closed"
        : `${value.open || "09:00"}-${value.close || "18:00"}`;
      const group = groups.find((item) => item.key === key);
      if (group) group.days.push(day);
      else groups.push({ key, days: [day], value });
      return groups;
    },
    [] as Array<{ key: string; days: DayKey[]; value: DaySchedule }>,
  );

  useEffect(() => {
    setScheduleEditorOpen(false);
  }, [selectedOutlet?.id]);

  function addShortcutExceptions(shortcut: MalaysiaDateShortcut) {
    const dates = getMalaysiaDateShortcutDates(shortcut);
    setExceptions((current) => {
      const existingDates = new Set(current.map((exception) => exception.date));
      return [
        ...current,
        ...dates
          .filter((date) => !existingDates.has(date))
          .map((date) => ({
            date,
            open: "09:00",
            close: "18:00",
            closed: true,
            note: "",
          })),
      ];
    });
  }
  return (
    <div
      className={
        showOutletSelector
          ? "grid gap-5 xl:grid-cols-[250px_minmax(0,1fr)]"
          : "space-y-5"
      }
    >
      {showOutletSelector && (
        <aside className="rounded-2xl border border-border bg-card p-3 shadow-none">
          <div className="flex items-center justify-between px-2 pb-3">
            <div>
              <p className="text-sm font-semibold text-gray-900 dark:text-foreground">
                {t("ui.bookings.yourOutlets")}
              </p>
              <p className="text-xs text-gray-500 dark:text-muted-foreground">
                {t(
                  canEdit
                    ? "ui.bookings.selectToEdit"
                    : "ui.bookings.selectToView",
                )}
              </p>
            </div>
            <MapPointIcon size={17} className="text-primary" aria-hidden="true" />
          </div>
          <div className="space-y-1">
            {metadataLoading ? (
              <div className="space-y-2 p-2">
                {[1, 2, 3].map((item) => (
                  <div
                    key={item}
                    className="h-12 animate-pulse rounded-xl bg-muted"
                  />
                ))}
              </div>
            ) : (
              outlets.map((outlet) => (
                <button
                  type="button"
                  key={outlet.id}
                  onClick={() => setScheduleOutletId(outlet.id)}
                  className={`group flex w-full cursor-pointer items-center justify-between rounded-2xl px-3.5 py-3 text-left transition-[background-color,color,box-shadow,transform] duration-150 ease-[cubic-bezier(0.2,0,0,1)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.97] motion-reduce:transform-none ${selectedOutlet?.id === outlet.id ? "bg-secondary text-primary" : "text-muted-foreground hover:bg-muted/70 hover:text-foreground"}`}
                >
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold">
                      {outlet.name}
                    </span>
                    <span className="mt-1 block truncate text-xs text-muted-foreground">
                      {outlet.city || outlet.state || t("ui.bookings.malaysia")}
                    </span>
                  </span>
                  <AltArrowRightIcon size={15} className="shrink-0 transition-transform duration-150 ease-[cubic-bezier(0.2,0,0,1)] group-hover:translate-x-0.5 motion-reduce:transform-none" aria-hidden="true" />
                </button>
              ))
            )}
          </div>
        </aside>
      )}
      <div className="space-y-5">
        {showOwnerScopeBanner && !canEdit && (
          <aside
            role="note"
            aria-labelledby="bookings-hours-owner-scope-title"
            className="flex flex-col gap-3 rounded-2xl border border-primary/20 bg-secondary/40 px-4 py-3.5 text-sm sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="min-w-0">
              <p id="bookings-hours-owner-scope-title" className="font-semibold text-foreground">{t("ui.bookings.ownerReadOnlyBannerTitle")}</p>
              <p className="mt-0.5 text-xs leading-5 text-muted-foreground">{t("ui.bookings.ownerReadOnlyBannerBody")}</p>
            </div>
            <Link
              href="/vendor/outlets"
              className="vp-btn-secondary inline-flex min-h-10 shrink-0 items-center justify-center px-4 py-2 text-xs font-semibold outline-none"
            >
              {t("ui.bookings.manageOutletsCta")}
            </Link>
          </aside>
        )}
        <div className="rounded-2xl border border-border bg-card p-5 shadow-none">
          <div className="flex flex-col gap-3 border-b border-border pb-4 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <p className="text-xs font-semibold text-primary">
                {t("ui.bookings.weeklyHours")}
              </p>
              <h2 className="mt-1 text-xl font-bold text-gray-950 dark:text-foreground">
                {outletLabel(selectedOutlet, t("ui.bookings.allOutlets"))}
              </h2>
              <p className="mt-1 text-sm text-gray-500 dark:text-muted-foreground">
                {t(
                  canEdit
                    ? "ui.bookings.weeklyHoursDescription"
                    : "ui.bookings.weeklyHoursReadOnlyDescription",
                )}
              </p>
            </div>
            {canEdit ? (
              <div className="flex flex-wrap items-center justify-end gap-2">
                <span
                  className={`rounded-full px-3 py-1.5 text-xs font-semibold ${scheduleDirty ? "bg-amber-50 dark:bg-amber-500/10 text-amber-800 dark:text-amber-200 ring-1 ring-amber-200" : "bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-200 ring-1 ring-emerald-100"}`}
                >
                  {scheduleDirty
                    ? t("ui.bookings.unsavedChanges")
                    : t("ui.bookings.allChangesSaved")}
                </span>
                <button
                  type="button"
                  onClick={() => setScheduleEditorOpen((current) => !current)}
                  className="vp-btn-secondary inline-flex cursor-pointer items-center justify-center px-4 py-2.5 text-sm font-semibold outline-none"
                >
                  {isScheduleEditorOpen
                    ? t("ui.bookings.doneEditing")
                    : t("ui.bookings.editSchedule")}
                </button>
                {(isScheduleEditorOpen || scheduleDirty) && (
                  <button
                    type="button"
                    onClick={saveSchedule}
                    disabled={
                      savingSchedule || !selectedOutlet || !scheduleDirty
                    }
                    className="vp-btn-primary inline-flex cursor-pointer items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold outline-none disabled:pointer-events-none disabled:opacity-50"
                  >
                    <DisketteIcon size={15} aria-hidden="true" />{" "}
                    {savingSchedule
                      ? t("ui.bookings.saving")
                      : t("ui.bookings.saveHours")}
                  </button>
                )}
              </div>
            ) : (
              <span className="inline-flex items-center justify-center gap-2 rounded-full bg-muted px-4 py-2 text-sm font-semibold text-muted-foreground">
                <EyeIcon size={15} aria-hidden="true" /> {t("ui.bookings.viewOnly")}
              </span>
            )}
          </div>
          <div className="mt-4" data-booking-hours-summary>
            <p className="text-xs font-semibold text-muted-foreground">
              {t("ui.bookings.scheduleSummary")}
            </p>
            <div className="mt-3 grid divide-y divide-border sm:grid-cols-2 sm:divide-x sm:divide-y-0 xl:grid-cols-3">
              {scheduleGroups.map((group) => (
                <div
                  key={group.key}
                  className="py-2.5 sm:px-4 sm:first:pl-0"
                >
                  <p className="text-xs font-medium text-muted-foreground">
                    {group.days
                      .map((day) => t(`ui.bookings.days.${day}`))
                      .join(" · ")}
                  </p>
                  <p className="mt-1 text-sm font-semibold tabular-nums text-foreground">
                    {group.value.closed
                      ? t("ui.bookings.closed")
                      : `${group.value.open || "09:00"} – ${group.value.close || "18:00"}`}
                  </p>
                </div>
              ))}
            </div>
          </div>
          {isScheduleEditorOpen && (
            <div className="mt-4 divide-y divide-border border-t border-border pt-2">
              {dayLabels.map((day) => {
                const value = scheduleDraft[day] || {};
                return (
                  <WeeklyOperatingHoursRow
                    key={day}
                    day={day}
                    label={t(`ui.bookings.days.${day}`)}
                    value={value}
                    canEdit={canEdit}
                    labels={{
                      open: t("ui.bookings.open"),
                      closed: t("ui.bookings.closed"),
                      opensAt: t("ui.bookings.opensAt"),
                      closesAt: t("ui.bookings.closesAt"),
                    }}
                    onChange={(patch) =>
                      setScheduleDraft((current) => ({
                        ...current,
                        [day]: { ...current[day], ...patch },
                      }))
                    }
                  />
                );
              })}
            </div>
          )}
          {saveMessage && (
            <p className="mt-3 text-xs font-semibold text-primary">
              {saveMessage}
            </p>
          )}
        </div>
        <div className="rounded-2xl border border-border bg-card p-5 shadow-none">
          <div className="flex flex-col gap-4 border-b border-border pb-4 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <h2 className="text-base font-bold text-foreground">
                {t("ui.bookings.holidayHours")}
              </h2>
              <p className="mt-0.5 text-sm text-muted-foreground">
                {t("ui.bookings.exceptionsDescription")}
              </p>
            </div>
            {canEdit && (
              <button
                type="button"
                onClick={() =>
                  setExceptions((current) => [
                    ...current,
                    {
                      date: getMalaysiaDateInputValue(),
                      open: "09:00",
                      close: "18:00",
                      closed: true,
                      note: "",
                    },
                  ])
                }
                className="vp-btn-secondary inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold outline-none"
              >
                <AddCircleIcon size={14} aria-hidden="true" /> {t("ui.bookings.addException")}
              </button>
            )}
          </div>
          {canEdit && (
            <div className="mt-3.5 flex flex-wrap items-center gap-2 border-b border-border pb-3.5">
              <span className="mr-1 text-xs font-medium text-muted-foreground">
                {t("ui.bookings.quickAdd")}
              </span>
              <button
                type="button"
                onClick={() => addShortcutExceptions("today")}
                className="vp-btn-secondary cursor-pointer px-3 py-1 text-xs font-semibold outline-none"
              >
                {t("ui.bookings.today")}
              </button>
              <button
                type="button"
                onClick={() => addShortcutExceptions("tomorrow")}
                className="vp-btn-secondary cursor-pointer px-3 py-1 text-xs font-semibold outline-none"
              >
                {t("ui.bookings.tomorrow")}
              </button>
              <button
                type="button"
                onClick={() => addShortcutExceptions("weekend")}
                className="vp-btn-secondary cursor-pointer px-3 py-1 text-xs font-semibold outline-none"
              >
                {t("ui.bookings.thisWeekend")}
              </button>
            </div>
          )}
          <div className="divide-y divide-border">
            {exceptions.map((exception, index) => (
              <article
                key={exception.date + "-" + index}
                className="py-3.5"
              >
                <div className="flex flex-col gap-3 lg:flex-row lg:items-end">
                  <label className="min-w-0 flex-1 text-xs font-semibold text-muted-foreground">
                    <span className="mb-1.5 block">
                      {t("ui.bookings.exceptionDate")}
                    </span>
                    <input
                      type="date"
                      disabled={!canEdit}
                      value={exception.date}
                      onChange={(event) =>
                        setExceptions((current) =>
                          current.map((item, itemIndex) =>
                            itemIndex === index
                              ? { ...item, date: event.target.value }
                              : item,
                          ),
                        )
                      }
                      className="h-10 w-full rounded-lg border border-input bg-card px-3 text-sm font-medium text-foreground disabled:cursor-not-allowed disabled:opacity-60 dark:border-border dark:bg-background"
                    />
                  </label>
                  <div
                    className="flex flex-wrap gap-2"
                    role="group"
                    aria-label={t("ui.bookings.exceptionMode")}
                  >
                    <button
                      type="button"
                      disabled={!canEdit}
                      aria-pressed={Boolean(exception.closed)}
                      onClick={() =>
                        setExceptions((current) =>
                          current.map((item, itemIndex) =>
                            itemIndex === index
                              ? { ...item, closed: true }
                              : item,
                          ),
                        )
                      }
                      className={
                        exception.closed
                          ? "vp-btn-secondary-active cursor-pointer px-3.5 py-2 text-xs font-semibold outline-none disabled:cursor-not-allowed disabled:opacity-60"
                          : "vp-btn-secondary cursor-pointer px-3.5 py-2 text-xs font-semibold outline-none disabled:cursor-not-allowed disabled:opacity-60"
                      }
                    >
                      {t("ui.bookings.closedAllDay")}
                    </button>
                    <button
                      type="button"
                      disabled={!canEdit}
                      aria-pressed={!exception.closed}
                      onClick={() =>
                        setExceptions((current) =>
                          current.map((item, itemIndex) =>
                            itemIndex === index
                              ? { ...item, closed: false }
                              : item,
                          ),
                        )
                      }
                      className={
                        !exception.closed
                          ? "vp-btn-secondary-active cursor-pointer px-3.5 py-2 text-xs font-semibold outline-none disabled:cursor-not-allowed disabled:opacity-60"
                          : "vp-btn-secondary cursor-pointer px-3.5 py-2 text-xs font-semibold outline-none disabled:cursor-not-allowed disabled:opacity-60"
                      }
                    >
                      {t("ui.bookings.customHours")}
                    </button>
                  </div>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() =>
                        setExceptions((current) =>
                          current.filter((_, itemIndex) => itemIndex !== index),
                        )
                      }
                      aria-label={t("ui.bookings.removeException")}
                      className="inline-flex size-9 self-start cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/15 dark:hover:text-red-300 lg:self-end"
                    >
                      <CloseIcon size={15} aria-hidden="true" />
                    </button>
                  )}
                </div>
                {!exception.closed && (
                  <div className="mt-3 grid gap-3 pt-2 sm:grid-cols-2">
                    <label className="text-xs font-semibold text-muted-foreground">
                      {t("ui.bookings.opensAt")}
                      <input
                        type="time"
                        disabled={!canEdit}
                        value={exception.open || "09:00"}
                        onChange={(event) =>
                          setExceptions((current) =>
                            current.map((item, itemIndex) =>
                              itemIndex === index
                                ? { ...item, open: event.target.value }
                                : item,
                            ),
                          )
                        }
                        className="mt-1 h-10 w-full rounded-lg border border-input bg-card px-3 text-sm font-medium text-foreground disabled:cursor-not-allowed disabled:opacity-60 dark:border-border dark:bg-background"
                      />
                    </label>
                    <label className="text-xs font-semibold text-muted-foreground">
                      {t("ui.bookings.closesAt")}
                      <input
                        type="time"
                        disabled={!canEdit}
                        value={exception.close || "18:00"}
                        onChange={(event) =>
                          setExceptions((current) =>
                            current.map((item, itemIndex) =>
                              itemIndex === index
                                ? { ...item, close: event.target.value }
                                : item,
                            ),
                          )
                        }
                        className="mt-1 h-10 w-full rounded-lg border border-input bg-card px-3 text-sm font-medium text-foreground disabled:cursor-not-allowed disabled:opacity-60 dark:border-border dark:bg-background"
                      />
                    </label>
                  </div>
                )}
              </article>
            ))}
            {!exceptions.length && (
              <p className="py-6 text-center text-sm text-muted-foreground">
                {t("ui.bookings.noExceptions")}
              </p>
            )}
          </div>
        </div>
        <div
          className="overflow-hidden rounded-2xl border border-border bg-card shadow-none"
          data-booking-slot-list
        >
          <div className="flex items-center justify-between border-b border-border px-5 py-3">
            <p className="text-xs font-medium text-muted-foreground">
              {t("ui.bookings.slotsSummary", {
                slots: pagination.total,
                products: products.length,
              })}
            </p>
          </div>
          {(() => {
            const slotPageIds = slots.map((slot) => slot.id);
            const selectedSlotsOnPageCount = slotPageIds.filter((id) => selectedIds.includes(id)).length;
            const allSlotsOnPageSelected = slotPageIds.length > 0 && selectedSlotsOnPageCount === slotPageIds.length;
            const someSlotsOnPageSelected = selectedSlotsOnPageCount > 0 && !allSlotsOnPageSelected;
            const toggleSelectSlotsPage = () => {
              if (allSlotsOnPageSelected) {
                setSelectedIds((current) => current.filter((id) => !slotPageIds.includes(id)));
              } else {
                setSelectedIds((current) => [...new Set([...current, ...slotPageIds])]);
              }
            };
            return (
              <>
                {slots.length > 0 && (
                  <MobilePageSelectionBar
                    checked={allSlotsOnPageSelected}
                    indeterminate={someSlotsOnPageSelected}
                    onChange={() => toggleSelectSlotsPage()}
                    label={t("ui.bookings.selectSlots")}
                    selectedCount={selectedSlotsOnPageCount}
                    pageCount={slots.length}
                    className="xl:hidden md:hidden"
                  />
                )}
                <div className={`hidden ${outlets.length > 1 ? "md:grid-cols-[32px_minmax(220px,1.5fr)_minmax(130px,0.8fr)_110px_110px_90px]" : "md:grid-cols-[32px_minmax(240px,1.8fr)_110px_110px_90px]"} items-center gap-3 border-b border-border bg-transparent px-5 py-3 text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground md:grid`}>
                  <div className="flex items-center">
                    <PageSelectionCheckbox
                      checked={allSlotsOnPageSelected}
                      indeterminate={someSlotsOnPageSelected}
                      onChange={() => toggleSelectSlotsPage()}
                      ariaLabel={t("ui.bookings.selectSlots")}
                    />
                  </div>
                  <span>{t("ui.bookings.slotTime")}</span>
                  {outlets.length > 1 && <span>{t("ui.bookings.outlet")}</span>}
                  <span>{t("ui.bookings.bookedCapacity")}</span>
                  <span>{t("ui.bookings.slotStatus")}</span>
                  <span className="text-right">{t("ui.orders.actionColumn")}</span>
                </div>
              </>
            );
          })()}
          <div className="divide-y divide-border">
            {loading ? (
              <div className="space-y-3 p-5">
                {[1, 2, 3].map((item) => (
                  <div
                    key={item}
                    className="h-16 animate-pulse rounded-xl bg-gray-100 dark:bg-muted"
                  />
                ))}
              </div>
            ) : (
              slots.map((slot) => {
                const displayStatus = getSlotDisplayStatus(slot);
                const canCancel =
                  slot.booked === 0 && displayStatus === "available";
                return (
                  <article
                    key={slot.id}
                    className={`grid gap-3 px-5 py-4 transition hover:bg-muted/60 dark:hover:bg-secondary/40 ${outlets.length > 1 ? "md:grid-cols-[32px_minmax(220px,1.5fr)_minmax(130px,0.8fr)_110px_110px_90px]" : "md:grid-cols-[32px_minmax(240px,1.8fr)_110px_110px_90px]"} md:items-center`}
                  >
                    <input
                      type="checkbox"
                      checked={selectedIds.includes(slot.id)}
                      onChange={() => toggleSelected(slot.id)}
                      aria-label={t("ui.bookings.selectSlot", {
                        id: slotReference(slot),
                      })}
                    />
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-foreground">
                        {slot.products?.name || t("ui.bookings.experience")}
                      </p>
                      <p className="mt-1 whitespace-nowrap text-xs text-muted-foreground">
                        {t("strictMigration.bookingReference", {
                          date: dateLabel(
                            slot.starts_at,
                            locale,
                            t("ui.bookings.noDate"),
                          ),
                          reference: slotReference(slot),
                        })}
                      </p>
                    </div>
                    {outlets.length > 1 && (
                      <div className="text-xs text-muted-foreground">
                        <p className="truncate font-medium text-foreground">
                          {slot.outlets?.name || t("ui.bookings.outlet")}
                        </p>
                        <p className="mt-0.5 truncate">
                          {slot.outlets?.city || slot.outlets?.state || ""}
                        </p>
                      </div>
                    )}
                    <div>
                      <p className="text-sm font-semibold tabular-nums text-foreground">
                        {slot.booked}/{slot.capacity}
                      </p>
                    </div>
                    <div>
                      <StatusBadge status={displayStatus} />
                    </div>
                    <div className="flex justify-end">
                      {canCancel && (
                        <button
                          type="button"
                          onClick={() => cancelSlot(slot.id)}
                          className="cursor-pointer text-xs font-semibold text-red-600 dark:text-red-300 hover:underline"
                        >
                          {t("ui.bookings.cancel")}
                        </button>
                      )}
                    </div>
                  </article>
                );
              })
            )}
            {!slots.length && !loading && (
              <div className="px-6 py-16 text-center text-sm text-muted-foreground">
                {t("ui.bookings.noSlots")}
              </div>
            )}
          </div>
          <SharedPagination
            currentPage={pagination.page}
            totalPages={pagination.totalPages}
            totalItems={pagination.total}
            pageSize={pagination.pageSize}
            onPageChange={(page) => loadData(page)} className="mt-0 border-t border-border px-4 py-3" />
        </div>
      </div>
    </div>
  );
}
