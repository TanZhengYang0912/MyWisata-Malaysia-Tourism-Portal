"use client";

import Link from "next/link";
import { ImageOff, Info, MapPin } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@/components/utils";
import { ReferencePrice } from "@/components/shared/reference-price";
import { Badge } from "@/components/ui/badge";
import type { Activity, BookingSlot, CartItem, Outlet } from "@/backend/core/types";
import { formatStayRange } from "@/lib/customer/booking-view";
import { getCartLineAvailability, type BookingSlotLookupStatus } from "@/lib/customer/cart-availability";
import { buildProductPath } from "@/lib/customer/navigation-context";
import { getSelectedOutletStock } from "@/lib/customer/outlet-shop";
import { CartQuantity } from "./cart-quantity";

/** Column widths shared by the header row and every line, so the numbers stay under their headings. */
export const CART_COLUMNS = "lg:gap-x-3 lg:grid-cols-[30px_80px_minmax(0,1fr)_180px_120px_130px_140px] min-[77.5rem]:grid-cols-[30px_80px_minmax(0,1fr)_210px_140px_150px_150px]";
const CLOSED_COLUMNS = "lg:gap-x-3 lg:grid-cols-[78px_80px_minmax(0,1fr)_180px_120px_130px_140px] min-[77.5rem]:grid-cols-[78px_80px_minmax(0,1fr)_210px_140px_150px_150px]";

export function CartLine({ item, activity, outlets, slot, slotLookupStatus, price, isPriceAvailable, checked, isSaving, onToggle, onQuantity, onRemove, onViewStay, onEditStay }: {
  item: CartItem;
  activity: Activity;
  outlets: Map<string, Outlet>;
  slot?: BookingSlot;
  slotLookupStatus: BookingSlotLookupStatus;
  /** For a stay, the price of all its nights. */
  price: number;
  isPriceAvailable: boolean;
  checked: boolean;
  isSaving: boolean;
  onToggle: () => void;
  onQuantity: (quantity: number) => void;
  onRemove: () => void;
  onViewStay: () => void;
  onEditStay: () => void;
}) {
  const { t } = useTranslation("customer");
  const outlet = outlets.get(item.outletId ?? activity.outletId);
  const variant = activity.variants.find((candidate) => candidate.id === item.variantId);
  const confirmedSlot = slotLookupStatus === "loaded" ? slot : undefined;
  const stockLimit = !activity.requiresBooking ? getSelectedOutletStock(activity, item.outletId ?? activity.outletId, item.variantId) : undefined;
  const availability = getCartLineAvailability({ slotId: item.slotId, slot, slotLookupStatus, quantity: item.qty, stockLimit });
  const isAvailable = availability.available && isPriceAvailable;
  const isStay = activity.categorySlug === "accommodation";
  const needsStayDetails = isStay && !item.stayDetails;
  const left = stockLimit ?? availability.seatsLeft;
  const isShort = left !== undefined && left > 0 && item.qty > left;
  const isLow = stockLimit !== undefined && stockLimit > 0 && stockLimit <= (activity.lowStockThreshold ?? 5);
  // Nothing left to buy here, as opposed to wanting more than what is left.
  const isClosed = !isPriceAvailable || (availability.status === "unavailable" && !isShort);
  const isExpired = confirmedSlot !== undefined && (confirmedSlot.status === "expired" || new Date(confirmedSlot.startsAt) < new Date());
  const closedLabel = stockLimit === 0 ? t("ui.cart.outOfStock") : isExpired ? t("ui.cart.slotExpired") : t("ui.cart.unavailable");
  const statusText = availability.status === "checking" ? t("ui.cart.checkingAvailability")
    : availability.status === "error" ? t("ui.cart.availabilityCheckFailed")
      : isClosed && item.slotId && !isExpired ? t("ui.cart.slotUnavailable") : null;
  const checkboxLabel = needsStayDetails ? t("ui.property.stayDetailsCompleteBeforeCheckout")
    : isAvailable ? t("ui.cart.selectItem", { item: activity.name }) : statusText ?? t("ui.cart.unavailableItem", { item: activity.name });

  return (
    <div
      data-cart-line=""
      className={cn(
        "grid grid-cols-[18px_80px_minmax(0,1fr)_auto] gap-x-3 gap-y-1 px-3 py-4 text-sm lg:items-center lg:py-6",
        isClosed ? cn("bg-muted lg:pl-7", CLOSED_COLUMNS) : cn("lg:pl-10", CART_COLUMNS),
        "lg:pr-5",
      )}
    >
      {isClosed ? (
        <span className="z-10 col-start-2 row-span-4 row-start-1 flex justify-center self-start pt-7 lg:col-start-1 lg:row-span-1 lg:justify-start lg:self-center lg:pt-0">
          <Badge className="max-w-full whitespace-normal bg-muted-foreground text-center text-card">{closedLabel}</Badge>
        </span>
      ) : (
        <label className="col-start-1 row-span-2 row-start-1 -m-2.5 grid size-10 cursor-pointer place-items-center self-start pt-6 lg:row-span-1 lg:self-center lg:pt-0">
          <input
            type="checkbox"
            checked={checked}
            disabled={!isAvailable || needsStayDetails}
            onChange={onToggle}
            aria-label={checkboxLabel}
            className="size-[18px] accent-primary disabled:cursor-not-allowed disabled:opacity-40"
          />
        </label>
      )}

      <div className="col-start-2 row-span-4 row-start-1 self-start lg:row-span-1 lg:self-center">
        {activity.image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={activity.image} alt="" className={cn("size-20 rounded-[8px] object-cover", isClosed && "opacity-60")} />
        ) : (
          <div className="grid size-20 place-items-center rounded-[8px] bg-secondary text-muted-foreground">
            <ImageOff size={18} strokeWidth={1.5} aria-hidden="true" />
          </div>
        )}
      </div>

      <div className="col-span-2 col-start-3 min-w-0 lg:col-span-1 lg:self-start">
        <Link href={buildProductPath(activity.id, "/customer/cart", item.outletId ?? activity.outletId)} className="break-words font-medium text-foreground underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-primary/50">
          {activity.name}
        </Link>
        {statusText && <p className="mt-0.5 text-[13px] leading-[18px] text-destructive">{statusText}</p>}
        {outlet?.name && (
          <p className="mt-1 flex items-start gap-1 text-[13px] leading-[18px] text-muted-foreground">
            <MapPin size={14} aria-hidden="true" className="mt-0.5 shrink-0" />
            <span className="min-w-0 break-words">{outlet.name}</span>
          </p>
        )}
        {(isShort || isLow) && left !== undefined && (
          <p className={cn("mt-1 text-[13px] leading-[18px]", isShort ? "font-semibold text-destructive" : "text-amber-700 dark:text-amber-300")}>
            {t(stockLimit !== undefined ? "ui.cart.inStock" : isStay ? "ui.property.roomsLeft" : "ui.cart.seatsLeft", { count: left })}
          </p>
        )}
        {isStay && !isClosed && (
          <button type="button" onClick={needsStayDetails ? onEditStay : onViewStay} className="mt-1 inline-flex min-h-10 cursor-pointer items-center gap-1 text-left text-[13px] font-medium text-primary underline-offset-4 hover:underline">
            <Info size={14} aria-hidden="true" className="shrink-0" />
            <span>{t(needsStayDetails ? "ui.property.completeStayDetails" : "ui.property.viewStayDetails")}</span>
          </button>
        )}
      </div>

      <div className="col-span-2 col-start-3 min-w-0 break-words text-[13px] lg:col-span-1 lg:text-sm">
        {confirmedSlot && (
          <p className="text-foreground">
            {isStay
              ? `${formatStayRange(confirmedSlot.startsAt, item.nights ?? 1)} · ${t("ui.property.nightsSummary", { count: item.nights ?? 1 })}`
              : new Date(confirmedSlot.startsAt).toLocaleString("en-MY", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
          </p>
        )}
        {variant?.label && <p className={confirmedSlot ? "mt-0.5 text-[13px] text-muted-foreground" : "text-foreground"}>{variant.label}</p>}
      </div>

      <ReferencePrice amountMYR={price} className="col-start-3 tabular-nums lg:col-start-5 lg:text-center" />
      <div className="col-start-4 row-span-2 row-start-3 self-end max-[360px]:col-span-2 max-[360px]:col-start-3 max-[360px]:row-span-1 max-[360px]:row-start-5 lg:col-start-6 lg:row-span-1 lg:row-start-1 lg:self-center lg:text-center">
        <CartQuantity
          name={activity.name}
          quantity={item.qty}
          max={stockLimit ?? availability.seatsLeft}
          removeOnly={isClosed || availability.status === "error"}
          busy={isSaving || availability.status === "checking"}
          onChange={onQuantity}
          onRemove={onRemove}
        />
      </div>
      <ReferencePrice amountMYR={price * item.qty} className="col-start-3 row-start-4 font-bold tabular-nums text-primary lg:col-start-7 lg:row-start-1 lg:text-center" />
    </div>
  );
}
