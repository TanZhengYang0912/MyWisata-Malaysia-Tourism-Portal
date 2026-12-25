"use client";

import { formatStayRange } from "@/lib/customer/booking-view";
import { useTranslation } from "react-i18next";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { CustomerPageShell, CustomerPageTitle } from "@/components/customer/customer-page-shell";
import { SeeMoreLink } from "@/components/customer/see-more-link";
import { useAuth } from "@/components/providers/auth";
import { useActionFeedback } from "@/components/providers/action-feedback";
import { ArrowRight, CalendarClock, Check, ChevronDown, ImageOff, Info, Minus, Plus, Search, ShoppingCart, Tag, Trash2, X } from "lucide-react";
import { cartItemKey, useCart } from "@/components/providers/cart";
import * as catalogueApi from "@/backend/domains/catalogue";
import { mapWithConcurrencyTwo, getBookingSlots, getVoucherByCode, getVouchers } from "@/backend/domains/catalogue";
import { cartOutletIds, useOutletsByIds } from "@/hooks/use-outlets-by-ids";
import { getSelectedOutletStock } from "@/lib/customer/outlet-shop";
import { resolveCartLinePrice } from "@/backend/core/helpers";
import { EmptyState } from "@/components/shared/empty-state";
import { ReferencePrice } from "@/components/shared/reference-price";
import { Button } from "@/components/ui/button";
import type { Activity, BookingSlot, CartItem, Outlet, StayBookingDetails, Voucher } from "@/backend/core/types";
import { formatDate, formatMYRNumber } from "@/lib/i18n/format";
import { DEFAULT_LOCALE, isAppLocale } from "@/lib/i18n/locale";
import {
  getCartLineAvailability,
  resolveBookingSlotLookupStatus,
  type BookingSlotLookupState,
} from "@/lib/customer/cart-availability";
import { StayGuestDetailsDialog } from "@/components/customer/stay-guest-details-dialog";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { NAV_FORWARD } from "@/lib/customer/page-transitions";

type VoucherOption = {
  voucher: Voucher;
  discountAmount: number;
  scopeLabel?: string;
};

type CustomerTranslator = ReturnType<typeof useTranslation>["t"];

function voucherDiscountLabel(voucher: Voucher, t: CustomerTranslator) {
  if (voucher.type === "percent") return t("ui.cart.discountPercent", { value: voucher.value, ns: "customer" });
  if (voucher.type === "fixed") return t("ui.cart.discountFixed", { value: formatMYRNumber(voucher.value), ns: "customer" });
  if (voucher.buyQuantity && voucher.freeQuantity) return t("ui.voucherHub.buyGet", { buy: voucher.buyQuantity, free: voucher.freeQuantity, ns: "customer" });
  return t("ui.cart.buyOneGetOne", { ns: "customer" });
}

function resolveVoucherScopeLabel(voucher: Voucher, outlets: Map<string, Outlet>, activities: Activity[], t: CustomerTranslator) {
  if (voucher.platformCap) return t("ui.voucherHub.platform", { ns: "customer" });
  const outletName = voucher.outletId ? outlets.get(voucher.outletId)?.name : undefined;
  const partnerName = voucher.vendorId
    ? [...outlets.values()].find((outlet) => outlet.vendorId === voucher.vendorId)?.vendorName
    : undefined;
  const productName = voucher.productId ? activities.find((activity) => activity.id === voucher.productId)?.name : undefined;

  if (productName && outletName) return t("ui.cart.scopeProductOutlet", { product: productName, outlet: outletName, ns: "customer" });
  if (productName && partnerName) return t("ui.cart.scopeProductPartner", { product: productName, partner: partnerName, ns: "customer" });
  if (productName) return t("ui.cart.scopeProduct", { product: productName, ns: "customer" });
  if (outletName) return t("ui.cart.scopeOutlet", { outlet: outletName, ns: "customer" });
  if (partnerName) return t("ui.cart.scopePartner", { partner: partnerName, ns: "customer" });
  return t("ui.cart.scopeEligible", { ns: "customer" });
}

function VoucherOptionCard({
  option,
  applied,
  hasAppliedVoucher = false,
  onApply,
  hideAction = false,
  compact = false,
}: {
  option: VoucherOption;
  applied: boolean;
  hasAppliedVoucher?: boolean;
  onApply: () => void;
  hideAction?: boolean;
  compact?: boolean;
}) {
  const { t: tCustomer, i18n } = useTranslation("customer");
  const { voucher, discountAmount } = option;
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  return (
    <div className={compact ? "flex items-center justify-between gap-3 py-3 first:pt-1 last:pb-0" : "flex items-center justify-between gap-3 rounded-xl border border-slate-200/80 bg-white px-4 py-3 dark:border-border dark:bg-card"}>
      <div className="min-w-0">
        <p className="break-words whitespace-normal text-[13px] font-semibold text-foreground">{voucher.name ?? voucher.code}</p>
        {option.scopeLabel && <p className="mt-0.5 break-words whitespace-normal text-xs text-muted-foreground">{option.scopeLabel}</p>}
        <p className="mt-0.5 text-xs text-muted-foreground">
          {voucherDiscountLabel(voucher, tCustomer)}
          {voucher.minSpend > 0 ? ` · ${tCustomer("ui.cart.minimumSpend", { value: formatMYRNumber(voucher.minSpend) })}` : ""}
        </p>
        <p className="mt-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
          {voucher.expiresAt
            ? tCustomer("ui.cart.saveEnds", { amount: formatMYRNumber(discountAmount), date: formatDate(voucher.expiresAt, locale, { day: "numeric", month: "short" }) })
            : tCustomer("ui.cart.saveNoEnd", { amount: formatMYRNumber(discountAmount) })}
        </p>
      </div>
      {!hideAction && (
        <button
          type="button"
          onClick={onApply}
          disabled={applied || hasAppliedVoucher}
          title={hasAppliedVoucher ? tCustomer("ui.cart.removeCurrentBeforeSwitch") : undefined}
          className="inline-flex h-8 shrink-0 cursor-pointer items-center rounded-full border border-slate-200/90 bg-white px-3.5 text-xs font-medium text-primary shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition hover:border-primary/30 hover:bg-primary/5 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45 dark:border-border dark:bg-secondary/60 dark:hover:bg-secondary"
        >
          {applied ? tCustomer("ui.actions.applied") : tCustomer("ui.actions.apply")}
        </button>
      )}
    </div>
  );
}

export default function CartPage() {
  const { t: tCustomer } = useTranslation("customer");
  const { items, itemsLoading, itemsLoadError, reloadItems, activities = [], activitiesReady, activitiesFailed, reloadActivities, selectedKeys, selectedItems, toggleSelected, setAllSelected, setGroupSelected, updateQty, removeItem, removeItems, updateStayDetails, totals } = useCart();
  const { showFeedback } = useActionFeedback();
  const { currentUser } = useAuth();
  const [code, setCode] = useState("");
  const [appliedVoucher, setAppliedVoucher] = useState<Voucher | null>(null);
  const [appliedClaimId, setAppliedClaimId] = useState<string | null>(null);
  const [deepLinkedVoucher, setDeepLinkedVoucher] = useState<{ code: string; claimId: string | null } | null>(null);
  const [voucherError, setVoucherError] = useState<string | null>(null);
  const [cartActionError, setCartActionError] = useState(false);
  const [cartActionErrorCode, setCartActionErrorCode] = useState<string | null>(null);
  const [pendingMutationKeys, setPendingMutationKeys] = useState<Set<string>>(() => new Set());
  const pendingMutationKeysRef = useRef<Set<string>>(new Set());
  const [removingUnavailable, setRemovingUnavailable] = useState(false);
  const removingUnavailableRef = useRef(false);
  const { outlets: outletRows, status: outletsStatus } = useOutletsByIds(cartOutletIds(items, activities));
  const outlets = useMemo(() => new Map(outletRows.map((outlet) => [outlet.id, outlet])), [outletRows]);
  const [slotsById, setSlotsById] = useState<Map<string, BookingSlot>>(new Map());
  const [bookingSlotsLoad, setBookingSlotsLoad] = useState<BookingSlotLookupState>({ requestToken: null, status: "loaded" });
  const [vouchers, setVouchers] = useState<Voucher[]>([]);
  const [voucherOptions, setVoucherOptions] = useState<VoucherOption[]>([]);
  const [loadingVouchers, setLoadingVouchers] = useState(false);
  const [showManualVoucher, setShowManualVoucher] = useState(false);
  const [showAllVouchers, setShowAllVouchers] = useState(false);
  const [voucherSearch, setVoucherSearch] = useState("");
  const [voucherTypeFilter, setVoucherTypeFilter] = useState<"all" | Voucher["type"]>("all");
  const [stayInfoIndex, setStayInfoIndex] = useState<number | null>(null);
  const [stayEditIndex, setStayEditIndex] = useState<number | null>(null);
  const [stayDialogKey, setStayDialogKey] = useState(0);

  // Prices and stock are kept while the visitor browses; opening the cart must show today's numbers.
  useEffect(() => { reloadActivities?.(); }, [reloadActivities]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const voucher = params.get("voucher")?.trim();
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (voucher) setDeepLinkedVoucher({ code: voucher, claimId: params.get("claim") });
  }, []);

  const bookingSlotIds = useMemo(
    () => [...new Set(items.flatMap((item) => (item.slotId ? [item.slotId] : [])))],
    [items],
  );
  const bookingSlotKey = bookingSlotIds.join(",");
  const bookingActivityIds = useMemo(
    () => [...new Set(items.filter((item) => item.slotId).map((item) => item.activityId))],
    [items],
  );
  const bookingActivityKey = bookingActivityIds.join(",");
  const bookingActivityRequestToken = useMemo(() => Symbol(bookingActivityKey), [bookingActivityKey]);
  const bookingSlotsStatus = resolveBookingSlotLookupStatus(
    bookingActivityIds.length > 0,
    bookingActivityRequestToken,
    bookingSlotsLoad,
  );

  useEffect(() => {
    let active = true;
    if (!bookingActivityKey || !bookingSlotKey) {
      return () => { active = false; };
    }

    const slotIds = bookingSlotKey.split(",");
    const activityIds = bookingActivityKey.split(",");
    const hasBatchedByIds = "getBookingSlotsByIds" in catalogueApi
      && typeof catalogueApi.getBookingSlotsByIds === "function";
    const loadBatchedSlots = hasBatchedByIds
      ? catalogueApi.getBookingSlotsByIds(slotIds).then((slots) => [slots])
      : Promise.all(activityIds.map((id) => getBookingSlots(id)));
    loadBatchedSlots
      .then((lists) => {
        if (!active) return;
        setSlotsById(new Map(lists.flat().map((slot) => [slot.id, slot])));
        setBookingSlotsLoad({ requestToken: bookingActivityRequestToken, status: "loaded" });
      })
      .catch(() => {
        if (!active) return;
        setSlotsById(new Map());
        setBookingSlotsLoad({ requestToken: bookingActivityRequestToken, status: "error" });
      });
    return () => { active = false; };
  }, [bookingActivityKey, bookingSlotKey, bookingActivityRequestToken]);

  const linePriceFor = useCallback((activity: Activity, item: CartItem) => {
    const resolved = resolveCartLinePrice(activity, item, { now: new Date(), productIds: items.map(line => line.activityId), slotPriceOverride: item.slotId ? slotsById.get(item.slotId)?.priceOverride : undefined });
    return resolved.available ? resolved.unitPrice : 0;
  }, [items, slotsById]);

  const { subtotal, discount, total } = totals(currentUser ? appliedVoucher ?? undefined : undefined, new Map([...slotsById.values()].flatMap(slot => slot.priceOverride === undefined ? [] : [[slot.id, slot.priceOverride]])));
  const selectAllRef = useRef<HTMLInputElement>(null);
  // Customers can only read open outlets, so one that is missing after loading has closed.
  const isOutletClosed = useCallback((activity: Activity, item: CartItem) => {
    return outletsStatus === "loaded" && !outlets.has(item.outletId ?? activity.outletId);
  }, [outlets, outletsStatus]);
  const selectableKeys = useMemo(
    () => items.flatMap((item) => {
      const activity = activities.find((candidate) => candidate.id === item.activityId);
      if (!activity) return [];
      if (isOutletClosed(activity, item)) return [];
      if (activity.categorySlug === "accommodation" && !item.stayDetails) return [];
      if (!resolveCartLinePrice(activity, item, { now: new Date(), productIds: items.map(line => line.activityId) }).available) return [];
      const stockLimit = !activity.requiresBooking ? getSelectedOutletStock(activity, item.outletId ?? activity.outletId, item.variantId) : undefined;
      const slot = item.slotId ? slotsById.get(item.slotId) : undefined;
      const availability = getCartLineAvailability({
        slotId: item.slotId,
        slot,
        slotLookupStatus: bookingSlotsStatus,
        quantity: item.qty,
        stockLimit,
      });
      return availability.available ? [cartItemKey(item)] : [];
    }),
    [activities, bookingSlotsStatus, isOutletClosed, items, slotsById],
  );
  const selectedSelectableCount = selectableKeys.filter((key) => selectedKeys.has(key)).length;
  const allSelected = selectableKeys.length > 0 && selectedSelectableCount === selectableKeys.length;
  const partiallySelected = selectedSelectableCount > 0 && !allSelected;

  useEffect(() => {
    if (selectAllRef.current) selectAllRef.current.indeterminate = partiallySelected;
  }, [partiallySelected]);

  const outletGroups = useMemo(() => {
    const groups = new Map<string, { outletId: string; rows: { item: (typeof items)[number]; index: number }[] }>();
    items.forEach((item, index) => {
      const activity = activities.find((candidate) => candidate.id === item.activityId);
      const outletId = activity && !isOutletClosed(activity, item) ? (item.outletId ?? activity.outletId) : "unavailable";
      const group = groups.get(outletId) ?? { outletId, rows: [] };
      group.rows.push({ item, index });
      groups.set(outletId, group);
    });
    const selectableSet = new Set(selectableKeys);
    return [...groups.values()]
      .sort((a, b) => Number(a.outletId === "unavailable") - Number(b.outletId === "unavailable"))
      .map((group) => {
        const groupSelectableKeys = group.rows.map(({ item }) => cartItemKey(item)).filter((key) => selectableSet.has(key));
        const selectedCount = groupSelectableKeys.filter((key) => selectedKeys.has(key)).length;
        const groupSubtotal = group.rows.reduce((sum, { item }) => {
          if (!selectedKeys.has(cartItemKey(item))) return sum;
          const activity = activities.find((candidate) => candidate.id === item.activityId);
          if (!activity) return sum;
          const price = linePriceFor(activity, item);
          return sum + price * item.qty;
        }, 0);
        return {
          ...group,
          outlet: outlets.get(group.outletId),
          groupSelectableKeys,
          groupSubtotal,
          allSelected: groupSelectableKeys.length > 0 && selectedCount === groupSelectableKeys.length,
          partiallySelected: selectedCount > 0 && selectedCount < groupSelectableKeys.length,
        };
      });
  }, [items, activities, isOutletClosed, outlets, selectableKeys, selectedKeys, linePriceFor]);

  const unavailableKeys = useMemo(() => {
    if (!activitiesReady || activitiesFailed) return [];
    const byId = new Map(activities.map((activity) => [activity.id, activity]));
    return items.filter((item) => {
      const activity = byId.get(item.activityId);
      return !activity || isOutletClosed(activity, item);
    }).map(cartItemKey);
  }, [activities, activitiesFailed, activitiesReady, isOutletClosed, items]);

  const voucherValidationItems = useMemo(
    () => items
      .filter((item) => selectedKeys.has(cartItemKey(item)))
      .map((item) => {
        const activity = activities.find((candidate) => candidate.id === item.activityId);
        return {
          productId: item.activityId,
          outletId: item.outletId ?? activity?.outletId,
          quantity: item.qty,
          unitPrice: activity ? linePriceFor(activity, item) : 0,
        };
      }),
    [activities, items, selectedKeys, linePriceFor],
  );

  const selectedVendorIds = useMemo(() => new Set(
    voucherValidationItems
      .map((item) => item.outletId ? outlets.get(item.outletId)?.vendorId : undefined)
      .filter((vendorId): vendorId is string => Boolean(vendorId)),
  ), [outlets, voucherValidationItems]);

  const vendorKey = [...selectedVendorIds].sort().join(",");
  useEffect(() => {
    if (!currentUser || !vendorKey) return;
    const controller = new AbortController();
    getVouchers(vendorKey.split(","), controller.signal)
      .then((list) => { if (!controller.signal.aborted) setVouchers(list); })
      .catch(() => { if (!controller.signal.aborted) setVouchers([]); });
    return () => controller.abort();
  }, [currentUser, vendorKey]);

  const candidateVouchers = useMemo(() => {
    const selectedProductIds = new Set(voucherValidationItems.map((item) => item.productId));
    const selectedOutletIds = new Set(voucherValidationItems.map((item) => item.outletId).filter((outletId): outletId is string => Boolean(outletId)));
    return vouchers.filter((voucher) =>
      (!voucher.vendorId || selectedVendorIds.has(voucher.vendorId))
      && (!voucher.outletId || selectedOutletIds.has(voucher.outletId))
      && (!voucher.productId || selectedProductIds.has(voucher.productId))
      && subtotal >= voucher.minSpend,
    );
  }, [selectedVendorIds, subtotal, voucherValidationItems, vouchers]);

  useEffect(() => {
    let active = true;
    if (!currentUser || candidateVouchers.length === 0 || voucherValidationItems.length === 0) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setVoucherOptions([]);
      setLoadingVouchers(false);
      return () => { active = false; };
    }

    const controller = new AbortController();
    setLoadingVouchers(true);
    const validate = async (voucher: typeof candidateVouchers[number]) => {
      const response = await fetch("/api/vouchers/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: voucher.code, vendorId: selectedVendorIds.size === 1 ? [...selectedVendorIds][0] : undefined, cartSubtotal: subtotal, items: voucherValidationItems, intent: "view" }),
        signal: controller.signal,
      });
      const payload = await response.json() as { data?: { valid?: boolean; discountAmount?: number } };
      return payload.data?.valid ? { voucher, discountAmount: Number(payload.data.discountAmount ?? 0) } : null;
    };
    mapWithConcurrencyTwo(candidateVouchers, validate, controller.signal)
      .then((options) => {
        if (!active) return;
        setVoucherOptions(
          options
            .filter((option): option is VoucherOption => option !== null)
            .sort((a, b) => {
              const savingsDifference = b.discountAmount - a.discountAmount;
              if (savingsDifference !== 0) return savingsDifference;
              // A voucher without an end date sorts after the ones that run out.
              const endsAt = (value: string) => value ? new Date(value).getTime() : Number.MAX_SAFE_INTEGER;
              return endsAt(a.voucher.expiresAt) - endsAt(b.voucher.expiresAt);
            }),
        );
      })
      .catch(() => {
        controller.abort();
        if (active) setVoucherOptions([]);
      })
      .finally(() => {
        if (active) setLoadingVouchers(false);
      });

    return () => { active = false; controller.abort(); };
  }, [currentUser, candidateVouchers, selectedVendorIds, subtotal, voucherValidationItems]);

  const appliedVoucherOption = useMemo(() => appliedVoucher ? {
    voucher: appliedVoucher,
    discountAmount: discount,
    scopeLabel: resolveVoucherScopeLabel(appliedVoucher, outlets, activities, tCustomer),
  } : null, [activities, appliedVoucher, discount, outlets, tCustomer]);

  const availableVoucherOptions = useMemo(() => voucherOptions
    .filter((option) => appliedVoucher?.id !== option.voucher.id)
    .map((option) => ({
      ...option,
      scopeLabel: resolveVoucherScopeLabel(option.voucher, outlets, activities, tCustomer),
    })), [activities, appliedVoucher?.id, outlets, tCustomer, voucherOptions]);

  const allVoucherOptions = useMemo(() => {
    const needle = voucherSearch.trim().toLowerCase();
    return availableVoucherOptions.filter(({ voucher }) => {
      const matchesType = voucherTypeFilter === "all" || voucher.type === voucherTypeFilter;
      const searchable = `${voucher.name ?? ""} ${voucher.code}`.toLowerCase();
      return matchesType && (!needle || searchable.includes(needle));
    });
  }, [availableVoucherOptions, voucherSearch, voucherTypeFilter]);

  const topVoucherOptions = availableVoucherOptions.slice(0, 2);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  async function applyVoucherCode(rawCode: string, knownVoucher?: Voucher, claimId?: string | null) {
    if (!currentUser) return;
    const normalizedCode = rawCode.trim().toUpperCase();
    if (!normalizedCode) return;
    if (appliedVoucher) return;
    setCode(normalizedCode);
    setVoucherError(null);
    const selectedVendorId = selectedVendorIds.size === 1 ? [...selectedVendorIds][0] : undefined;
    const response = await fetch("/api/vouchers/validate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        code: normalizedCode,
        vendorId: selectedVendorId,
        cartSubtotal: subtotal,
        items: voucherValidationItems,
        intent: "apply",
      }),
    });
    const payload = await response.json();
    if (!response.ok || !payload.data?.valid) {
      setVoucherError(String(tCustomer(`ui.cart.voucherReasons.${payload.data?.reasonCode ?? "failed"}`, payload.data?.reasonParams ?? {})));
      setAppliedVoucher(null);
      setAppliedClaimId(null);
      return;
    }
    const v = knownVoucher ?? await getVoucherByCode(normalizedCode);
    setVoucherError(null);
    setAppliedVoucher(v ?? null);
    setAppliedClaimId(claimId ?? null);
    setShowManualVoucher(false);
    setShowAllVouchers(false);
    showFeedback("success", tCustomer("ui.cart.voucherApplied", { code: normalizedCode }));
  }

  useEffect(() => {
    if (!currentUser || !deepLinkedVoucher || appliedVoucher || voucherValidationItems.length === 0) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setDeepLinkedVoucher(null);
    void applyVoucherCode(deepLinkedVoucher.code, undefined, deepLinkedVoucher.claimId);
  }, [currentUser, appliedVoucher, applyVoucherCode, deepLinkedVoucher, voucherValidationItems.length]);

  useEffect(() => {
    if (!activitiesReady || bookingSlotsStatus === "loading" || outletsStatus === "loading") return;
    const selectableSet = new Set(selectableKeys);
    selectedKeys.forEach((key) => {
      if (!selectableSet.has(key)) toggleSelected(key);
    });
  }, [activitiesReady, bookingSlotsStatus, outletsStatus, selectableKeys, selectedKeys, toggleSelected]);

  const stayInfoItem = stayInfoIndex === null ? null : items[stayInfoIndex] ?? null;
  const stayInfoActivity = stayInfoItem ? activities.find((activity) => activity.id === stayInfoItem.activityId) : undefined;
  const stayInfoSlot = stayInfoItem?.slotId ? slotsById.get(stayInfoItem.slotId) : undefined;
  const stayInfoDetails = stayInfoItem?.stayDetails;
  const stayEditItem = stayEditIndex === null ? null : items[stayEditIndex] ?? null;

  function openStayEditor(index: number) {
    setStayInfoIndex(null);
    setStayDialogKey((key) => key + 1);
    setStayEditIndex(index);
  }

  async function saveStayDetails(index: number, details: StayBookingDetails) {
    await updateStayDetails(index, details);
  }

  if (itemsLoading && items.length === 0) {
    return (
      <>
        <h1 className="sr-only">{tCustomer("ui.cart.title")}</h1>
        <div role="status" className="mx-auto max-w-5xl px-4 py-12 text-sm text-muted-foreground">
          {tCustomer("ui.cart.loadingItems")}
        </div>
      </>
    );
  }

  if (items.length === 0) {
    if (itemsLoadError) return <><h1 className="sr-only">{tCustomer("ui.cart.title")}</h1><EmptyState icon={<ShoppingCart size={40} />} title={tCustomer("ui.cart.loadErrorTitle")} description={tCustomer("ui.cart.loadErrorDescription")} action={<Button type="button" onClick={reloadItems}>{tCustomer("ui.actions.retry")}</Button>} /></>;
    return (
      <>
        <h1 className="sr-only">{tCustomer("ui.cart.title")}</h1>
        <EmptyState
          icon={<ShoppingCart size={40} />}
          title={tCustomer("ui.cart.guestTitle")}
          description={tCustomer("ui.cart.emptyDescription")}
          action={
            <div className="flex flex-wrap items-center justify-center gap-3">
              <Button asChild>
                <Link href="/customer">{tCustomer("ui.cart.explore")}</Link>
              </Button>
              <Link href="/customer" className="text-sm font-medium text-primary hover:underline">{tCustomer("ui.cart.continueShopping")}</Link>
            </div>
          }
        />
      </>
    );
  }

  async function runLineMutation(index: number, task: () => Promise<void>) {
    const targetItem = items[index];
    if (!targetItem) return;
    const key = cartItemKey(targetItem);
    if (pendingMutationKeysRef.current.has(key)) return;
    pendingMutationKeysRef.current.add(key);
    setPendingMutationKeys(new Set(pendingMutationKeysRef.current));
    setCartActionError(false);
    setCartActionErrorCode(null);
    try {
      await task();
    } catch (error) {
      const errorCode = typeof error === "object" && error !== null && "code" in error && typeof error.code === "string"
        ? error.code
        : null;
      setCartActionErrorCode(errorCode);
      setCartActionError(true);
    } finally {
      pendingMutationKeysRef.current.delete(key);
      setPendingMutationKeys(new Set(pendingMutationKeysRef.current));
    }
  }

  async function updateCartQuantity(index: number, quantity: number) {
    await runLineMutation(index, () => updateQty(index, quantity));
  }

  async function removeCartItem(index: number) {
    await runLineMutation(index, () => removeItem(index));
  }

  async function removeUnavailableItems() {
    if (unavailableKeys.length === 0 || removingUnavailableRef.current) return;
    removingUnavailableRef.current = true;
    setCartActionError(false);
    setCartActionErrorCode(null);
    setRemovingUnavailable(true);
    try { await removeItems(unavailableKeys); }
    catch (error) {
      const errorCode = typeof error === "object" && error !== null && "code" in error && typeof error.code === "string"
        ? error.code
        : null;
      setCartActionErrorCode(errorCode);
      setCartActionError(true);
    }
    finally {
      removingUnavailableRef.current = false;
      setRemovingUnavailable(false);
    }
  }


  return (
    <>
      <CustomerPageTitle
        eyebrow={tCustomer("accountGroups.paymentsVerification")}
        title={tCustomer("ui.cart.title")}
        actions={(
          <Link
            href="/customer"
            className="inline-flex min-h-10 items-center gap-1.5 text-sm font-medium text-muted-foreground transition-colors -my-[calc((2.5rem-1cap)/2)] hover:text-primary"
          >
            <span className="trim-text">{tCustomer("ui.cart.continueShopping")}</span>
            <ArrowRight size={14} aria-hidden="true" />
          </Link>
        )}
      />
      {/* The bottom padding keeps the last item clear of the fixed checkout bar below lg. */}
      <CustomerPageShell wide className="pt-0 pb-28 lg:pb-12">

      {itemsLoadError && (
        <div role="alert" className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-destructive/25 bg-destructive/5 px-5 py-3.5 text-sm">
          <span>{tCustomer("ui.cart.refreshError")}</span>
          <Button type="button" size="sm" variant="outline" onClick={reloadItems}>{tCustomer("ui.actions.retry")}</Button>
        </div>
      )}
      {itemsLoading && items.length > 0 && (
        <p role="status" className="mb-4 text-xs text-muted-foreground">{tCustomer("ui.cart.refreshing")}</p>
      )}
      {cartActionError && (
        <div role="alert" className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-destructive/25 bg-destructive/5 px-5 py-3.5 text-sm">
          <span>
            {cartActionErrorCode === "CHECKOUT_HOLD_ACTIVE"
              ? tCustomer("checkoutErrors.CHECKOUT_HOLD_ACTIVE")
              : tCustomer("ui.cart.actionError")}
          </span>
          {cartActionErrorCode === "CHECKOUT_HOLD_ACTIVE" ? (
            <Link href="/customer/orders" className="text-xs font-semibold text-primary underline underline-offset-2">
              {tCustomer("checkoutErrors.reviewOrder")}
            </Link>
          ) : (
            <Button type="button" size="sm" variant="outline" onClick={reloadItems}>{tCustomer("ui.actions.retry")}</Button>
          )}
        </div>
      )}

      {/* Desktop 2-Column Layout: Left Shop Groups + Right Sticky Checkout Rail */}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px] lg:items-start">
        {/* Left Column: Select All & Outlet Groups (Zero Card-in-Card) */}
        <div className="min-w-0">
          <div className="mb-4 flex items-center justify-between gap-3 px-1">
            <label className="flex cursor-pointer items-center gap-2.5 text-sm font-medium text-foreground">
              <input
                ref={selectAllRef}
                type="checkbox"
                checked={allSelected}
                disabled={selectableKeys.length === 0}
                onChange={(event) => setAllSelected(event.target.checked, selectableKeys)}
                className="h-4 w-4 accent-primary disabled:cursor-not-allowed disabled:opacity-50"
              />
              <span>{tCustomer("ui.cart.selectAll", { count: selectableKeys.length })}</span>
            </label>
            <span className="tabular-nums text-xs font-medium text-muted-foreground">
              {tCustomer("ui.cart.selected", { count: selectedSelectableCount })}
            </span>
          </div>

          <div className="space-y-4">
            {!activitiesReady ? (
              <section
                role="status"
                className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white dark:border-border dark:bg-card"
              >
                <header className="border-b border-slate-100 px-5 py-3.5 dark:border-border/60">
                  <span className="text-sm font-medium text-muted-foreground">{tCustomer("ui.cart.loadingItems")}</span>
                </header>
                <div className="divide-y divide-slate-100 dark:divide-border/60">
                  {Array.from({ length: Math.min(items.length, 2) }).map((_, skeletonIndex) => (
                    <div key={skeletonIndex} className="flex items-start gap-4 px-5 py-5">
                      <div className="h-16 w-16 shrink-0 animate-pulse rounded-xl bg-slate-100 dark:bg-secondary sm:h-[72px] sm:w-[72px]" />
                      <div className="min-w-0 flex-1 space-y-2.5 pt-1">
                        <div className="h-4 w-2/3 animate-pulse rounded-full bg-slate-100 dark:bg-secondary" />
                        <div className="h-3 w-1/3 animate-pulse rounded-full bg-slate-100 dark:bg-secondary" />
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            ) : outletGroups.map((group) => {
              const isUnavailableGroup = group.outletId === "unavailable";
              return (
              <section
                key={group.outletId}
                className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white dark:border-border dark:bg-card"
              >
                <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-3.5 dark:border-border/60">
                  {isUnavailableGroup ? (
                    <>
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="break-words whitespace-normal text-sm font-semibold text-foreground">
                          {tCustomer("ui.cart.unavailableOutlet")}
                        </span>
                        <span className="tabular-nums text-xs font-medium text-muted-foreground">
                          ({group.rows.length})
                        </span>
                      </div>
                      {!activitiesFailed && unavailableKeys.length > 0 && (
                        <Button
                          type="button"
                          variant="danger"
                          size="sm"
                          className="shrink-0"
                          disabled={removingUnavailable}
                          onClick={() => void removeUnavailableItems()}
                        >
                          {tCustomer(removingUnavailable ? "ui.cart.removingUnavailable" : "ui.cart.removeAllUnavailable")}
                        </Button>
                      )}
                    </>
                  ) : (
                    <>
                      <label className="flex min-w-0 cursor-pointer items-center gap-2.5">
                        <input
                          type="checkbox"
                          ref={(el) => { if (el) el.indeterminate = group.partiallySelected; }}
                          checked={group.allSelected}
                          disabled={group.groupSelectableKeys.length === 0}
                          onChange={(event) => setGroupSelected(group.groupSelectableKeys, event.target.checked)}
                          aria-label={`Select all items from ${group.outlet?.name ?? "this outlet"}`}
                          className="h-4 w-4 shrink-0 accent-primary disabled:cursor-not-allowed disabled:opacity-50"
                        />
                        <span className="break-words whitespace-normal text-sm font-semibold text-foreground">
                          {group.outlet?.name ?? tCustomer(group.outletId !== "unavailable" && outletsStatus === "loading" ? "ui.states.loading" : "ui.cart.unavailableOutlet")}
                        </span>
                      </label>
                      {group.outlet && <SeeMoreLink href={`/customer/outlets/${group.outletId}`} ariaLabel={tCustomer("ui.cart.viewOutlet")} />}
                    </>
                  )}
                </header>

                <div className="divide-y divide-slate-100 dark:divide-border/60">
                  {group.rows.map(({ item, index }) => {
                    const activity = activities.find((a) => a.id === item.activityId);
                    const key = cartItemKey(item);
                    const checked = selectedKeys.has(key);

                    if (!activity) {
                      return (
                        <div key={key} className="flex items-center justify-between gap-4 bg-amber-50/50 px-5 py-4 dark:bg-amber-950/20">
                          <div>
                            <p className="text-sm font-semibold text-foreground">
                              {tCustomer(activitiesFailed ? "ui.cart.availabilityLoadError" : "ui.cart.unavailableProduct")}
                            </p>
                            <p className="mt-0.5 text-xs text-muted-foreground">
                              {tCustomer(activitiesFailed ? "ui.cart.availabilityLoadHelp" : "ui.cart.unavailableProductHelp")}
                            </p>
                          </div>
                          {activitiesFailed ? (
                            <Button type="button" variant="outline" size="sm" onClick={reloadActivities}>
                              {tCustomer("ui.actions.retry")}
                            </Button>
                          ) : (
                            <Button type="button" variant="danger" size="sm" onClick={() => void removeCartItem(index)}>
                              {tCustomer("ui.cart.remove")}
                            </Button>
                          )}
                        </div>
                      );
                    }

                    const outlet = outlets.get(item.outletId ?? activity.outletId);
                    const variant = activity.variants.find((v) => v.id === item.variantId);
                    const slot = item.slotId ? slotsById.get(item.slotId) : undefined;
                    const confirmedSlot = bookingSlotsStatus === "loaded" ? slot : undefined;
                    const price = linePriceFor(activity, item);
                    const lineTotal = price * item.qty;
                    const stockLimit = !activity.requiresBooking ? getSelectedOutletStock(activity, item.outletId ?? activity.outletId, item.variantId) : undefined;
                    const availability = getCartLineAvailability({
                      slotId: item.slotId,
                      slot,
                      slotLookupStatus: bookingSlotsStatus,
                      quantity: item.qty,
                      stockLimit,
                    });
                    const outletClosed = isOutletClosed(activity, item);
                    const available = !outletClosed && availability.available && resolveCartLinePrice(activity, item, { now: new Date(), productIds: items.map(line => line.activityId) }).available;
                    const isAccommodation = activity.categorySlug === "accommodation";
                    const missingStayDetails = isAccommodation && !item.stayDetails;
                    const isLowStock = stockLimit !== undefined && stockLimit > 0 && stockLimit <= (activity.lowStockThreshold ?? 5);
                    const isOutOfStock = stockLimit !== undefined && (stockLimit === 0 || item.qty > stockLimit);
                    const availabilityLabel = availability.status === "checking"
                      ? tCustomer("ui.cart.checkingAvailability")
                      : availability.status === "error"
                        ? tCustomer("ui.cart.availabilityCheckFailed")
                        : tCustomer("ui.cart.unavailableItem", { item: activity.name });

                    return (
                      <div
                        key={key}
                        className={`flex items-start gap-3.5 px-5 py-4 transition-colors sm:gap-4 sm:py-5 ${
                          !available || missingStayDetails
                            ? "bg-slate-50/70 dark:bg-muted/20"
                            : checked
                              ? "bg-primary/[0.025] dark:bg-primary/[0.06]"
                              : "hover:bg-slate-50/50 dark:hover:bg-muted/15"
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={!available || missingStayDetails}
                          onChange={() => toggleSelected(key)}
                          aria-label={missingStayDetails ? tCustomer("ui.property.stayDetailsCompleteBeforeCheckout") : available ? tCustomer("ui.cart.selectItem", { item: activity.name }) : availabilityLabel}
                          className="mt-1 h-4 w-4 shrink-0 accent-primary disabled:cursor-not-allowed disabled:opacity-40"
                        />

                        {activity.image ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={activity.image}
                            alt={activity.name}
                            className={`h-16 w-16 shrink-0 rounded-xl object-cover sm:h-[72px] sm:w-[72px] ${!available ? "opacity-60 grayscale-[30%]" : ""}`}
                          />
                        ) : (
                          <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-muted-foreground dark:bg-secondary sm:h-[72px] sm:w-[72px]">
                            <ImageOff size={18} strokeWidth={1.5} aria-hidden="true" />
                          </div>
                        )}

                        <div className="min-w-0 flex-1">
                          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                            <div className="min-w-0 flex-1">
                              <p className={`break-words whitespace-normal text-[15px] font-semibold leading-snug ${!available ? "text-muted-foreground" : "text-foreground"}`}>
                                {activity.name}
                              </p>
                              <p className="mt-0.5 break-words whitespace-normal text-xs text-muted-foreground">
                                {[outlet?.name, variant?.label].filter(Boolean).join(" · ")}
                              </p>

                              {confirmedSlot && (
                                <p className={`mt-1.5 flex flex-wrap items-center gap-1 text-xs ${availability.status === "unavailable" ? "font-medium text-amber-700 dark:text-amber-300" : "text-muted-foreground"}`}>
                                  <CalendarClock size={12} aria-hidden="true" className="shrink-0" />
                                  <span>
                                    {activity.categorySlug === "accommodation"
                                      ? `${formatStayRange(confirmedSlot.startsAt, item.nights ?? 1)} · ${tCustomer("ui.property.nightsSummary", { count: item.nights ?? 1 })}`
                                      : new Date(confirmedSlot.startsAt).toLocaleString("en-MY", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                                    {availability.status === "unavailable"
                                      ? ` · ${confirmedSlot.status === "expired" ? tCustomer("ui.cart.slotExpired") : tCustomer("ui.cart.slotUnavailable")}`
                                      : availability.seatsLeft !== undefined && ` · ${tCustomer(activity.categorySlug === "accommodation" ? "ui.property.roomsLeft" : "ui.cart.seatsLeft", { count: availability.seatsLeft })}`}
                                  </span>
                                </p>
                              )}

                              {item.slotId && !confirmedSlot && availability.status !== "available" && (
                                <p className="mt-1 text-xs font-medium text-amber-700 dark:text-amber-300">{availabilityLabel}</p>
                              )}

                              {outletClosed && (
                                <p className="mt-1.5 text-xs font-medium text-amber-700 dark:text-amber-300">
                                  {tCustomer("ui.cart.outletClosed")}
                                </p>
                              )}

                              {!outletClosed && stockLimit !== undefined && (
                                <p className={`mt-1.5 text-xs ${
                                  isOutOfStock
                                    ? "font-semibold text-destructive"
                                    : isLowStock
                                      ? "font-medium text-amber-700 dark:text-amber-300"
                                      : "text-muted-foreground"
                                }`}>
                                  {stockLimit === 0 ? tCustomer("ui.cart.outOfStock") : `${tCustomer("ui.cart.inStock", { count: stockLimit })}${isLowStock ? ` · ${tCustomer("ui.cart.lowStock")}` : ""}`}
                                </p>
                              )}

                              {isAccommodation && (
                                <div className="mt-2">
                                  {missingStayDetails ? (
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="text-xs font-medium text-amber-700 dark:text-amber-300">
                                        {tCustomer("ui.property.stayDetailsCompleteBeforeCheckout")}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() => openStayEditor(index)}
                                        className="inline-flex h-7 cursor-pointer items-center rounded-full border border-slate-200/90 bg-white px-3 text-xs font-medium text-primary shadow-2xs transition hover:border-primary/30 hover:bg-primary/5 dark:border-border dark:bg-secondary/60"
                                      >
                                        {tCustomer("ui.property.completeStayDetails")}
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => setStayInfoIndex(index)}
                                      className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-primary hover:underline"
                                    >
                                      <Info size={13} aria-hidden="true" />
                                      <span>{tCustomer("ui.property.viewStayDetails")}</span>
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>

                            {/* Price + Sleek Pill Stepper + Inline Remove */}
                            <div className="flex items-center justify-between gap-4 sm:shrink-0 sm:flex-col sm:items-end sm:gap-2.5">
                              <div className="sm:text-right">
                                <ReferencePrice
                                  amountMYR={lineTotal}
                                  className={`tabular-nums text-[15px] font-bold ${!available ? "text-muted-foreground" : "text-foreground"}`}
                                />
                                {item.qty > 1 && (
                                  <p className="tabular-nums text-[11px] text-muted-foreground">
                                    <ReferencePrice amountMYR={price} /> × {item.qty}
                                  </p>
                                )}
                              </div>

                              <div className="flex items-center gap-1.5">
                                <div
                                  aria-busy={pendingMutationKeys.has(key)}
                                  className={`inline-flex h-8 items-center rounded-full border border-slate-200/90 bg-white p-0.5 dark:border-border dark:bg-secondary/40 ${pendingMutationKeys.has(key) ? "pointer-events-none opacity-60" : ""}`}
                                >
                                  <button
                                    type="button"
                                    aria-label={tCustomer("ui.activityDetail.decreaseQuantity")}
                                    disabled={pendingMutationKeys.has(key)}
                                    onClick={() => void updateCartQuantity(index, item.qty - 1)}
                                    className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-foreground transition-colors hover:bg-slate-100 active:scale-95 disabled:cursor-not-allowed disabled:opacity-35 dark:hover:bg-secondary"
                                  >
                                    <Minus size={13} aria-hidden="true" />
                                  </button>
                                  <span className="min-w-[1.75rem] text-center tabular-nums text-xs font-semibold text-foreground">
                                    {item.qty}
                                  </span>
                                  <button
                                    type="button"
                                    aria-label={tCustomer("ui.activityDetail.increaseQuantity")}
                                    onClick={() => void updateCartQuantity(index, item.qty + 1)}
                                    disabled={outletClosed || (stockLimit !== undefined && item.qty >= stockLimit) || (item.slotId && availability.status !== "available") || (availability.seatsLeft !== undefined && item.qty >= availability.seatsLeft)}
                                    className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-foreground transition-colors hover:bg-slate-100 active:scale-95 disabled:cursor-not-allowed disabled:opacity-35 dark:hover:bg-secondary"
                                  >
                                    <Plus size={13} aria-hidden="true" />
                                  </button>
                                </div>

                                <button
                                  type="button"
                                  disabled={pendingMutationKeys.has(key)}
                                  onClick={() => void removeCartItem(index)}
                                  className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-muted-foreground/70 transition-colors hover:bg-destructive/10 hover:text-destructive active:scale-95 disabled:cursor-not-allowed disabled:opacity-35"
                                  title={tCustomer("ui.cart.remove")}
                                  aria-label={tCustomer("ui.cart.remove")}
                                >
                                  <Trash2 size={15} aria-hidden="true" />
                                </button>
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {group.groupSubtotal > 0 && (
                  <footer className="flex items-center justify-between gap-3 border-t border-slate-100 bg-slate-50/40 px-5 py-2.5 dark:border-border/60 dark:bg-muted/15">
                    <span className="text-xs text-muted-foreground">{tCustomer("ui.cart.outletSubtotal")}</span>
                    <ReferencePrice amountMYR={group.groupSubtotal} className="tabular-nums text-xs font-semibold text-foreground" />
                  </footer>
                )}
              </section>
              );
            })}
          </div>
        </div>

        {/* Right Column: Sticky Order Summary & Integrated Vouchers */}
        <aside className="lg:sticky lg:top-24">
          <section className="rounded-2xl border border-slate-200/80 bg-white p-4 dark:border-border dark:bg-card sm:p-6">
            <h2 className="text-base font-semibold tracking-tight text-foreground">
              {tCustomer("ui.checkout.orderSummary")}
            </h2>

            {/* Totals Breakdown */}
            <div className="mt-4 space-y-2.5 text-sm">
              <div className="flex items-center justify-between text-muted-foreground">
                <span>{tCustomer("ui.cart.subtotalSelected", { count: selectedKeys.size })}</span>
                <ReferencePrice amountMYR={subtotal} className="tabular-nums font-medium text-foreground" />
              </div>

              {discount > 0 && (
                <div className="flex items-center justify-between text-emerald-700 dark:text-emerald-400">
                  <span>{tCustomer("ui.cart.discount")}</span>
                  <span className="tabular-nums font-medium">−<ReferencePrice amountMYR={discount} /></span>
                </div>
              )}

              <div className="flex items-baseline justify-between border-t border-slate-100 pt-3.5 dark:border-border/60">
                <span className="text-sm font-semibold text-foreground">{tCustomer("ui.cart.total")}</span>
                <ReferencePrice amountMYR={total} showSettlementMYR className="tabular-nums text-2xl font-bold tracking-tight text-primary" />
              </div>
            </div>

            {/* Primary Checkout Button */}
            <div className="mt-5">
              {selectedKeys.size > 0 ? (
                <Link
                  href={appliedVoucher ? `/customer/checkout?voucher=${encodeURIComponent(appliedVoucher.code)}${appliedClaimId ? `&claim=${encodeURIComponent(appliedClaimId)}` : ""}` : "/customer/checkout"}
                  transitionTypes={[NAV_FORWARD]}
                  className="inline-flex h-12 w-full items-center justify-center rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground shadow-[0_6px_18px_-6px_rgba(1,0,102,0.45)] transition hover:bg-primary/90 active:scale-[0.985]"
                >
                  {tCustomer("strictMigration.cart.proceedSelected", { count: selectedKeys.size })}
                </Link>
              ) : (
                <Button type="button" className="h-12 w-full text-sm font-semibold" disabled>
                  {tCustomer("ui.actions.proceedCheckout")}
                </Button>
              )}
            </div>

            {/* Integrated Vouchers Section (Hairline separated, zero card-in-card) */}
            {currentUser ? (
              <div className="mt-6 border-t border-slate-100 pt-5 dark:border-border/60">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Tag size={14} aria-hidden="true" className="text-primary" />
                    <span className="text-xs font-semibold text-foreground">{tCustomer("ui.cart.availableVouchers")}</span>
                  </div>
                  <span className="text-xs text-muted-foreground">
                    {selectedItems.length === 0 ? tCustomer("ui.cart.selectItemsOffers") : tCustomer("ui.cart.availableCount", { count: availableVoucherOptions.length })}
                  </span>
                </div>

                {appliedVoucher && !voucherError && appliedVoucherOption && (
                  <div className="mt-3 rounded-xl bg-emerald-50/70 px-3.5 py-3 dark:bg-emerald-950/30">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="flex min-w-0 items-center gap-1.5 font-semibold text-emerald-800 dark:text-emerald-300">
                        <Check size={14} className="shrink-0" aria-hidden="true" />
                        <span className="break-words">{tCustomer("ui.cart.applied", { code: appliedVoucher.code })}</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => { setAppliedVoucher(null); setAppliedClaimId(null); }}
                        className="shrink-0 cursor-pointer text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
                      >
                        {tCustomer("ui.cart.remove")}
                      </button>
                    </div>
                    <div className="mt-1.5">
                      <VoucherOptionCard option={appliedVoucherOption} applied onApply={() => {}} hideAction compact />
                    </div>
                  </div>
                )}

                {appliedVoucher && (
                  <p className="mt-2.5 text-xs text-muted-foreground">{tCustomer("ui.cart.removeCurrentBeforeSwitch")}</p>
                )}

                {selectedItems.length > 0 && (
                  <div className="mt-2.5">
                    {loadingVouchers ? (
                      <p className="py-2 text-xs text-muted-foreground">{tCustomer("ui.cart.checkEligible")}</p>
                    ) : availableVoucherOptions.length > 0 ? (
                      <div className="divide-y divide-slate-100 dark:divide-border/60">
                        {topVoucherOptions.map((option) => (
                          <VoucherOptionCard
                            key={option.voucher.id}
                            option={option}
                            applied={false}
                            hasAppliedVoucher={Boolean(appliedVoucher)}
                            onApply={() => void applyVoucherCode(option.voucher.code, option.voucher)}
                            compact
                          />
                        ))}
                      </div>
                    ) : (
                      <p className="py-2 text-xs text-muted-foreground">
                        {tCustomer(appliedVoucher ? "ui.cart.noOtherEligible" : "ui.cart.noEligible")}
                      </p>
                    )}

                    {availableVoucherOptions.length > 2 && (
                      <button
                        type="button"
                        onClick={() => setShowAllVouchers(true)}
                        className="mt-2.5 inline-flex cursor-pointer items-center text-xs font-semibold text-primary hover:underline"
                      >
                        {tCustomer("ui.cart.viewAll", { count: availableVoucherOptions.length })}
                      </button>
                    )}
                  </div>
                )}

                <button
                  type="button"
                  aria-expanded={showManualVoucher}
                  onClick={() => setShowManualVoucher((visible) => !visible)}
                  className="mt-3.5 flex cursor-pointer items-center gap-1 text-xs font-medium text-primary hover:underline"
                >
                  <span>{tCustomer("ui.cart.haveCode")}</span>
                  <ChevronDown size={13} aria-hidden="true" className={`transition-transform ${showManualVoucher ? "rotate-180" : ""}`} />
                </button>

                {showManualVoucher && (
                  <div className="mt-2.5 flex gap-2">
                    <label className="sr-only" htmlFor="voucher-code">{tCustomer("ui.cart.voucherCode")}</label>
                    <input
                      id="voucher-code"
                      value={code}
                      onChange={(event) => setCode(event.target.value.toUpperCase())}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" && !event.nativeEvent.isComposing && code.trim() && !appliedVoucher) void applyVoucherCode(code);
                      }}
                      placeholder={tCustomer("strictMigration.cart.voucherCodePlaceholder")}
                      className="h-9 min-w-0 flex-1 rounded-full border border-slate-200/90 bg-slate-50/70 px-3.5 text-xs text-foreground outline-none transition focus:border-primary focus:bg-white dark:border-border dark:bg-secondary/40"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-9 px-4 text-xs"
                      onClick={() => void applyVoucherCode(code)}
                      disabled={!code.trim() || Boolean(appliedVoucher)}
                    >
                      {tCustomer("ui.actions.apply")}
                    </Button>
                  </div>
                )}

                {voucherError && <p className="mt-2 text-xs text-destructive">{voucherError}</p>}
              </div>
            ) : (
              <p className="mt-5 border-t border-slate-100 pt-4 text-xs text-muted-foreground dark:border-border/60">
                {tCustomer("guestCheckout.cartHint")}
              </p>
            )}
          </section>
        </aside>
      </div>

      {/* Mobile Sticky Checkout Bar */}
      <div data-buy-bar="wide" className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200/80 bg-white/95 px-4 py-3 backdrop-blur-md dark:border-border dark:bg-card/95 lg:hidden">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-4">
          <div className="min-w-0">
            <p className="text-[11px] font-medium text-muted-foreground">{tCustomer("ui.cart.total")}</p>
            <ReferencePrice amountMYR={total} className="tabular-nums text-lg font-bold text-primary" />
          </div>
          {selectedKeys.size > 0 ? (
            <Link
              href={appliedVoucher ? `/customer/checkout?voucher=${encodeURIComponent(appliedVoucher.code)}${appliedClaimId ? `&claim=${encodeURIComponent(appliedClaimId)}` : ""}` : "/customer/checkout"}
              transitionTypes={[NAV_FORWARD]}
              className="inline-flex h-11 shrink-0 items-center justify-center rounded-full bg-primary px-6 text-sm max-[359px]:px-4 font-semibold text-primary-foreground shadow-sm transition hover:bg-primary/90 active:scale-[0.98]"
            >
              {tCustomer("strictMigration.cart.proceedSelected", { count: selectedKeys.size })}
            </Link>
          ) : (
            <Button type="button" className="h-11 shrink-0 px-6 text-sm font-semibold" disabled>
              {tCustomer("ui.actions.proceedCheckout")}
            </Button>
          )}
        </div>
      </div>

      {/* All Vouchers Modal */}
      {currentUser && (
        <Dialog open={showAllVouchers} onOpenChange={setShowAllVouchers}>
          <DialogContent hideCloseButton aria-describedby={undefined} overlayClassName="bg-slate-950/35 backdrop-blur-[2px]" className="flex max-h-[min(680px,calc(100vh-2rem))] flex-col gap-0 overflow-hidden rounded-2xl border-slate-200/80 bg-white p-0 shadow-2xl dark:border-border dark:bg-card sm:max-w-xl">
            <div className="flex items-start justify-between gap-4 border-b border-slate-100 px-6 py-4 dark:border-border/60">
              <div>
                <p className="text-xs font-medium text-muted-foreground">{tCustomer("ui.cart.availableVouchers")}</p>
                <DialogTitle className="mt-0.5 text-lg font-semibold text-foreground">{tCustomer("ui.cart.viewAll", { count: availableVoucherOptions.length })}</DialogTitle>
              </div>
              <button
                type="button"
                onClick={() => setShowAllVouchers(false)}
                className="cursor-pointer rounded-full p-2 text-muted-foreground transition-colors hover:bg-slate-100 hover:text-foreground dark:hover:bg-secondary"
                aria-label={tCustomer("ui.cart.closeVouchers")}
              >
                <X size={18} />
              </button>
            </div>
            {appliedVoucher && (
              <p className="border-b border-slate-100 px-6 py-3 text-xs text-muted-foreground dark:border-border/60">
                {tCustomer("ui.cart.removeCurrentBeforeSwitch")}
              </p>
            )}
            <div className="grid gap-2.5 border-b border-slate-100 px-6 py-4 dark:border-border/60 sm:grid-cols-[minmax(0,1fr)_160px]">
              <label className="relative">
                <Search size={15} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                <span className="sr-only">{tCustomer("ui.voucherHub.searchLabel")}</span>
                <input
                  value={voucherSearch}
                  onChange={(event) => setVoucherSearch(event.target.value)}
                  placeholder={tCustomer("ui.cart.searchVouchers")}
                  className="h-10 w-full rounded-full border border-slate-200/90 bg-slate-50/70 pl-9 pr-3.5 text-sm text-foreground outline-none transition focus:border-primary focus:bg-white dark:border-border dark:bg-secondary/40"
                />
              </label>
              <select
                value={voucherTypeFilter}
                onChange={(event) => setVoucherTypeFilter(event.target.value as "all" | Voucher["type"])}
                className="h-10 rounded-full border border-slate-200/90 bg-slate-50/70 px-3.5 text-sm text-foreground outline-none transition focus:border-primary focus:bg-white dark:border-border dark:bg-secondary/40"
                aria-label={tCustomer("ui.cart.filterVoucherType")}
              >
                <option value="all">{tCustomer("ui.cart.allTypes")}</option>
                <option value="percent">{tCustomer("ui.cart.percentageOff")}</option>
                <option value="fixed">{tCustomer("ui.cart.fixedAmount")}</option>
                <option value="bogo">{tCustomer("ui.cart.buyOneGetOne")}</option>
              </select>
            </div>
            <div className="min-h-0 space-y-2.5 overflow-y-auto px-6 py-4">
              {allVoucherOptions.length === 0 ? (
                <p className="py-8 text-center text-sm text-muted-foreground">{tCustomer("ui.cart.noMatch")}</p>
              ) : (
                allVoucherOptions.map((option) => (
                  <VoucherOptionCard
                    key={option.voucher.id}
                    option={option}
                    applied={false}
                    hasAppliedVoucher={Boolean(appliedVoucher)}
                    onApply={() => void applyVoucherCode(option.voucher.code, option.voucher)}
                  />
                ))
              )}
            </div>
          </DialogContent>
        </Dialog>
      )}

      {/* Stay Details Dialog */}
      <Dialog open={stayInfoIndex !== null} onOpenChange={(open) => { if (!open) setStayInfoIndex(null); }}>
        {stayInfoItem && stayInfoActivity && stayInfoDetails && (
          <DialogContent className="max-h-[85dvh] overflow-y-auto rounded-2xl sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>{tCustomer("ui.property.stayDetails")}</DialogTitle>
              <DialogDescription>{stayInfoActivity.name}</DialogDescription>
            </DialogHeader>
            <dl className="grid gap-3 text-sm sm:grid-cols-2">
              {stayInfoSlot && (
                <div className="sm:col-span-2">
                  <dt className="text-xs text-muted-foreground">{tCustomer("ui.property.yourSelection")}</dt>
                  <dd className="mt-0.5 font-semibold text-foreground">{formatStayRange(stayInfoSlot.startsAt, stayInfoItem.nights ?? 1)} · {tCustomer("ui.property.roomsCount", { count: stayInfoItem.qty })}</dd>
                </div>
              )}
              <div><dt className="text-xs text-muted-foreground">{tCustomer("ui.property.primaryGuestName")}</dt><dd className="mt-0.5 font-semibold text-foreground">{stayInfoDetails.primaryGuestName}</dd></div>
              <div><dt className="text-xs text-muted-foreground">{tCustomer("ui.property.adults")}</dt><dd className="mt-0.5 font-semibold text-foreground">{stayInfoDetails.adults}</dd></div>
              <div><dt className="text-xs text-muted-foreground">{tCustomer("ui.property.estimatedArrival")}</dt><dd className="mt-0.5 font-semibold text-foreground">{tCustomer(`ui.property.arrivalLabels.${stayInfoDetails.estimatedArrival}`, { nsSeparator: false })}</dd></div>
              {stayInfoDetails.additionalGuestNames?.length ? <div><dt className="text-xs text-muted-foreground">{tCustomer("ui.property.additionalGuests")}</dt><dd className="mt-0.5 font-semibold text-foreground">{stayInfoDetails.additionalGuestNames.join(", ")}</dd></div> : null}
              {stayInfoDetails.specialRequest && <div className="sm:col-span-2"><dt className="text-xs text-muted-foreground">{tCustomer("ui.property.specialRequest")}</dt><dd className="mt-0.5 whitespace-pre-wrap font-medium text-foreground">{stayInfoDetails.specialRequest}</dd></div>}
            </dl>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setStayInfoIndex(null)}>{tCustomer("ui.property.cancel")}</Button>
              <Button type="button" onClick={() => { if (stayInfoIndex !== null) openStayEditor(stayInfoIndex); }}>{tCustomer("ui.property.editStayDetails")}</Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>

      {stayEditIndex !== null && stayEditItem && (
        <StayGuestDetailsDialog
          key={`${stayEditItem.cartItemId ?? stayEditIndex}:${stayDialogKey}`}
          open
          onOpenChange={(open) => { if (!open) setStayEditIndex(null); }}
          adults={stayEditItem.stayDetails?.adults}
          initialDetails={stayEditItem.stayDetails}
          onSave={(details) => saveStayDetails(stayEditIndex, details)}
        />
      )}
      </CustomerPageShell>
    </>
  );
}
