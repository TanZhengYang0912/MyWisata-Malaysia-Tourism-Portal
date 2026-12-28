"use client";

import { useTranslation } from "react-i18next";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Store, ShoppingCart } from "lucide-react";
import { CustomerPageShell, CustomerPageTitle } from "@/components/customer/customer-page-shell";
import { useAppDialog } from "@/components/providers/app-dialog";
import { useAuth } from "@/components/providers/auth";
import { cartItemKey, useCart } from "@/components/providers/cart";
import * as catalogueApi from "@/backend/domains/catalogue";
import { getBookingSlots } from "@/backend/domains/catalogue";
import { cartOutletIds, useOutletsByIds } from "@/hooks/use-outlets-by-ids";
import { getSelectedOutletStock } from "@/lib/customer/outlet-shop";
import { resolveCartLinePrice } from "@/backend/core/helpers";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import type { Activity, BookingSlot, CartItem, StayBookingDetails, Voucher } from "@/backend/core/types";
import { formatStayRange } from "@/lib/customer/booking-view";
import {
  getCartLineAvailability,
  resolveBookingSlotLookupStatus,
  type BookingSlotLookupState,
} from "@/lib/customer/cart-availability";
import { PLATFORM_SLOT, voucherHref } from "@/lib/customer/cart-vouchers";
import { getVendorHref } from "@/lib/customer/navigation-context";
import { StayGuestDetailsDialog } from "@/components/customer/stay-guest-details-dialog";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/components/utils";
import { CartBar } from "./cart-bar";
import { CART_COLUMNS, CartLine } from "./cart-line";
import { CartVoucherDialog } from "./cart-voucher-dialog";
import { CartVoucherRow, resolveVoucherScopeLabel } from "./cart-voucher-row";
import { useCartVouchers } from "./use-cart-vouchers";

const PANEL_CLASS = "overflow-hidden rounded-2xl border border-border bg-card";
const CHECKBOX_CLASS = "size-[18px] shrink-0 accent-primary disabled:cursor-not-allowed disabled:opacity-40";
const UNAVAILABLE_GROUP = "unavailable";

export default function CartPage() {
  const { t: tCustomer } = useTranslation("customer");
  const { items, itemsLoading, itemsLoadError, reloadItems, activities = [], activitiesReady, activitiesFailed, reloadActivities, selectedKeys, toggleSelected, setAllSelected, setGroupSelected, updateQty, removeItem, removeItems, updateStayDetails, voucherCodes, setVoucherCodes, totals } = useCart();
  const { confirm } = useAppDialog();
  const { currentUser } = useAuth();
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
  const [openVoucherSlot, setOpenVoucherSlot] = useState<string | null>(null);
  const [stayInfoIndex, setStayInfoIndex] = useState<number | null>(null);
  const [stayEditIndex, setStayEditIndex] = useState<number | null>(null);
  const [stayDialogKey, setStayDialogKey] = useState(0);
  // The cart as it is now, for work that continues after the customer has answered a question.
  const latestCart = useRef({ items, removeItem });
  useEffect(() => { latestCart.current = { items, removeItem }; }, [items, removeItem]);
  // The pressed button goes away with its line: once the list is shorter, focus the line that took its place, or what the empty cart offers.
  const removedPlace = useRef<number | null>(null);
  const shownCount = useRef(items.length);

  // Prices and stock are kept while the visitor browses; opening the cart must show today's numbers.
  useEffect(() => { reloadActivities?.(); }, [reloadActivities]);

  useEffect(() => {
    const isShorter = items.length < shownCount.current;
    shownCount.current = items.length;
    if (!isShorter || removedPlace.current === null) return;
    const steps = document.querySelectorAll<HTMLElement>("[data-cart-minus]");
    (steps[Math.min(removedPlace.current, steps.length - 1)] ?? document.querySelector<HTMLElement>("[data-cart-empty] a"))?.focus();
    removedPlace.current = null;
  }, [items]);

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

  const slotPrices = useMemo(
    () => new Map([...slotsById.values()].flatMap((slot) => slot.priceOverride === undefined ? [] : [[slot.id, slot.priceOverride]])),
    [slotsById],
  );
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

  const cartGroups = useMemo(() => {
    const groups = new Map<string, { vendorId: string; vendorName?: string; rows: { item: CartItem; index: number; activity?: Activity }[] }>();
    items.forEach((item, index) => {
      const activity = activities.find((candidate) => candidate.id === item.activityId);
      const outlet = activity && outlets.get(item.outletId ?? activity.outletId);
      const vendorId = activity && !isOutletClosed(activity, item) ? activity.vendorId ?? outlet?.vendorId ?? "" : UNAVAILABLE_GROUP;
      const group = groups.get(vendorId) ?? { vendorId, rows: [] };
      group.vendorName ??= outlet?.vendorName;
      group.rows.push({ item, index, activity });
      groups.set(vendorId, group);
    });
    return [...groups.values()].sort((a, b) => Number(a.vendorId === UNAVAILABLE_GROUP) - Number(b.vendorId === UNAVAILABLE_GROUP));
  }, [items, activities, isOutletClosed, outlets]);

  const unavailableKeys = useMemo(() => {
    if (!activitiesReady || activitiesFailed) return [];
    const byId = new Map(activities.map((activity) => [activity.id, activity]));
    return items.filter((item) => {
      const activity = byId.get(item.activityId);
      return !activity || isOutletClosed(activity, item);
    }).map(cartItemKey);
  }, [activities, activitiesFailed, activitiesReady, isOutletClosed, items]);

  const voucherItems = useMemo(
    () => !activitiesReady || activitiesFailed || bookingSlotsStatus !== "loaded" ? [] : items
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
    [activities, activitiesFailed, activitiesReady, bookingSlotsStatus, items, selectedKeys, linePriceFor],
  );
  const vouchers = useCartVouchers({
    customerId: currentUser?.id,
    vendorIds: cartGroups.map((group) => group.vendorId).filter((vendorId) => vendorId && vendorId !== UNAVAILABLE_GROUP),
    codes: voucherCodes,
    onCodesChange: setVoucherCodes,
    items: voucherItems,
    price: (list) => totals(list, slotPrices),
  });
  const scopeLabel = (voucher: Voucher) => resolveVoucherScopeLabel(voucher, outlets, activities, tCustomer);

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

  const pageTitle = <CustomerPageTitle eyebrow={tCustomer("accountGroups.paymentsVerification")} title={tCustomer("ui.cart.title")} />;
  if (itemsLoading && items.length === 0) {
    return (
      <>
        {pageTitle}
        <CustomerPageShell>
          <p role="status" className="text-sm text-muted-foreground">{tCustomer("ui.cart.loadingItems")}</p>
        </CustomerPageShell>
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
            <div data-cart-empty="" className="flex flex-wrap items-center justify-center gap-3">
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

  async function runLineMutation(key: string, task: () => Promise<void>) {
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

  /** Asks first. The list may change while the question is open, so the line is looked up again by its key. */
  async function removeLine(key: string, name: string, place: number) {
    if (!await confirm(tCustomer("ui.cart.removeConfirm", { item: name }), { confirmLabel: tCustomer("ui.cart.remove") })) return;
    const index = latestCart.current.items.findIndex((item) => cartItemKey(item) === key);
    if (index < 0) return;
    removedPlace.current = place;
    await runLineMutation(key, () => latestCart.current.removeItem(index));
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


  const selectAllBox = (labelClassName: string) => (
    <label className={labelClassName}>
      <input
        type="checkbox"
        ref={(element) => { if (element) element.indeterminate = partiallySelected; }}
        checked={allSelected}
        disabled={selectableKeys.length === 0}
        onChange={(event) => setAllSelected(event.target.checked, selectableKeys)}
        className={CHECKBOX_CLASS}
      />
      <span className={labelClassName.includes("grid") ? "sr-only" : "max-lg:sr-only"}>{tCustomer("ui.cart.selectAll", { count: selectableKeys.length })}</span>
    </label>
  );
  const voucherRow = (slot: string, name: string, hasItems: boolean) => vouchers.hasVouchers(slot) && (
    <CartVoucherRow
      slot={slot}
      name={name}
      variant={slot === PLATFORM_SLOT ? "platform" : "vendor"}
      choices={vouchers.choices(slot)}
      applied={vouchers.appliedIn(slot)}
      hasItems={hasItems}
      scopeLabel={scopeLabel}
      onOpen={() => { setOpenVoucherSlot(slot); vouchers.open(slot); }}
    />
  );
  const openSlotName = openVoucherSlot === PLATFORM_SLOT
    ? tCustomer("ui.cart.platformVoucher")
    : tCustomer("ui.cart.vendorVouchers", { vendor: cartGroups.find((group) => group.vendorId === openVoucherSlot)?.vendorName ?? "" });
  const linePlaces = new Map(cartGroups.flatMap((group) => group.rows.filter((row) => row.activity)).map((row, place) => [cartItemKey(row.item), place]));

  return (
    <>
      {pageTitle}
      <CustomerPageShell>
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
            <Link href={currentUser ? "/customer/orders" : "/customer/orders/access"} className="text-xs font-semibold text-primary underline underline-offset-2">
              {tCustomer("checkoutErrors.reviewOrder")}
            </Link>
          ) : (
            <Button type="button" size="sm" variant="outline" onClick={reloadItems}>{tCustomer("ui.actions.retry")}</Button>
          )}
        </div>
      )}
      {vouchers.dropped.length > 0 && (
        <p role="status" className="break-words rounded-2xl border border-amber-300/80 bg-amber-50/90 px-5 py-3.5 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-950/35 dark:text-amber-200">
          {tCustomer("ui.checkout.vouchersNotApplied", { codes: vouchers.dropped.join(", ") })}
        </p>
      )}

      <div className="flex flex-col gap-4">
        {!activitiesReady ? (
          <section role="status" className={PANEL_CLASS}>
            <p className="border-b border-border px-5 py-3.5 text-sm font-medium text-muted-foreground">{tCustomer("ui.cart.loadingItems")}</p>
            <div className="divide-y divide-border">
              {Array.from({ length: Math.min(items.length, 2) }).map((_, skeletonIndex) => (
                <div key={skeletonIndex} className="flex items-start gap-4 px-5 py-5">
                  <div className="size-20 shrink-0 animate-pulse rounded-[8px] bg-secondary motion-reduce:animate-none" />
                  <div className="min-w-0 flex-1 space-y-2.5 pt-1">
                    <div className="h-4 w-2/3 animate-pulse rounded-full bg-secondary motion-reduce:animate-none" />
                    <div className="h-3 w-1/3 animate-pulse rounded-full bg-secondary motion-reduce:animate-none" />
                  </div>
                </div>
              ))}
            </div>
          </section>
        ) : (
          <>
            <div className={cn(PANEL_CLASS, "hidden min-h-14 items-center pl-10 pr-5 text-sm text-muted-foreground lg:grid", CART_COLUMNS)}>
              {selectAllBox("-m-2.5 grid size-10 cursor-pointer place-items-center")}
              <span className="col-span-3 font-medium text-foreground">{tCustomer("ui.cart.product")}</span>
              <span className="text-center">{tCustomer("ui.cart.unitPrice")}</span>
              <span className="text-center">{tCustomer("ui.cart.quantity")}</span>
              <span className="text-center">{tCustomer("ui.cart.totalPrice")}</span>
            </div>
            {cartGroups.map((group) => {
              if (group.vendorId === UNAVAILABLE_GROUP) {
                return (
                  <section key={group.vendorId} data-cart-group={group.vendorId} className={PANEL_CLASS}>
                    <header className="flex min-h-15 flex-wrap items-center justify-between gap-3 border-b border-border px-3 py-2 lg:px-5">
                      <h2 className="text-sm font-semibold text-foreground">{tCustomer("ui.cart.unavailableOutlet")} ({group.rows.length})</h2>
                      {!activitiesFailed && unavailableKeys.length > 0 && (
                        <Button type="button" variant="danger" size="sm" disabled={removingUnavailable} onClick={() => void removeUnavailableItems()}>
                          {tCustomer(removingUnavailable ? "ui.cart.removingUnavailable" : "ui.cart.removeAllUnavailable")}
                        </Button>
                      )}
                    </header>
                    <div className="divide-y divide-border">
                      {group.rows.map(({ item, index, activity }) => {
                        const key = cartItemKey(item);
                        return (
                          <div key={key} className="flex items-center justify-between gap-4 bg-muted px-3 py-4 lg:px-5">
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-foreground">
                                {activity?.name ?? tCustomer(activitiesFailed ? "ui.cart.availabilityLoadError" : "ui.cart.unavailableProduct")}
                              </p>
                              <p className="mt-0.5 text-xs text-muted-foreground">
                                {tCustomer(activity ? "ui.cart.outletClosed" : activitiesFailed ? "ui.cart.availabilityLoadHelp" : "ui.cart.unavailableProductHelp")}
                              </p>
                            </div>
                            {activitiesFailed ? (
                              <Button type="button" variant="outline" size="sm" onClick={reloadActivities}>{tCustomer("ui.actions.retry")}</Button>
                            ) : (
                              <Button type="button" variant="danger" size="sm" disabled={pendingMutationKeys.has(key)} onClick={() => void runLineMutation(key, () => removeItem(index))}>{tCustomer("ui.cart.remove")}</Button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </section>
                );
              }
              const vendorName = group.vendorName ?? tCustomer(outletsStatus === "loading" ? "ui.states.loading" : "ui.cart.unavailableOutlet");
              const groupKeys = group.rows.map(({ item }) => cartItemKey(item)).filter((key) => selectableKeys.includes(key));
              const tickedCount = groupKeys.filter((key) => selectedKeys.has(key)).length;
              return (
                <section key={group.vendorId} data-cart-group={group.vendorId} aria-label={vendorName} className={PANEL_CLASS}>
                  <header className="flex min-h-15 items-center gap-3 border-b border-border px-3 py-2 text-sm lg:pl-10 lg:pr-5">
                    <label className="-m-2.5 grid size-10 shrink-0 cursor-pointer place-items-center">
                      <input
                        type="checkbox"
                        ref={(element) => { if (element) element.indeterminate = tickedCount > 0 && tickedCount < groupKeys.length; }}
                        checked={groupKeys.length > 0 && tickedCount === groupKeys.length}
                        disabled={groupKeys.length === 0}
                        onChange={(event) => setGroupSelected(groupKeys, event.target.checked)}
                        aria-label={tCustomer("ui.cart.selectVendor", { vendor: vendorName })}
                        className={CHECKBOX_CLASS}
                      />
                    </label>
                    <Store size={18} aria-hidden="true" className="-ml-0.5 shrink-0 text-primary lg:ml-2.5" />
                    <h2 className="min-w-0 break-words font-semibold text-foreground">
                      {group.vendorId && group.vendorName
                        ? <Link href={getVendorHref(group.vendorId)} className="inline-flex min-h-10 items-center underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-primary/50">{vendorName}</Link>
                        : vendorName}
                    </h2>
                  </header>
                  <div className="divide-y divide-border">
                    {group.rows.map(({ item, index, activity }) => {
                      if (!activity) return null;
                      const key = cartItemKey(item);
                      return (
                        <CartLine
                          key={key}
                          item={item}
                          activity={activity}
                          outlets={outlets}
                          slot={item.slotId ? slotsById.get(item.slotId) : undefined}
                          slotLookupStatus={bookingSlotsStatus}
                          price={linePriceFor(activity, item)}
                          isPriceAvailable={resolveCartLinePrice(activity, item, { now: new Date(), productIds: items.map((line) => line.activityId) }).available}
                          checked={selectedKeys.has(key)}
                          isSaving={pendingMutationKeys.has(key)}
                          onToggle={() => toggleSelected(key)}
                          onQuantity={(quantity) => void runLineMutation(key, () => updateQty(index, quantity))}
                          onRemove={() => void removeLine(key, activity.name, linePlaces.get(key) ?? 0)}
                          onViewStay={() => setStayInfoIndex(index)}
                          onEditStay={() => openStayEditor(index)}
                        />
                      );
                    })}
                  </div>
                  {vouchers.hasVouchers(group.vendorId) && <div className="border-t border-border">{voucherRow(group.vendorId, vendorName, tickedCount > 0)}</div>}
                </section>
              );
            })}
          </>
        )}

        <CartBar
          voucherRow={currentUser
            ? voucherRow(PLATFORM_SLOT, tCustomer("ui.cart.platformVoucher"), selectedKeys.size > 0)
            : <p className="px-4 py-3 text-[13px] text-muted-foreground lg:px-5">{tCustomer("guestCheckout.cartHint")}</p>}
          selectAll={selectAllBox("-ml-2.5 flex min-h-10 shrink-0 cursor-pointer items-center gap-2.5 px-2.5 text-sm text-foreground lg:pl-[11.5px]")}
          count={selectedKeys.size}
          totals={vouchers.totals}
          checkoutHref={voucherHref("/customer/checkout", voucherCodes)}
        />
      </div>

      <CartVoucherDialog
        open={openVoucherSlot !== null}
        onOpenChange={(open) => { if (!open) { setOpenVoucherSlot(null); vouchers.close(); } }}
        title={openSlotName}
        choices={openVoucherSlot ? vouchers.choices(openVoucherSlot) : []}
        appliedId={openVoucherSlot ? vouchers.appliedIn(openVoucherSlot)?.voucher.id : undefined}
        scopeLabel={scopeLabel}
        onApply={(voucher) => vouchers.apply(openVoucherSlot!, voucher)}
        onApplyCode={(code) => vouchers.applyCode(openVoucherSlot!, code)}
      />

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
