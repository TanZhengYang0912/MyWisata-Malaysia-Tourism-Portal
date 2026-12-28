"use client";
/* eslint-disable react-hooks/set-state-in-effect */

import { useCallback, useEffect, useRef, useState } from "react";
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
import { useVendorReadOnly } from "@/hooks/use-vendor-read-only";
import { StatusBadge } from "@/components/vendor/status-badge";
import SlotForm from "@/components/vendor/slot-form";
import SlotPriceDialog from "@/components/vendor/slot-price-dialog";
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
import { downloadCsvFile, exportToCsv, fetchAllPages, generateCsvContent, type CsvColumn } from "@/lib/export-csv";
import { productImageUrl } from "@/lib/storage/product-image";
import { formatDate, formatDateTime, formatMYR } from "@/lib/i18n/format";
import { DEFAULT_LOCALE, isAppLocale } from "@/lib/i18n/locale";
import { getBookingSlotAvailability } from "@/lib/customer/booking-slot-presenter";
import { formatStayRange } from "@/lib/customer/booking-view";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { VendorMobileRecordCard } from "@/components/vendor/mobile-record-card";
import { VendorPageHeader } from "@/components/vendor/vendor-page-header";
import {
  MobilePageSelectionBar,
  PageSelectionCheckbox,
  UnderlineSectionTabs,
  UnderlineSectionTabsContent,
  UnderlineSectionTabsList,
  VendorCopyButton,
  VendorCustomerAvatar,
  VendorExportMenu,
  VendorSlideOver,
} from "@/components/vendor/vendor-primitives";
import { FilterDateRange, FilterSegmented, isInvalidDateRange } from "@/components/vendor/compact-filter-bar";
import { VendorListFilters } from "@/components/vendor/vendor-list-filters";
import {
  getMalaysiaDateInputValue,
  getMalaysiaDateShortcutDates,
  type MalaysiaDateShortcut,
} from "@/lib/datetime/date-input";
import { getMalaysiaTodayDate, malaysiaCsvDateTime } from "@/lib/datetime/malaysia";
import { requestErrorMessage } from "@/lib/request-error-message";
import { scanErrorText } from "@/lib/vendor/scan-error";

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
  outlet_ids?: string[];
  id: string;
  name: string;
  outlet_id: string;
  status: string;
  requires_booking: boolean;
  default_capacity?: number | null;
  cover_url?: string | null;
}
interface Booking {
  id: string;
  display_id?: string;
  status: string;
  created_at: string;
  check_in_at?: string | null;
  customer?: { full_name?: string; email?: string; avatar_url?: string | null };
  orderItem?: {
    product_name?: string;
    quantity?: number;
    nights?: number;
    slot_starts_at?: string | null;
    products?: { cover_url?: string | null; categories?: { slug?: string } | null } | null;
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
  /** Set while the shop has stopped selling: the capacity to return to. */
  capacity_before_stop?: number | null;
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
        timeZone: "Asia/Kuala_Lumpur",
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

function formatScheduleDayGroup(
  days: DayKey[],
  t: (key: string) => string,
): string {
  const ordered = dayLabels.filter((day) => days.includes(day));
  if (!ordered.length) return "";
  const runs: DayKey[][] = [];
  for (const day of ordered) {
    const index = dayLabels.indexOf(day);
    const lastRun = runs[runs.length - 1];
    if (lastRun && dayLabels.indexOf(lastRun[lastRun.length - 1]) === index - 1) {
      lastRun.push(day);
    } else {
      runs.push([day]);
    }
  }
  return runs
    .map((run) => {
      if (run.length >= 3) {
        return `${t(`ui.analytics.weekdays.${run[0]}`)} – ${t(`ui.analytics.weekdays.${run[run.length - 1]}`)}`;
      }
      return run.map((day) => t(`ui.analytics.weekdays.${day}`)).join(", ");
    })
    .join(", ");
}

/** A shared listing carries every outlet that sells it. */
const soldAt = (product: { outlet_id?: string | null; outlet_ids?: string[] }, outletId: string) =>
  product.outlet_ids?.includes(outletId) ?? product.outlet_id === outletId;

function slotReference(slot: Slot): string {
  const datePart = /^\d{4}-\d{2}-\d{2}/.test(slot.starts_at)
    ? getMalaysiaTodayDate(new Date(slot.starts_at)).replaceAll("-", "")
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
    if (!response.ok) throw new Error(errorMessage);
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
  const readOnly = useVendorReadOnly();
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
  const [closedDayWarning, setClosedDayWarning] = useState("");
  const [error, setError] = useState("");
  const [selectedBooking, setSelectedBooking] = useState<Booking | null>(null);
  const [showSlotForm, setShowSlotForm] = useState(false);
  const [pricedSlot, setPricedSlot] = useState<Slot | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [allFilteredSelected, setAllFilteredSelected] = useState(false);
  const listRequest = useRef<AbortController | null>(null);
  const [checkingIn, setCheckingIn] = useState(false);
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


  const selectedScheduleOutlet =
    outlets.find((outlet) => outlet.id === scheduleOutletId) || outlets[0];
  const selectedOutletProducts = products.filter(
    (product) =>
      soldAt(product, selectedScheduleOutlet?.id || "") &&
      product.requires_booking &&
      product.status === "active",
  );
  const filteredProducts = filters.outletId
    ? products.filter(
        (product) =>
          soldAt(product, filters.outletId) && product.requires_booking,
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
          requestErrorMessage(requestError, t("ui.bookings.loadSetupFailed")),
        ),
      )
      .finally(() => setMetadataLoading(false));
  }, [t, vendorId]);

  useEffect(() => {
    setScheduleDraft(scheduleFor(selectedScheduleOutlet));
    setExceptions(exceptionEntries(selectedScheduleOutlet));
  }, [selectedScheduleOutlet]);

  const [exporting, setExporting] = useState(false);
  const debouncedQ = useDebounce(filters.q, 300);

  const listParams = useCallback(() => {
    const params = new URLSearchParams({
      q: debouncedQ,
      status: filters.status,
      from: filters.from,
      to: filters.to,
    });
    if (filters.outletId) params.set("outletId", filters.outletId);
    if (filters.productId) params.set("productId", filters.productId);
    return params;
  }, [debouncedQ, filters.status, filters.from, filters.to, filters.outletId, filters.productId]);

  const loadData = useCallback(
    async (requestedPage = 1) => {
      if (!vendorId) return;
      listRequest.current?.abort();
      const request = new AbortController();
      listRequest.current = request;
      setLoading(true);
      setError("");
      const params = listParams();
      params.set("page", String(requestedPage));
      params.set("pageSize", "10");
      if (tab === "reservations" && linkedBookingId) params.set("bookingId", linkedBookingId);
      const endpoint = tab === "reservations" ? "bookings" : "slots";
      try {
        const response = await fetch(
          `/api/vendors/${vendorId}/${endpoint}?${params}`,
          { cache: "no-store", signal: request.signal },
        );
        const payload = await response.json();
        if (!response.ok)
          throw new Error(
            t("ui.bookings.loadFailed"),
          );
        if (request.signal.aborted) return;
        setPagination(payload.data?.pagination || emptyPagination);
        if (tab === "reservations") {
          setBookings(payload.data?.items || []);
          setStats(payload.data?.stats || {});
        } else setSlots(payload.data?.items || []);
      } catch (requestError) {
        if (request.signal.aborted) return;
        setError(
          requestErrorMessage(requestError, t("ui.bookings.loadFailed")),
        );
      } finally {
        if (!request.signal.aborted) setLoading(false);
      }
    },
    [linkedBookingId, listParams, tab, t, vendorId],
  );

  useEffect(() => {
    void loadData(1);
    return () => {
      listRequest.current?.abort();
      listRequest.current = null;
    };
  }, [loadData]);

  // A previous "all filtered" selection must never target a new search.
  useEffect(() => {
    setSelectedIds(current => current.length ? [] : current);
    setAllFilteredSelected(false);
    setBatchMessage("");
  }, [filters]);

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

  async function exportAllBookings(save: (rows: Booking[]) => void) {
    if (!vendorId || !bookings.length || exporting) return;
    setExporting(true);
    try {
      save(await fetchAllPages<Booking>(`/api/vendors/${vendorId}/bookings`, listParams()));
    } catch {
      showFeedback("error", t("actions.exportFailed"));
    } finally {
      setExporting(false);
    }
  }

  function handleExportBookings(rows: Booking[]) {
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
          b.slot?.starts_at ? malaysiaCsvDateTime(b.slot.starts_at) : "",
      },
      { header: "Quantity", accessor: (b) => b.orderItem?.quantity ?? 1 },
      { header: "Status", accessor: (b) => b.status },
      {
        header: "Check In Time",
        accessor: (b) =>
          b.check_in_at ? malaysiaCsvDateTime(b.check_in_at) : "",
      },
    ];
    exportToCsv(
      `bookings-${getMalaysiaTodayDate()}`,
      columns,
      rows,
    );
  }

  function handleExportReadableBookings(rows: Booking[]) {
    const columns: CsvColumn<Booking>[] = [
      { header: t("ui.bookings.csv.reference"), accessor: (b) => b.display_id || b.id },
      { header: t("ui.bookings.csv.customer"), accessor: (b) => b.customer?.full_name || t("ui.bookings.guest") },
      { header: t("ui.bookings.csv.email"), accessor: (b) => b.customer?.email || "" },
      { header: t("ui.bookings.csv.experience"), accessor: (b) => b.slot?.products?.name || b.orderItem?.product_name || "" },
      { header: t("ui.bookings.csv.dateTime"), accessor: (b) => { const startsAt = b.slot?.starts_at ?? b.orderItem?.slot_starts_at; return startsAt ? formatDateTime(startsAt, locale, { timeZone: "Asia/Kuala_Lumpur" }) : t("ui.bookings.noDate"); } },
      { header: t("ui.bookings.csv.quantity"), accessor: (b) => b.orderItem?.quantity ?? 1 },
      { header: t("ui.bookings.csv.status"), accessor: (b) => i18n.exists(`ui.status.${b.status}`, { ns: "vendor" }) ? t(`ui.status.${b.status}`) : b.status },
      { header: t("ui.bookings.csv.checkInTime"), accessor: (b) => b.check_in_at ? formatDateTime(b.check_in_at, locale, { timeZone: "Asia/Kuala_Lumpur" }) : "" },
    ];
    downloadCsvFile(`bookings-${getMalaysiaTodayDate()}-${locale}`, generateCsvContent(columns, rows));
  }

  async function checkIn(bookingId: string) {
    if (!vendorId || checkingIn || batchBusy) return;
    const activeList = listRequest.current;
    setCheckingIn(true);
    try {
      const response = await fetch(
        `/api/vendors/${vendorId}/bookings/${bookingId}/checkin`,
        { method: "POST" },
      );
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        const message = scanErrorText(payload.error, t("ui.bookings.checkInFailed"), t, locale);
        setError(message);
        showFeedback("error", message);
        return;
      }
      const returnedStatus = typeof payload.data?.status === "string" ? payload.data.status : null;
      if (returnedStatus === "in_use") {
        const used = payload.data?.pass?.entries_used;
        const limit = payload.data?.pass?.entry_limit;
        const feedbackText = typeof used === "number" && typeof limit === "number"
          ? `${t("ui.bookings.checkedIn")} (${used}/${limit})`
          : t("ui.bookings.checkedIn");
        showFeedback("success", feedbackText);
      } else {
        showFeedback("success", t("ui.bookings.checkedIn"));
      }
      setSelectedBooking(null);
      if (activeList === listRequest.current) await loadData(pagination.page);
    } catch {
      setSelectedBooking(null);
      showFeedback("error", t("ui.bookings.checkInTryAgain"));
      if (activeList === listRequest.current) await loadData(pagination.page);
    } finally {
      setCheckingIn(false);
    }
  }
  async function cancelSlot(slotId: string) {
    if (!vendorId || !(await confirm(t("ui.bookings.cancelSlotConfirm"), {
      confirmLabel: t("ui.bookings.cancelSlotAction"),
      cancelLabel: t("ui.bookings.keepSlotAction"),
    })))
      return;
    try {
      const response = await fetch(`/api/vendors/${vendorId}/slots/${slotId}`, {
        method: "DELETE",
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => null);
        const message = t(payload?.error?.code === "HAS_BOOKINGS" ? "ui.bookings.cancelSlotHasBookings" : "ui.bookings.cancelSlotTryAgain");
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
  const [sellingSlotId, setSellingSlotId] = useState<string | null>(null);
  /** Guests who already booked keep their places; the remaining places are taken off sale. */
  async function changeSelling(slot: Slot) {
    const onSale = slot.capacity_before_stop != null;
    const failedKey = onSale ? "ui.bookings.resumeSellingFailed" : "ui.bookings.stopSellingFailed";
    if (!vendorId || (!onSale && !(await confirm(t("ui.bookings.stopSellingConfirm", { count: slot.booked }), {
      confirmLabel: t("ui.bookings.stopSelling"),
    }))))
      return;
    setSellingSlotId(slot.id);
    try {
      const response = await fetch(`/api/vendors/${vendorId}/slots/${slot.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ onSale }),
      });
      // A guest who booked a moment ago changes the count, so the shop has to look again.
      showFeedback(response.ok ? "success" : "error", t(!response.ok ? failedKey : onSale ? "ui.bookings.sellingResumed" : "ui.bookings.sellingStopped"));
      loadData(pagination.page);
    } catch {
      showFeedback("error", t(failedKey));
    } finally {
      setSellingSlotId(null);
    }
  }
  async function saveSchedule() {
    if (!isOutletManager || !vendorId || !selectedScheduleOutlet) return;
    const exceptionDates = exceptions.map((exception) => exception.date);
    const dateProblem = exceptionDates.some((date) => !date)
      ? t("ui.bookings.exceptionDateMissing")
      : new Set(exceptionDates).size !== exceptionDates.length
        ? t("ui.bookings.exceptionDateTwice")
        : "";
    const problem = dateProblem || ([...Object.values(scheduleDraft), ...exceptions].some(hasNoLength) ? t("ui.bookings.sameOpenClose") : "");
    if (problem) {
      setError(problem);
      showFeedback("error", problem);
      return;
    }
    setSavingSchedule(true);
    setSaveMessage("");
    setClosedDayWarning("");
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
      if (!response.ok) {
        setError(t("ui.bookings.saveHoursFailed"));
        showFeedback("error", t("ui.bookings.saveHoursFailed"));
        return;
      }
      const persistedOperatingHours = payload.data?.operating_hours as
        OperatingHours | undefined;
      if (!persistedOperatingHours) {
        setError(t("ui.bookings.savedHoursMissing"));
        showFeedback("error", t("ui.bookings.savedHoursMissing"));
        return;
      }
      setOutlets((current) =>
        current.map((outlet) =>
          outlet.id === selectedScheduleOutlet.id
            ? { ...outlet, operating_hours: persistedOperatingHours }
            : outlet,
        ),
      );
      setSaveMessage(t("ui.bookings.hoursSaved"));
      showFeedback("success", t("ui.bookings.hoursSaved"));
      const openSlots = payload.data?.slotsOnClosedDays as { count: number; dates: string[] } | undefined;
      setClosedDayWarning(openSlots?.count
        ? t("ui.bookings.slotsOnClosedDays", {
          count: openSlots.count,
          dates: openSlots.dates.map((date) => formatDate(`${date}T12:00:00+08:00`, locale, { timeZone: "Asia/Kuala_Lumpur" })).join(", "),
        })
        : "");
    } catch {
      // The browser's own wording ("Failed to fetch") says nothing useful to a shop.
      setError(t("ui.bookings.saveHoursFailed"));
      showFeedback("error", t("ui.bookings.saveHoursFailed"));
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
    if (!vendorId || batchBusy || checkingIn || loading || filters.q !== debouncedQ) return;
    if (action === "cancel" && !(await confirm(t("ui.bookings.cancelSlotsConfirm", { count: allFilteredSelected ? pagination.total : selectedIds.length }), {
      confirmLabel: t("ui.bookings.cancelSelectedSlots"),
      cancelLabel: t("ui.bookings.keepSlotAction"),
    }))) return;
    const activeList = listRequest.current;
    setBatchBusy(true);
    setBatchMessage("");
    const entity = tab === "reservations" ? "bookings" : "slots";
    try {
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
      if (!response.ok) {
        setError(t("ui.common.batchFailed"));
        return;
      }
      if (activeList !== listRequest.current) return;
      const summary = (
        payload.data?.skipped
          ? t(action === "cancel" ? "ui.bookings.slotsCancelledSkipped" : "ui.bookings.batchSummarySkipped", {
              updated: payload.data.updated,
              skipped: payload.data.skipped,
            })
          : t("ui.bookings.batchSummary", {
              count: payload.data?.updated || 0,
              entity: t(`ui.bookings.entities.${entity}`),
            })
      );
      setBatchMessage(summary);
      showFeedback(payload.data?.updated ? "success" : "info", summary);
      setSelectedIds([]);
      setAllFilteredSelected(false);
      await loadData(1);
    } catch {
      // Reconcile an unknown result before permitting another selection.
      setSelectedIds([]);
      setAllFilteredSelected(false);
      showFeedback("error", t("ui.common.batchFailed"));
      if (activeList === listRequest.current) await loadData(1);
    } finally {
      setBatchBusy(false);
    }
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

  const hasFilters = Object.values(filters).some(Boolean);
  const showOutletColumn = outlets.length > 1;
  const reservationGridClass = showOutletColumn
    ? "xl:grid-cols-[28px_minmax(145px,1.1fr)_minmax(170px,1.5fr)_minmax(105px,0.9fr)_108px_108px_120px]"
    : "xl:grid-cols-[28px_minmax(150px,1.15fr)_minmax(160px,1.2fr)_minmax(120px,1fr)_108px_108px_120px]";

  return (
    <div className="space-y-7">
      <UnderlineSectionTabs<Tab> value={tab} onValueChange={switchTab} className="vp-booking-tabs gap-6 sm:gap-7">
      <VendorPageHeader
        className="vp-booking-heading"
        title={t("ui.bookings.title")}
        actions={<div className="vp-action-group flex flex-nowrap items-center gap-1.5 sm:gap-2">
          {isOutletManager && (
            <Link
              href="/vendor/scanner"
              aria-label={t("ui.bookings.openScanner")}
              title={t("ui.bookings.openScanner")}
              className="vp-btn-secondary inline-flex size-9 items-center justify-center p-0 text-xs font-semibold outline-none sm:h-10 sm:w-auto sm:gap-2 sm:px-4 sm:text-sm"
            >
              <QrCodeIcon size={15} className="vp-ico-scan" aria-hidden="true" />
              <span className="hidden sm:inline">{t("ui.bookings.openScanner")}</span>
            </Link>
          )}
          {tab === "reservations" && (
            <VendorExportMenu
              label={t("actions.export")}
              disabled={loading || exporting || bookings.length === 0}
              options={[
                {
                  key: "readable",
                  label: t("actions.exportReadableCsv"),
                  onSelect: () => void exportAllBookings(handleExportReadableBookings),
                },
                {
                  key: "raw",
                  label: t("actions.exportCsv"),
                  onSelect: () => void exportAllBookings(handleExportBookings),
                },
              ]}
            />
          )}
          {!readOnly && <button
            type="button"
            onClick={() => setShowSlotForm(true)}
            className="vp-btn-primary inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 px-3 text-xs font-semibold outline-none sm:h-10 sm:gap-2 sm:px-4 sm:text-sm"
          >
            <AddCircleIcon size={16} className="vp-ico-plus" aria-hidden="true" /> {t("ui.bookings.addSlotCompact")}
          </button>}
        </div>}
      />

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
          dock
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
          busy={batchBusy || checkingIn || loading || filters.q !== debouncedQ}
          message={batchMessage}
        />
      )}
      {tab === "operating-hours" && !readOnly && (
        <BatchActionBar
          dock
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
          busy={batchBusy || checkingIn || loading || filters.q !== debouncedQ}
          message={batchMessage}
        />
      )}
      {error && (
        <div className="rounded-xl border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-200">
          {error}
        </div>
      )}

      <UnderlineSectionTabsContent value="reservations" className="vp-panel-enter pt-1">
        <section className="min-w-0 space-y-2">
          <VendorListFilters
            embedded
            className="vp-booking-filters"
            tabs={{
              ariaLabel: t("ui.bookings.statusFilter"),
              value: filters.status,
              onChange: (status) => setFilters((current) => ({ ...current, status })),
              options: [
                { value: "", label: t("ui.bookings.allBookings"), count: (stats.confirmed || 0) + (stats.in_use || 0) + (stats.checked_in || 0) + (stats.cancelled || 0) },
                { value: "confirmed", label: t("ui.status.confirmed"), count: stats.confirmed || 0 },
                { value: "in_use", label: t("ui.status.in_use"), count: stats.in_use || 0 },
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
            applyDisabled={isInvalidDateRange(filters)}
          >
            <div className="space-y-2">
              <p className="text-xs font-semibold text-foreground">{t("ui.bookings.statusFilter")}</p>
              <FilterSegmented
                layout="grid"
                ariaLabel={t("ui.bookings.statusFilter")}
                options={[
                  { value: "", label: t("ui.bookings.allBookings") },
                  { value: "confirmed", label: t("ui.status.confirmed") },
                  { value: "in_use", label: t("ui.status.in_use") },
                  { value: "checked_in", label: t("ui.status.checked_in") },
                  { value: "cancelled", label: t("ui.status.cancelled") },
                ]}
                value={filters.status}
                onChange={(status) => setFilters((current) => ({ ...current, status }))}
              />
            </div>
            {outlets.length > 1 && (
              <label className="block space-y-2 text-xs font-semibold text-foreground">
                <span>{t("ui.bookings.outlet")}</span>
                <select
                  value={filters.outletId}
                  onChange={(event) => setOutletFilter(event.target.value)}
                  aria-label={t("ui.bookings.outlet")}
                  className="vp-filter-field font-normal outline-none"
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
            <label className="block space-y-2 text-xs font-semibold text-foreground">
              <span>{t("ui.bookings.experience")}</span>
              <select
                value={filters.productId}
                onChange={(event) => setFilters((current) => ({ ...current, productId: event.target.value }))}
                aria-label={t("ui.bookings.experience")}
                className="vp-filter-field font-normal outline-none"
              >
                <option value="">{t("ui.bookings.allExperiences")}</option>
                {filteredProducts.map((product) => (
                  <option key={product.id} value={product.id}>{product.name}</option>
                ))}
              </select>
            </label>
            <div className="border-t border-border/70 pt-4">
              <FilterDateRange
                legend={t("filters.dateRange")}
                value={{ from: filters.from, to: filters.to }}
                onChange={(range) => setFilters((current) => ({ ...current, ...range }))}
              />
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
              <p>{t(hasFilters ? "ui.bookings.noMatches" : "ui.bookings.noReservationsYet")}</p>
              {hasFilters && <button
                type="button"
                onClick={clearFilters}
                className="mt-2 text-xs font-semibold text-primary hover:underline"
              >
                {t("ui.common.clearFilters")}
              </button>}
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
              <div data-mobile-booking-list className="grid gap-3 py-3 sm:grid-cols-2 xl:hidden">
                {bookings.map((booking) => {
                  const bookingOutlet = selectBookingOutlet(
                    booking.orderItem?.outlets,
                    booking.slot?.outlets,
                  );
                  const quantity = booking.orderItem?.quantity || 1;
                  const guests = t(quantity === 1 ? "ui.bookings.oneGuest" : "ui.bookings.guestCount", { count: quantity });
                  const startsAt = booking.slot?.starts_at ?? booking.orderItem?.slot_starts_at ?? undefined;
                  const stay = startsAt && booking.orderItem?.products?.categories?.slug === "accommodation"
                    ? formatStayRange(startsAt, booking.orderItem?.nights ?? 1)
                    : null;
                  const lineTotal = Number(
                    booking.orderItem?.line_total ??
                      booking.slot?.products?.base_price ??
                      0,
                  );
                  const displayBookingId = booking.display_id || `#${booking.id.slice(0, 8)}`;
                  const isSelected = selectedIds.includes(booking.id);
                  const productTitle =
                    booking.orderItem?.product_name ||
                    booking.slot?.products?.name ||
                    t("ui.bookings.experience");
                  return (
                    <VendorMobileRecordCard
                      key={booking.id}
                      onClick={() => setSelectedBooking(booking)}
                      className={isSelected ? "border-primary/40 bg-primary/[0.03] dark:bg-primary/10" : undefined}
                      header={
                        <div className="flex min-w-0 flex-1 items-start gap-2.5">
                          <label
                            onClick={(event) => event.stopPropagation()}
                            className="-ml-1.5 -mt-0.5 flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg hover:bg-muted/60"
                          >
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => toggleSelected(booking.id)}
                              aria-label={t("ui.bookings.selectBooking", {
                                id: booking.display_id || booking.id.slice(0, 8),
                              })}
                            />
                          </label>
                          <VendorCustomerAvatar
                            name={booking.customer?.full_name || t("ui.bookings.guest")}
                            src={booking.customer?.avatar_url}
                            size="sm"
                          />
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-semibold text-foreground">
                              {booking.customer?.full_name || t("ui.bookings.guest")}
                            </p>
                            <div
                              onClick={(event) => event.stopPropagation()}
                              className="mt-0.5 flex min-w-0 items-center gap-1 text-xs text-muted-foreground"
                            >
                              <span className="truncate font-mono tabular-nums">{displayBookingId}</span>
                              <VendorCopyButton
                                value={displayBookingId}
                                label={t("ui.bookings.copyBookingId", { id: displayBookingId })}
                                copiedLabel={t("ui.bookings.bookingIdCopied", { id: displayBookingId })}
                                onCopied={(id) => showFeedback("success", t("ui.bookings.bookingIdCopied", { id }))}
                                onCopyError={(id) => showFeedback("error", t("ui.bookings.bookingIdCopyFailed", { id }))}
                                alwaysVisible
                              />
                            </div>
                          </div>
                          <div className="shrink-0 text-right">
                            <StatusBadge status={booking.status} />
                            {booking.check_in_at && (
                              <span className="mt-1 block text-[11px] tabular-nums text-muted-foreground">
                                {new Intl.DateTimeFormat(locale, {
                                  hour: "2-digit",
                                  minute: "2-digit",
                                  timeZone: "Asia/Kuala_Lumpur",
                                }).format(new Date(booking.check_in_at))}
                              </span>
                            )}
                          </div>
                        </div>
                      }
                      footer={
                        <div className="flex items-center justify-between gap-2" onClick={(event) => event.stopPropagation()}>
                          <p className="whitespace-nowrap text-sm font-semibold tabular-nums text-foreground">
                            {lineTotal > 0 ? formatMYR(lineTotal) : t("ui.bookings.freeToExplore")}
                          </p>
                          {booking.status === "confirmed" || booking.status === "in_use" ? (
                            <button
                              type="button"
                              disabled={checkingIn || batchBusy}
                              onClick={() => checkIn(booking.id)}
                              title={t("ui.bookings.checkIn")}
                              className="vp-btn-row-action inline-flex h-8 cursor-pointer items-center gap-1.5 px-3 text-xs font-semibold outline-none"
                            >
                              <CheckIcon size={14} className="vp-ico-tilt" aria-hidden="true" />
                              <span>{t("ui.bookings.checkIn")}</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setSelectedBooking(booking)}
                              className="inline-flex h-8 cursor-pointer items-center rounded-full px-3 text-xs font-semibold text-muted-foreground transition-colors hover:bg-muted hover:text-primary"
                            >
                              {t("ui.orders.viewDetails")}
                            </button>
                          )}
                        </div>
                      }
                    >
                      <div className="flex items-center gap-2.5 rounded-xl bg-[var(--vp-soft,#f3f4f6)] p-2.5 dark:bg-white/[0.04]">
                        <CompactThumbnail
                          src={productImageUrl(booking.slot?.products?.cover_url ?? booking.orderItem?.products?.cover_url)}
                          alt={productTitle}
                          kind="experience"
                          size="sm"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-foreground">{productTitle}</p>
                          <p className="mt-0.5 text-xs tabular-nums text-muted-foreground">
                            {stay || dateLabel(startsAt, locale, t("ui.bookings.noTime"))} · {guests}
                          </p>
                          {showOutletColumn && bookingOutlet?.name && (
                            <p className="mt-0.5 truncate text-xs text-muted-foreground">
                              {outletShortName(bookingOutlet.name)}
                            </p>
                          )}
                        </div>
                      </div>
                    </VendorMobileRecordCard>
                  );
                })}
              </div>
            <div className="hidden overflow-x-auto xl:block">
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
                  <span>{showOutletColumn ? t("ui.orders.outletColumn") : t("ui.bookings.csv.dateTime")}</span>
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
                    const quantity = booking.orderItem?.quantity || 1;
                    const guests = t(quantity === 1 ? "ui.bookings.oneGuest" : "ui.bookings.guestCount", { count: quantity });
                    const startsAt = booking.slot?.starts_at ?? booking.orderItem?.slot_starts_at ?? undefined;
                    const stay = startsAt && booking.orderItem?.products?.categories?.slug === "accommodation"
                      ? formatStayRange(startsAt, booking.orderItem?.nights ?? 1)
                      : null;
                    const lineTotal = Number(
                      booking.orderItem?.line_total ??
                        booking.slot?.products?.base_price ??
                        0,
                    );
                    const displayBookingId = booking.display_id || `#${booking.id.slice(0, 8)}`;
                    return (
                      <article
                        key={booking.id}
                        data-vp-reservation={booking.status}
                        data-selected={selectedIds.includes(booking.id)}
                        onClick={(event) => {
                          event.currentTarget.querySelector("button")?.focus({ preventScroll: true });
                          setSelectedBooking(booking);
                        }}
                        className={`group vp-row-interactive grid cursor-pointer gap-3 px-1 py-4 ${reservationGridClass} xl:items-center xl:gap-4 xl:px-2`}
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
                        <div className="vp-booking-customer min-w-0">
                          <VendorCustomerAvatar
                            name={booking.customer?.full_name || t("ui.bookings.guest")}
                            src={booking.customer?.avatar_url}
                          />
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
                          <div className="mt-0.5 flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
                            <span className="whitespace-nowrap font-mono tabular-nums">{displayBookingId}</span>
                            <VendorCopyButton
                              value={displayBookingId}
                              label={t("ui.bookings.copyBookingId", { id: displayBookingId })}
                              copiedLabel={t("ui.bookings.bookingIdCopied", { id: displayBookingId })}
                              onCopied={(id) => showFeedback("success", t("ui.bookings.bookingIdCopied", { id }))}
                              onCopyError={(id) => showFeedback("error", t("ui.bookings.bookingIdCopyFailed", { id }))}
                            />
                          </div>
                        </div>
                        <div className="flex min-w-0 items-center gap-3">
                          <CompactThumbnail
                            src={productImageUrl(
                              booking.slot?.products?.cover_url ?? booking.orderItem?.products?.cover_url,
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
                            <p className={`mt-1 text-xs text-muted-foreground ${showOutletColumn ? "" : "xl:hidden"}`}>
                              {stay || dateLabel(startsAt, locale, t("ui.bookings.noTime"))}
                            </p>
                            <p className="mt-1 hidden text-xs text-muted-foreground xl:block">
                              {guests}
                            </p>
                          </div>
                        </div>
                        {showOutletColumn ? (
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
                        ) : (
                          <div className="hidden text-sm xl:block">
                            {stay || (startsAt ? formatDate(startsAt, locale) : t("ui.bookings.noTime"))}
                            {!stay && startsAt && (
                              <p className="mt-1 text-xs text-muted-foreground">
                                {formatDateTime(startsAt, locale, { timeStyle: "short" })}
                              </p>
                            )}
                          </div>
                        )}
                        <div className="xl:text-right">
                          <p className="whitespace-nowrap text-sm font-semibold tabular-nums text-foreground">
                            {lineTotal > 0
                              ? formatMYR(lineTotal)
                              : t("ui.bookings.freeToExplore")}
                          </p>
                          <p className="mt-0.5 text-xs text-muted-foreground xl:hidden">
                            {guests}
                          </p>
                        </div>
                        <div>
                          <StatusBadge status={booking.status} />
                          {booking.check_in_at && (
                            <span className="mt-1 block text-[11px] text-muted-foreground">
                              {new Intl.DateTimeFormat(locale, {
                                hour: "2-digit",
                                minute: "2-digit",
                                timeZone: "Asia/Kuala_Lumpur",
                              }).format(new Date(booking.check_in_at))}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center justify-end gap-2 border-t border-border pt-3 xl:border-0 xl:pt-0" onClick={(event) => event.stopPropagation()}>
                          {booking.status === "confirmed" || booking.status === "in_use" ? (
                            <button
                              type="button"
                              disabled={checkingIn || batchBusy}
                              onClick={() => checkIn(booking.id)}
                              title={t("ui.bookings.checkIn")}
                              className="vp-btn-row-action inline-flex h-9 cursor-pointer items-center gap-1.5 px-3.5 text-xs font-semibold outline-none"
                            >
                              <CheckIcon size={14} className="vp-ico-tilt" aria-hidden="true" />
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
      <UnderlineSectionTabsContent value="operating-hours" className="vp-panel-enter pt-1">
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
          closedDayWarning={closedDayWarning}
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
          changeSelling={changeSelling}
          changePrice={setPricedSlot}
          sellingSlotId={sellingSlotId}
          pagination={pagination}
          loadData={loadData}
        />
      </UnderlineSectionTabsContent>
      </UnderlineSectionTabs>

      {showSlotForm && vendorId && (
        <Dialog open onOpenChange={(open) => { if (!open) setShowSlotForm(false); }}>
          <DialogContent hideCloseButton aria-describedby={undefined} className="vp-slot-form max-h-[90dvh] overflow-y-auto rounded-3xl">
            <DialogTitle className="sr-only">{t("ui.bookings.addSlotCompact")}</DialogTitle>
            <SlotForm
              vendorId={vendorId}
              outlets={outlets}
              products={products}
              initialProductId={filters.productId || undefined}
              onSuccess={() => {
                setShowSlotForm(false);
                if (tab === "operating-hours") void loadData(1);
                else switchTab("operating-hours");
              }}
              onClose={() => setShowSlotForm(false)}
            />
          </DialogContent>
        </Dialog>
      )}
      {pricedSlot && vendorId && (
        <SlotPriceDialog
          vendorId={vendorId}
          slot={pricedSlot}
          title={pricedSlot.products?.name || t("ui.bookings.experience")}
          time={[
            dateLabel(pricedSlot.starts_at, locale, t("ui.bookings.noDate")),
            outlets.length > 1 ? pricedSlot.outlets?.name : null,
          ].filter(Boolean).join(" · ")}
          onSaved={() => {
            setPricedSlot(null);
            void loadData(pagination.page);
          }}
          onClose={() => setPricedSlot(null)}
        />
      )}
      <VendorSlideOver
        inspector
        open={Boolean(selectedBooking)}
        onClose={() => setSelectedBooking(null)}
        title={selectedBooking?.customer?.full_name || t("ui.bookings.guest")}
        subtitle={selectedBooking ? (
          <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
            <span>{selectedBooking.display_id || `#${selectedBooking.id}`}</span>
            <VendorCopyButton
              value={selectedBooking.display_id || `#${selectedBooking.id}`}
              label={t("ui.bookings.copyBookingId", { id: selectedBooking.display_id || `#${selectedBooking.id}` })}
              copiedLabel={t("ui.bookings.bookingIdCopied", { id: selectedBooking.display_id || `#${selectedBooking.id}` })}
              onCopied={(id) => showFeedback("success", t("ui.bookings.bookingIdCopied", { id }))}
              onCopyError={(id) => showFeedback("error", t("ui.bookings.bookingIdCopyFailed", { id }))}
              alwaysVisible
            />
          </span>
        ) : undefined}
        closeLabel={t("ui.bookings.close")}
        headerExtra={
          <p className="mb-1 text-[11.5px] font-medium tracking-[0.02em] text-muted-foreground/75">
            {t("ui.bookings.reservationDetails")}
          </p>
        }
        footer={selectedBooking ? (
          <div className="flex gap-2">
            {(selectedBooking.status === "confirmed" || selectedBooking.status === "in_use") && (
              <button
                type="button"
                disabled={checkingIn || batchBusy}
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
            <div className="flex items-center gap-4 border-b border-border pb-5">
              <CompactThumbnail
                src={productImageUrl(selectedBooking.slot?.products?.cover_url ?? selectedBooking.orderItem?.products?.cover_url)}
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
                    {dateLabel(selectedBooking.slot?.starts_at ?? selectedBooking.orderItem?.slot_starts_at ?? undefined, locale, t("ui.bookings.noDate"))}
                    {selectedBooking.slot?.ends_at
                      ? ` – ${new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(new Date(selectedBooking.slot.ends_at))}`
                      : ""}
                  </>}
                </p>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="py-1">
                <p className="text-xs text-muted-foreground">{t("ui.bookings.guests")}</p>
                <p className="mt-1 text-base font-bold tabular-nums text-foreground">
                  {selectedBooking.orderItem?.quantity || 1}
                </p>
              </div>
              <div className="py-1">
                <p className="text-xs text-muted-foreground">{t("ui.bookings.status")}</p>
                <div className="mt-1" data-booking-status={selectedBooking.status}>
                  <StatusBadge status={selectedBooking.status} />
                </div>
              </div>
            </div>
            <div className="space-y-1.5 break-words border-t border-border pt-5 text-xs text-muted-foreground">
              <div className="mb-5 flex items-center justify-between gap-3 border-b border-border pb-5">
                <span>{t("ui.orders.totalColumn")}</span>
                <strong className="text-base tabular-nums text-foreground">
                  {(() => {
                    const selectedTotal = Number(selectedBooking.orderItem?.line_total ?? selectedBooking.slot?.products?.base_price ?? 0);
                    return selectedTotal > 0 ? formatMYR(selectedTotal) : t("ui.bookings.freeToExplore");
                  })()}
                </strong>
              </div>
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
  closedDayWarning: string;
  setScheduleOutletId: (id: string) => void;
  slots: Slot[];
  loading: boolean;
  selectedIds: string[];
  setSelectedIds: React.Dispatch<React.SetStateAction<string[]>>;
  toggleSelected: (id: string) => void;
  cancelSlot: (id: string) => void;
  changeSelling: (slot: Slot) => void;
  changePrice: (slot: Slot) => void;
  sellingSlotId: string | null;
  pagination: Pagination;
  loadData: (page?: number) => void;
}

/** A session shows its own price when it has one; otherwise it sells at the listing's normal price. */
function SlotPrice({ slot, locale, canEdit, onEdit, compact = false }: {
  slot: Slot;
  locale: string;
  canEdit: boolean;
  onEdit: (slot: Slot) => void;
  compact?: boolean;
}) {
  const { t } = useTranslation("vendor");
  const hasOwnPrice = slot.price_override !== null;
  return (
    <div className={compact ? "mt-2 flex min-h-11 items-center justify-between gap-3" : "min-w-0"}>
      <p className={hasOwnPrice ? "whitespace-nowrap text-sm font-semibold tabular-nums text-foreground" : "text-xs text-muted-foreground"}>
        {hasOwnPrice ? formatMYR(Number(slot.price_override), isAppLocale(locale) ? locale : DEFAULT_LOCALE) : t("slotPrice.normal")}
        {hasOwnPrice && <span className="ml-1.5 text-xs font-normal text-muted-foreground">{t("slotPrice.special")}</span>}
      </p>
      {canEdit && (
        <button
          type="button"
          onClick={() => onEdit(slot)}
          aria-label={t("slotPrice.editLabel", {
            name: slot.products?.name || t("ui.bookings.experience"),
            time: dateLabel(slot.starts_at, locale, t("ui.bookings.noDate")),
          })}
          className={`cursor-pointer whitespace-nowrap text-xs font-semibold text-primary hover:underline ${compact ? "min-h-11 px-1" : "mt-0.5"}`}
        >
          {t("slotPrice.edit")}
        </button>
      )}
    </div>
  );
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
    nextDay: string;
  };
  onChange: (patch: Partial<DaySchedule>) => void;
}

/** Closing at or before the opening time means the outlet stays open past midnight. */
function closesNextDay(value: DaySchedule) {
  return (value.close || "18:00") <= (value.open || "09:00");
}

function isFullDay(value: DaySchedule) {
  return value.open === "00:00" && value.close === "00:00";
}

/** 00:00 to 00:00 is a full day; any other equal pair is a typing mistake. */
function hasNoLength(value: DaySchedule) {
  const open = value.open || "09:00";
  return !value.closed && open === (value.close || "18:00") && open !== "00:00";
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
          className={`flex min-w-0 flex-1 items-center rounded-xl border px-2 ${isOpen ? "border-input bg-card dark:border-border dark:bg-background" : "border-border/60 bg-muted/40"}`}
        >
          <span className="sr-only">{labels.closesAt}</span>
          <input
            type="time"
            disabled={disabled}
            value={value.close || "18:00"}
            onChange={(event) => onChange({ close: event.target.value })}
            className="h-9 min-w-0 w-full bg-transparent px-1 text-sm font-semibold tabular-nums text-foreground outline-none disabled:cursor-not-allowed disabled:text-muted-foreground"
          />
          {isOpen && closesNextDay(value) && <span className="shrink-0 whitespace-nowrap text-[11px] font-semibold text-amber-700 dark:text-amber-300">{labels.nextDay}</span>}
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
  closedDayWarning,
  setScheduleOutletId,
  slots,
  loading,
  selectedIds,
  setSelectedIds,
  toggleSelected,
  cancelSlot,
  changeSelling,
  changePrice,
  sellingSlotId,
  pagination,
  loadData,
}: OperatingHoursPanelProps) {
  const { t, i18n } = useTranslation("vendor");
  const readOnly = useVendorReadOnly();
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
  const slotGridClass = outlets.length > 1
    ? "xl:grid-cols-[32px_minmax(170px,1.5fr)_minmax(110px,0.8fr)_124px_148px_96px_90px]"
    : "xl:grid-cols-[32px_minmax(240px,1.8fr)_144px_152px_112px_90px]";

  return (
    <div
      className={
        showOutletSelector
          ? "grid gap-8 xl:grid-cols-[224px_minmax(0,1fr)] xl:items-start"
          : "space-y-8"
      }
    >
      {showOutletSelector && (
        <aside className="min-w-0 xl:sticky xl:top-20 xl:border-r xl:border-border xl:pr-6">
          <div className="flex items-center justify-between border-b border-border/70 pb-3">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
                {t("ui.bookings.yourOutlets")}
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground/80">
                {t(
                  canEdit
                    ? "ui.bookings.selectToEdit"
                    : "ui.bookings.selectToView",
                )}
              </p>
            </div>
            <MapPointIcon size={16} className="shrink-0 text-muted-foreground" aria-hidden="true" />
          </div>
          <div className="mt-2 space-y-0.5">
            {metadataLoading ? (
              <div className="space-y-2 py-2">
                {[1, 2].map((item) => (
                  <div key={item} className="space-y-1.5 rounded-xl px-2.5 py-2.5">
                    <div className="h-3.5 w-32 animate-pulse rounded bg-muted/80" />
                    <div className="h-2.5 w-20 animate-pulse rounded bg-muted/50" />
                  </div>
                ))}
              </div>
            ) : (
              outlets.map((outlet) => {
                const active = selectedOutlet?.id === outlet.id;
                return (
                  <button
                    type="button"
                    key={outlet.id}
                    onClick={() => setScheduleOutletId(outlet.id)}
                    className={`group flex w-full cursor-pointer items-center justify-between rounded-r-xl border-l-2 px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${active ? "border-l-primary bg-primary/[0.055] text-primary dark:bg-primary/15" : "border-l-transparent text-muted-foreground hover:bg-muted/50 hover:text-foreground dark:hover:bg-white/[0.04]"}`}
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold">
                        {outlet.name}
                      </span>
                      <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                        {outlet.city || outlet.state || t("ui.bookings.malaysia")}
                      </span>
                    </span>
                    <AltArrowRightIcon size={14} className={`vp-ico-arrow-r shrink-0 ${active ? "opacity-100" : "opacity-0 group-hover:opacity-70"}`} aria-hidden="true" />
                  </button>
                );
              })
            )}
          </div>
        </aside>
      )}
      <div className="min-w-0 space-y-9">
        {showOwnerScopeBanner && !canEdit && (
          <aside
            role="note"
            aria-labelledby="bookings-hours-owner-scope-title"
            className="flex flex-col gap-3 rounded-2xl bg-muted/45 px-5 py-4 text-sm sm:flex-row sm:items-center sm:justify-between dark:bg-white/[0.035]"
          >
            <div className="flex min-w-0 items-start gap-3">
              <span className="mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/[0.06] text-primary dark:bg-primary/15">
                <EyeIcon size={15} aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p id="bookings-hours-owner-scope-title" className="font-semibold text-foreground">{t("ui.bookings.ownerReadOnlyBannerTitle")}</p>
                <p className="mt-0.5 text-xs leading-5 text-muted-foreground">{t("ui.bookings.ownerReadOnlyBannerBody")}</p>
              </div>
            </div>
            <Link
              href="/vendor/outlets"
              className="vp-btn-secondary inline-flex h-9 shrink-0 items-center justify-center gap-1.5 px-3.5 text-xs font-semibold outline-none"
            >
              <span>{t("ui.bookings.manageOutletsCta")}</span>
              <AltArrowRightIcon size={13} className="vp-ico-arrow-r" aria-hidden="true" />
            </Link>
          </aside>
        )}

        <section className="min-w-0">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
                {t("ui.bookings.weeklyHours")}
              </p>
              {metadataLoading && !selectedOutlet ? (
                <div className="mt-1.5 h-6 w-48 animate-pulse rounded-md bg-muted/70" />
              ) : (
                <h2 className="mt-1 text-lg font-semibold tracking-[-0.02em] text-foreground">
                  {outletLabel(selectedOutlet, t("ui.bookings.allOutlets"))}
                </h2>
              )}
              {(canEdit || !showOwnerScopeBanner) && (
                <p className="mt-1 text-sm text-muted-foreground">
                  {t(
                    canEdit
                      ? "ui.bookings.weeklyHoursDescription"
                      : "ui.bookings.weeklyHoursReadOnlyDescription",
                  )}
                </p>
              )}
            </div>
            {canEdit ? (
              <div className="flex flex-wrap items-center justify-end gap-2">
                <span
                  className={`rounded-full px-3 py-1.5 text-xs font-semibold ${scheduleDirty ? "bg-amber-50 dark:bg-amber-500/10 text-amber-800 dark:text-amber-200" : "bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-200"}`}
                >
                  {scheduleDirty
                    ? t("ui.bookings.unsavedChanges")
                    : t("ui.bookings.allChangesSaved")}
                </span>
                <button
                  type="button"
                  onClick={() => setScheduleEditorOpen((current) => !current)}
                  className="vp-btn-secondary inline-flex h-9 cursor-pointer items-center justify-center px-4 text-xs font-semibold outline-none sm:text-sm"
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
                    className="vp-btn-primary inline-flex h-9 cursor-pointer items-center justify-center gap-2 px-4 text-xs font-semibold outline-none disabled:pointer-events-none disabled:opacity-50 sm:text-sm"
                  >
                    <DisketteIcon size={15} aria-hidden="true" />{" "}
                    {savingSchedule
                      ? t("ui.bookings.saving")
                      : t("ui.bookings.saveHours")}
                  </button>
                )}
              </div>
            ) : !showOwnerScopeBanner ? (
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <EyeIcon size={14} aria-hidden="true" /> {t("ui.bookings.viewOnly")}
              </span>
            ) : null}
          </div>

          <div className="mt-4" data-booking-hours-summary>
            <p className="text-xs font-medium text-muted-foreground">
              {t("ui.bookings.scheduleSummary")}
            </p>
            <div className="mt-2.5 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
              <div className="flex flex-wrap items-center gap-x-7 gap-y-2">
                {scheduleGroups.map((group) => (
                  <div key={group.key} className="flex items-baseline gap-2.5">
                    <span className="text-sm font-medium text-muted-foreground">
                      {formatScheduleDayGroup(group.days, t)}
                    </span>
                    <span
                      className={`text-sm font-semibold tabular-nums ${group.value.closed ? "text-muted-foreground" : "text-foreground"}`}
                    >
                      {group.value.closed
                        ? t("ui.bookings.closed")
                        : isFullDay(group.value)
                          ? t("ui.bookings.openAllDay")
                          : `${group.value.open || "09:00"} – ${group.value.close || "18:00"}`}
                    </span>
                  </div>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-1">
                {dayLabels.map((day) => {
                  const isOpen = !scheduleDraft[day]?.closed;
                  return (
                    <span
                      key={day}
                      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium ${isOpen ? "bg-primary/[0.06] text-primary dark:bg-primary/15" : "text-muted-foreground/55 line-through"}`}
                    >
                      {t(`ui.analytics.weekdays.${day}`)}
                    </span>
                  );
                })}
              </div>
            </div>
          </div>

          {isScheduleEditorOpen && (
            <div className="mt-5 divide-y divide-border/70 border-t border-border/70 pt-1">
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
                      nextDay: t(isFullDay(value) ? "ui.bookings.openAllDay" : "ui.bookings.closesNextDay"),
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
          {closedDayWarning && (
            <p role="alert" className="mt-3 rounded-xl bg-amber-50 px-4 py-3 text-xs font-semibold leading-5 text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">
              {closedDayWarning}
            </p>
          )}
        </section>

        <section className="min-w-0 border-t border-border pt-8">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-base font-semibold tracking-[-0.018em] text-foreground">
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
                className="vp-btn-secondary inline-flex h-9 shrink-0 cursor-pointer items-center justify-center gap-1.5 px-3.5 text-xs font-semibold outline-none"
              >
                <AddCircleIcon size={14} className="vp-ico-plus" aria-hidden="true" /> {t("ui.bookings.addException")}
              </button>
            )}
          </div>
          {canEdit && (
            <div className="mt-3.5 flex flex-wrap items-center gap-2">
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
          {exceptions.length > 0 ? (
            <div className="mt-4 divide-y divide-border/70 border-t border-border/70">
              {exceptions.map((exception, index) => (
                <article
                  key={exception.date + "-" + index}
                  className="py-4"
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
                        <CloseIcon size={15} className="vp-ico-close" aria-hidden="true" />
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
                        {closesNextDay(exception) && <span className="ml-1.5 text-amber-700 dark:text-amber-300">{t(isFullDay(exception) ? "ui.bookings.openAllDay" : "ui.bookings.closesNextDay")}</span>}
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
            </div>
          ) : (
            <p className="mt-3 text-sm text-muted-foreground">
              {t("ui.bookings.noExceptions")}
            </p>
          )}
        </section>

        <section
          className="min-w-0 border-t border-border pt-8"
          data-booking-slot-list
        >
          <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-base font-semibold tracking-[-0.018em] text-foreground">
              {t("ui.products.timeSlots")}
            </h2>
            <p className="text-xs font-medium tabular-nums text-muted-foreground">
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
            if (loading) {
              return (
                <div className="divide-y divide-border border-t border-border">
                  {[1, 2, 3].map((item) => (
                    <div
                      key={item}
                      className="flex items-center justify-between gap-4 px-2 py-4"
                    >
                      <div className="space-y-2">
                        <div className="h-4 w-48 animate-pulse rounded bg-muted/80" />
                        <div className="h-3 w-36 animate-pulse rounded bg-muted/50" />
                      </div>
                      <div className="flex items-center gap-6">
                        <div className="h-4 w-12 animate-pulse rounded bg-muted/60" />
                        <div className="h-4 w-16 animate-pulse rounded bg-muted/50" />
                      </div>
                    </div>
                  ))}
                </div>
              );
            }
            if (!slots.length) {
              return (
                <div className="flex flex-col items-center justify-center gap-2 border-t border-border py-12 text-center">
                  <ClockCircleIcon size={22} className="text-muted-foreground/55" aria-hidden="true" />
                  <p className="text-sm text-muted-foreground">
                    {t("ui.bookings.noSlots")}
                  </p>
                </div>
              );
            }
            return (
              <>
                <MobilePageSelectionBar
                  checked={allSlotsOnPageSelected}
                  indeterminate={someSlotsOnPageSelected}
                  onChange={() => toggleSelectSlotsPage()}
                  label={t("ui.bookings.selectSlots")}
                  selectedCount={selectedSlotsOnPageCount}
                  pageCount={slots.length}
                  className="xl:hidden"
                />
                <div data-mobile-slot-list className="grid gap-3 py-3 sm:grid-cols-2 xl:hidden">
                  {slots.map((slot) => {
                    const displayStatus = getSlotDisplayStatus(slot);
                    const canCancel = !readOnly && slot.booked === 0 && (displayStatus === "available" || (slot.capacity_before_stop != null && displayStatus === "full"));
                    const isStopped = slot.capacity_before_stop != null && displayStatus === "full";
                      const canStopSelling = !readOnly && (isStopped || (slot.booked > 0 && displayStatus === "available"));
                    const isSelected = selectedIds.includes(slot.id);
                    return (
                      <VendorMobileRecordCard
                        key={slot.id}
                        className={isSelected ? "border-primary/40 bg-primary/[0.03] dark:bg-primary/10" : undefined}
                        header={
                          <div className="flex min-w-0 flex-1 items-start gap-2.5">
                            <label className="-ml-1.5 -mt-0.5 flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg hover:bg-muted/60">
                              <input
                                type="checkbox"
                                checked={isSelected}
                                onChange={() => toggleSelected(slot.id)}
                                aria-label={t("ui.bookings.selectSlot", {
                                  id: slotReference(slot),
                                })}
                              />
                            </label>
                            <div className="min-w-0 flex-1">
                              <p className="break-words text-sm font-semibold leading-snug text-foreground">
                                {slot.products?.name || t("ui.bookings.experience")}
                              </p>
                              {outlets.length > 1 && (
                                <p className="mt-0.5 truncate text-xs text-muted-foreground">
                                  {slot.outlets?.name || t("ui.bookings.outlet")}
                                </p>
                              )}
                            </div>
                            <StatusBadge status={isStopped ? "sales_stopped" : displayStatus} />
                          </div>
                        }
                        footer={
                          <div className="flex items-center justify-between gap-2">
                            <div className="text-xs text-muted-foreground">
                              <span>{t("ui.bookings.bookedCapacity")}</span>{" "}
                              <span className="font-semibold tabular-nums text-foreground">
                                {slot.booked}/{slot.capacity_before_stop ?? slot.capacity}
                              </span>
                            </div>
                            {canStopSelling && (
                              <button
                                type="button"
                                onClick={() => changeSelling(slot)}
                                disabled={sellingSlotId === slot.id}
                                className="cursor-pointer whitespace-nowrap text-xs font-semibold text-primary hover:underline disabled:cursor-wait disabled:opacity-50"
                              >
                                {t(isStopped ? "ui.bookings.resumeSelling" : "ui.bookings.stopSelling")}
                              </button>
                            )}
                            {canCancel && (
                              <button
                                type="button"
                                onClick={() => cancelSlot(slot.id)}
                                className="cursor-pointer text-xs font-semibold text-red-600 hover:underline dark:text-red-300"
                              >
                                {t("ui.bookings.cancel")}
                              </button>
                            )}
                          </div>
                        }
                      >
                        <div className="rounded-xl bg-[var(--vp-soft,#f3f4f6)] px-3 py-2 text-xs tabular-nums text-muted-foreground dark:bg-white/[0.04]">
                          {t("strictMigration.bookingReference", {
                            date: dateLabel(slot.starts_at, locale, t("ui.bookings.noDate")),
                            reference: slotReference(slot),
                          })}
                        </div>
                        <SlotPrice slot={slot} locale={locale} canEdit={!readOnly && (displayStatus === "available" || displayStatus === "full")} onEdit={changePrice} compact />
                      </VendorMobileRecordCard>
                    );
                  })}
                </div>
                <div className="hidden overflow-x-auto xl:block">
                  <div className={`grid ${slotGridClass} items-center gap-3 border-b border-border bg-transparent px-2 py-3 text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground`}>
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
                    <span className="whitespace-nowrap">{t("ui.bookings.bookedCapacity")}</span>
                    <span>{t("slotPrice.column")}</span>
                    <span>{t("ui.bookings.slotStatus")}</span>
                    <span className="text-right">{t("ui.orders.actionColumn")}</span>
                  </div>
                  <div className="divide-y divide-border">
                    {slots.map((slot) => {
                      const displayStatus = getSlotDisplayStatus(slot);
                      const canCancel = !readOnly && slot.booked === 0 && (displayStatus === "available" || (slot.capacity_before_stop != null && displayStatus === "full"));
                      const isStopped = slot.capacity_before_stop != null && displayStatus === "full";
                      const canStopSelling = !readOnly && (isStopped || (slot.booked > 0 && displayStatus === "available"));
                      return (
                        <article
                          key={slot.id}
                          className={`vp-row-interactive grid gap-3 px-2 py-4.5 ${slotGridClass} xl:items-center`}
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
                            <p className="mt-1 break-words text-xs text-muted-foreground">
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
                              {slot.booked}/{slot.capacity_before_stop ?? slot.capacity}
                            </p>
                          </div>
                          <SlotPrice slot={slot} locale={locale} canEdit={!readOnly && (displayStatus === "available" || displayStatus === "full")} onEdit={changePrice} />
                          <div>
                            <StatusBadge status={isStopped ? "sales_stopped" : displayStatus} />
                          </div>
                          <div className="flex justify-end gap-3">
                            {canStopSelling && (
                              <button
                                type="button"
                                onClick={() => changeSelling(slot)}
                                disabled={sellingSlotId === slot.id}
                                className="cursor-pointer whitespace-nowrap text-xs font-semibold text-primary hover:underline disabled:cursor-wait disabled:opacity-50"
                              >
                                {t(isStopped ? "ui.bookings.resumeSelling" : "ui.bookings.stopSelling")}
                              </button>
                            )}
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
                    })}
                  </div>
                </div>
              </>
            );
          })()}
          {!loading && pagination.total > 0 && (
            <SharedPagination
              currentPage={pagination.page}
              totalPages={pagination.totalPages}
              totalItems={pagination.total}
              pageSize={pagination.pageSize}
              onPageChange={(page) => loadData(page)}
              className="mt-0 border-t border-border px-0 py-3"
            />
          )}
        </section>
      </div>
    </div>
  );
}
