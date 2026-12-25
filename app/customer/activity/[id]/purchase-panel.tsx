"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useId, useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import { Clock, MapPin } from "lucide-react";
import { useTranslation } from "react-i18next";
import { unitPrice } from "@/backend/core/helpers";
import type { BookingSlot, ComputedActivity, Variant } from "@/backend/core/types";
import type { OutletChoice } from "@/backend/domains/catalogue";
import { formatPeriods } from "@/components/customer/operating-hours-summary";
import { useCustomerCapabilityGate } from "@/components/customer/use-customer-capability-gate";
import { useOutletOpenStatus } from "@/components/customer/vendor-location-list";
import { useCart } from "@/components/providers/cart";
import { ReferencePrice } from "@/components/shared/reference-price";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CUSTOMER_CAPABILITY } from "@/lib/auth/customer-capabilities";
import { announceSessionEnded } from "@/lib/auth/session-ended";
import { getEffectiveOutletCount } from "@/lib/customer/activity-commerce";
import { getUpcomingSlotState } from "@/lib/customer/booking-slot-presenter";
import { buildActivityPath } from "@/lib/customer/navigation-context";
import { getMalaysiaDateKey, getMalaysiaTodayKey, getOperatingHoursOnDate } from "@/lib/customer/operating-hours";
import { CartMutationError } from "@/lib/customer/guest-cart";
import { getSelectedOutletStock } from "@/lib/customer/outlet-shop";
import { localizeMalaysiaCity } from "@/lib/i18n/malaysia-states";
import { BookingPanel, type BookingPanelHandle } from "./bodies/booking-panel";

const PRICE = "trim-text block text-[28px] font-bold leading-[1.1] tabular-nums text-primary lg:text-[34px]";
const LABEL = "trim-text text-sm font-semibold text-foreground";
// A label sits 8px over its field; what follows the field is 24px further down.
const BLOCK = "grid gap-2 border-t border-border pt-6 *:nth-[n+3]:mt-4";
// Grows with a long outlet or option name instead of cutting it.
const SELECT = "min-h-12 rounded-[8px] border-border bg-card text-left whitespace-normal text-foreground data-[size=default]:h-auto dark:bg-card dark:hover:bg-card [&>svg:last-child]:opacity-100 [&_svg:not([class*='text-'])]:text-primary";
const STEP = "size-10 cursor-pointer text-base text-primary outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-35";
// While a press is being saved the buttons only look disabled: a real `disabled` would drop the keyboard focus.
const BUY = "h-12 px-2 text-[15px] aria-disabled:cursor-wait aria-disabled:opacity-50";
const MAX_OPTION_BUTTONS = 6;
/** The cart's own limit per line. */
const MAX_QTY = 99;

/** City, then the outlet's live status; before mount (or without hours) only the server's closed flag. */
function OutletChoiceStatus({ choice, status }: { choice: OutletChoice; status: ReturnType<typeof useOutletOpenStatus> }) {
  const { t } = useTranslation("customer");
  const live = choice.operatingHours ? status(choice.operatingHours) : null;
  return <>{localizeMalaysiaCity(choice.city, t)}{live ? <> · {live}</> : !choice.open && ` · ${t("ui.labels.currentlyClosed")}`}</>;
}

function PlaceLine({ icon, title, children }: { icon: ReactNode; title?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex gap-3 text-sm">
      <span aria-hidden="true" className="-my-1 shrink-0 text-primary [&>svg]:size-[18px]">{icon}</span>
      <div className="trim-text min-w-0 break-words">
        {title && <p className="font-semibold text-foreground">{title}</p>}
        <p className="text-muted-foreground">{children}</p>
      </div>
    </div>
  );
}

function OptionLabel({ variant }: { variant: Variant }) {
  return <>{variant.label}{variant.priceDelta !== 0 && <span className="font-normal"> {variant.priceDelta > 0 ? "+" : "−"} <ReferencePrice amountMYR={Math.abs(variant.priceDelta)} /></span>}</>;
}

/** Price, place, options, date, quantity and the two buy buttons. A free public place only has the first two. */
export function PurchasePanel({ activity, publicPlace, initialSlots, outletId, outletChoices, outlet, address, outletName, returnTo }: {
  activity: ComputedActivity;
  publicPlace: boolean;
  /** Slots of every outlet; only the chosen outlet's are offered. */
  initialSlots: BookingSlot[];
  outletId: string;
  outletChoices: OutletChoice[];
  outlet: OutletChoice;
  address: string;
  outletName: (choice: OutletChoice) => ReactNode;
  returnTo: string;
}) {
  const { t } = useTranslation("customer");
  const id = useId();
  const router = useRouter();
  const searchParams = useSearchParams();
  const gate = useCustomerCapabilityGate();
  const { addItem, buyNow, items: cartItems, itemsLoading } = useCart();
  const outletStatus = useOutletOpenStatus();
  const bookingRef = useRef<BookingPanelHandle>(null);
  // One guard for both buttons; state alone would let a second press in before the next render.
  const busyRef = useRef(false);
  const [isBusy, setIsBusy] = useState(false);
  // Also closes the buttons while another outlet loads, so nobody buys from the old one.
  const [isLeaving, startLeaving] = useTransition();
  const [variantId, setVariantId] = useState(() => (
    activity.variants.find((variant) => getSelectedOutletStock(activity, outletId, variant.id) !== 0) ?? activity.variants[0]
  )?.id ?? "");
  const [slotId, setSlotId] = useState("");
  const [hasDate, setHasDate] = useState(false);
  const [bookingError, setBookingError] = useState<"date" | "time" | null>(null);
  const [qty, setQty] = useState(1);
  const [added, setAdded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const slots = useMemo(() => initialSlots.filter((slot) => slot.outletId === outletId), [initialSlots, outletId]);
  const hasDates = useMemo(() => getUpcomingSlotState(slots) === "available", [slots]);
  const selectedStock = getSelectedOutletStock(activity, outletId, variantId);
  const selectedSlot = slots.find((slot) => slot.id === slotId);
  const left = selectedSlot ? selectedSlot.capacity - selectedSlot.booked : selectedStock;
  const maxQty = Math.min(left ?? MAX_QTY, MAX_QTY);
  const hasSeveralOutlets = getEffectiveOutletCount(activity.outletId, outletChoices) > 1 && outletChoices.length > 0;
  const isOutOfStock = !activity.requiresBooking && selectedStock !== undefined && selectedStock <= 0;
  const hasNoDates = activity.requiresBooking && !hasDates;
  const canBuy = !isOutOfStock && !hasNoDates;

  // Variant deltas are shared across outlets; only the base price differs.
  // A time slot can have its own price; the cart and checkout use it as it is.
  const price = selectedSlot?.priceOverride ?? unitPrice({ ...activity, outletId, price: outlet.price }, variantId, qty);
  const hoursText = outlet.operatingHours
    ? formatPeriods(getOperatingHoursOnDate(outlet.operatingHours, getMalaysiaDateKey()), getMalaysiaTodayKey(), t("ui.operatingHours.closed"), t("ui.operatingHours.unavailable"), t("ui.operatingHours.allDay"))
    : outlet.hours;

  const chooseSlot = (nextSlotId: string) => {
    const slot = slots.find((candidate) => candidate.id === nextSlotId);
    setSlotId(nextSlotId);
    if (slot) setQty((current) => Math.min(current, Math.max(1, slot.capacity - slot.booked)));
    setBookingError(null);
    setAdded(false);
  };

  async function buy(action: "cart" | "checkout") {
    if (busyRef.current) return;
    if (!gate(CUSTOMER_CAPABILITY.CART_MUTATION)) return;
    if (publicPlace) {
      setError(t("ui.activity.noVendorBooking"));
      return;
    }
    if (activity.requiresBooking && !slotId) {
      setBookingError(hasDate ? "time" : "date");
      bookingRef.current?.focusFirstMissing();
      return;
    }
    if (!activity.requiresBooking && selectedStock !== undefined && selectedStock < qty) {
      setError(t(selectedStock <= 0 ? "ui.activityDetail.outOfStock" : "ui.activityDetail.quantityExceedsStock"));
      return;
    }
    // Buy now sets the quantity of the line; Add to cart adds to what is already there.
    const inCart = action === "checkout" ? 0 : cartItems
      .filter((line) => line.activityId === activity.id && (line.outletId ?? outletId) === outletId && (slotId ? line.slotId === slotId : line.variantId === variantId))
      .reduce((total, line) => total + line.qty, 0);
    if (left !== undefined && inCart > 0 && inCart + qty > left) {
      setAdded(false);
      setError(t("ui.activityDetail.alreadyInCart", { count: inCart, left }));
      return;
    }
    if (!variantId && !slotId) {
      setError(t("ui.activity.cartUnavailable"));
      return;
    }
    const item = { activityId: activity.id, variantId, slotId: slotId || undefined, outletId: outletId || activity.outletId, qty };
    busyRef.current = true;
    setIsBusy(true);
    setAdded(false);
    setError(null);
    try {
      if (action === "cart") {
        await addItem(item);
        setAdded(true);
      } else {
        await buyNow(item);
        startLeaving(() => router.push("/customer/checkout"));
      }
    } catch (reason) {
      if (reason instanceof CartMutationError && reason.status === 401) { announceSessionEnded(); return; }
      setError(reason instanceof Error && reason.message === "cart_item_requires_variant_or_slot"
        ? t("ui.activity.cartUnavailable")
        : t("ui.activity.cartError"));
    } finally {
      busyRef.current = false;
      setIsBusy(false);
    }
  }

  const place = (
    <div className={BLOCK}>
      {/* A field sits 8px under its label; a line of text with an icon needs 16px. */}
      <p id={`${id}-place`} className={hasSeveralOutlets && !publicPlace ? LABEL : `${LABEL} mb-2`}>{t(publicPlace || activity.requiresBooking ? "ui.product.location" : hasSeveralOutlets ? "ui.product.pickupFrom" : "ui.product.pickup")}</p>
      {hasSeveralOutlets && !publicPlace && (
        <Select value={outletId} onValueChange={(nextOutletId) => startLeaving(() => router.replace(buildActivityPath(activity.id, returnTo, nextOutletId, searchParams.get("source") ?? undefined)))}>
          <SelectTrigger aria-labelledby={`${id}-place ${id}-outlet`} className={SELECT}>
            <span id={`${id}-outlet`} className="min-w-0 break-words"><SelectValue>{outletName(outlet)}, <ReferencePrice amountMYR={outlet.price} /></SelectValue></span>
          </SelectTrigger>
          <SelectContent className="max-w-[calc(100vw-2rem)] bg-card">
            {outletChoices.map((choice) => (
              <SelectItem key={choice.outletId} value={choice.outletId}>
                <span className="block min-w-0 break-words">
                  <span className="block font-semibold">{outletName(choice)}, <ReferencePrice amountMYR={choice.price} /></span>
                  <span className="block text-xs font-normal text-muted-foreground"><OutletChoiceStatus choice={choice} status={outletStatus} /></span>
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      <PlaceLine icon={<MapPin />} title={!hasSeveralOutlets && !publicPlace && outletName(outlet)}>{address}</PlaceLine>
      {hoursText && <PlaceLine icon={<Clock />} title={t((outlet.currentlyOpen ?? outlet.open) ? "ui.operatingHours.openNow" : "ui.operatingHours.closedNow")}>{hoursText}</PlaceLine>}
    </div>
  );

  if (publicPlace) return <><p className={PRICE}>{t("ui.product.freeEntry")}</p>{place}</>;

  const selectedVariant = activity.variants.find((variant) => variant.id === variantId);
  const chooseVariant = (nextVariantId: string) => {
    const nextStock = getSelectedOutletStock(activity, outletId, nextVariantId);
    setVariantId(nextVariantId);
    if (!activity.requiresBooking && nextStock !== undefined) setQty((current) => Math.min(current, Math.max(1, nextStock)));
    setAdded(false);
    setError(null);
  };

  return (
    <>
      <ReferencePrice amountMYR={price} className={PRICE} />

      {activity.variants.length > 1 && selectedVariant && (
        <div className="grid gap-2">
          <p id={`${id}-option`} className={LABEL}>{t("ui.product.option")}</p>
          {activity.variants.length > MAX_OPTION_BUTTONS ? (
            <Select value={variantId} onValueChange={chooseVariant}>
              <SelectTrigger aria-labelledby={`${id}-option ${id}-variant`} className={SELECT}>
                <span id={`${id}-variant`} className="min-w-0 break-words"><SelectValue><OptionLabel variant={selectedVariant} /></SelectValue></span>
              </SelectTrigger>
              <SelectContent className="max-w-[calc(100vw-2rem)] bg-card">
                {activity.variants.map((variant) => <SelectItem key={variant.id} value={variant.id}><span className="break-words"><OptionLabel variant={variant} /></span></SelectItem>)}
              </SelectContent>
            </Select>
          ) : (
            <div role="group" aria-labelledby={`${id}-option`} className="flex flex-wrap gap-2">
              {activity.variants.map((variant) => (
                <Button key={variant.id} variant={variant.id === variantId ? "default" : "outline"} aria-pressed={variant.id === variantId} onClick={() => chooseVariant(variant.id)} className={`h-auto min-h-11 max-w-full whitespace-normal break-words px-3 font-semibold ${variant.id === variantId ? "" : "border-border text-foreground hover:border-primary"}`}>
                  <span className="min-w-0"><OptionLabel variant={variant} /></span>
                </Button>
              ))}
            </div>
          )}
        </div>
      )}

      {place}

      {activity.requiresBooking && (
        <div className={BLOCK}>
          <BookingPanel ref={bookingRef} slots={slots} slotId={slotId} onSlotChange={chooseSlot} error={bookingError} onDateChange={() => setHasDate(true)} />
        </div>
      )}

      {/* Without dates only the buttons are left, and on phones those sit in the bar, so there the box goes. */}
      <div className={`grid gap-6 border-t border-border pt-6 ${hasNoDates ? "max-md:contents" : ""}`}>
        {isOutOfStock && <p role="status" className="trim-text text-[15px] font-semibold text-destructive">{t("ui.product.outOfStock")}</p>}
        {canBuy && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <span id={`${id}-qty`} className={`${LABEL} max-md:mr-auto`}>{t("ui.labels.quantity")}</span>
            <div role="group" aria-labelledby={`${id}-qty`} className="inline-flex items-center rounded-[8px] border border-border max-md:order-last">
              <button type="button" className={STEP} disabled={qty <= 1} aria-label={t("ui.activityDetail.decreaseQuantity")} onClick={() => setQty((current) => Math.max(1, current - 1))}>−</button>
              <output className="min-w-[30px] text-center text-sm font-semibold tabular-nums text-foreground">{qty}</output>
              <button type="button" className={STEP} disabled={qty >= maxQty} aria-label={t("ui.activityDetail.increaseQuantity")} onClick={() => setQty((current) => Math.min(maxQty, current + 1))}>+</button>
            </div>
            {left !== undefined && <span className="trim-text text-sm text-muted-foreground">{t("ui.product.left", { count: left })}</span>}
          </div>
        )}
        <div data-buy-bar="" className="grid grid-cols-2 gap-x-3 gap-y-6 max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:z-30 max-md:gap-y-2 max-md:border-t max-md:border-border max-md:bg-card max-md:px-4 max-md:pt-2.5 max-md:pb-[calc(0.625rem+env(safe-area-inset-bottom))]">
          <Button variant="outline" size="lg" className={BUY} disabled={!canBuy || isLeaving} aria-disabled={isBusy || undefined} onClick={() => void buy("cart")}>{t("ui.actions.addToCart")}</Button>
          <Button size="lg" className={BUY} disabled={!canBuy || isLeaving || itemsLoading} aria-disabled={isBusy || undefined} onClick={() => void buy("checkout")}>{t("ui.actions.buyNow")}</Button>
          {error && <p role="alert" className="col-span-2 text-sm font-semibold text-destructive max-md:order-first md:trim-text">{error}</p>}
          {added && (
            <p role="status" className="col-span-2 flex flex-wrap items-center gap-x-4 text-sm max-md:order-first md:-my-[calc((2.5rem-1cap)/2)]">
              <span className="trim-text font-semibold text-emerald-700 dark:text-emerald-300">{t("ui.states.addedToCart")}</span>
              <Link href="/customer/cart" className="trim-text py-[calc((2.5rem-1cap)/2)] font-bold text-primary underline underline-offset-4 hover:text-accent">{t("ui.actions.viewCart")}</Link>
              <Link href={returnTo} className="trim-text py-[calc((2.5rem-1cap)/2)] font-bold text-primary underline underline-offset-4 hover:text-accent">{t("ui.actions.continueExploring")}</Link>
            </p>
          )}
        </div>
      </div>
    </>
  );
}
