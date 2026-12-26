"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import { CalendarIcon } from "@solar-icons/react/linear/calendar";
import { QrCodeIcon } from "@solar-icons/react/linear/qr-code";
import { RefreshIcon } from "@solar-icons/react/linear/refresh";
import { ShopIcon } from "@solar-icons/react/linear/shop";
import { TicketIcon } from "@solar-icons/react/linear/ticket";
import { useTranslation } from "react-i18next";
import { CustomerQrPassCard } from "@/components/customer/customer-qr-pass-card";
import { BookingQrCode } from "@/components/customer/booking-qr-code";
import { CustomerQrPassSection } from "@/components/customer/customer-qr-pass-section";
import { EventPickupQrCodes } from "@/components/customer/event-pickup-qr-codes";
import { PickupCodeCopy } from "@/components/customer/pickup-code-copy";
import { EnlargeableQrCode } from "@/components/customer/enlargeable-qr-code";
import { useAuth } from "@/components/providers/auth";
import { displayDateLocale } from "@/lib/i18n/format";
import { ticketProgress } from "@/lib/customer/ticket-progress";
import { getCustomerPassQrOptions } from "@/lib/customer/pass-qr-options";

type FoodPass = {
  outletId: string; outletName: string; vendorName: string; mode: "dine_in" | "takeaway";
  status: "pending" | "checked_in" | "fulfilled"; items: { name: string; variant: string | null; quantity: number }[]; foodToken: string; foodCode: string | null;
  orderPickup?: boolean;
};
type TicketPresentation = {
  bookingId: string;
  activityName: string;
  vendorName: string | null;
  outletName: string | null;
  slotLabel: string | null;
  passToken?: string;
  policy?: "single_entry" | "multi_entry" | "group_entry";
  entryLimit?: number;
  entriesUsed?: number;
  validUntil?: string | null;
};
type TicketPass = {
  bookingId: string;
  vendorName: string;
  outletName: string;
  passToken: string;
  ticketCode: string | null;
  policy: "single_entry" | "multi_entry" | "group_entry";
  entryLimit: number;
  entriesUsed: number;
  status: string;
  validUntil: string | null;
  /** Admitted with the order QR, so it has no code of its own on this page. */
  orderPickup?: boolean;
};
type EventPass = {
  vendorName: string; pickupDate: string; pickupLabels: string[]; status: "pending" | "collected";
  items: { name: string; quantity: number }[]; eventToken: string; eventCode: string | null;
};
type RetailPass = {
  orderItemId: string; vendorName: string; outletName: string;
  status: "pending" | "collected" | "legacy_completed" | "refund_paused" | "unavailable";
  quantity: number; name: string; variant: string | null; retailToken: string | null; retailCode: string | null;
  orderPickup?: boolean;
};
type PickupData = { tickets: TicketPass[]; foodOrders: Array<FoodPass & { qr: string }>; eventPickups: Array<EventPass & { qr: string }>; retailPickups: Array<RetailPass & { qr: string }>; orderCode: string | null; orderQr: string };

type ShopPickupGroup = {
  key: string;
  vendorName: string;
  outletName: string;
  foodOrders: Array<FoodPass & { qr: string }>;
  retailPickups: Array<RetailPass & { qr: string }>;
  tickets: VisibleTicket[];
};

// The page's booking details, overlaid with the live pass once it has loaded.
type VisibleTicket = TicketPresentation & Partial<Omit<TicketPass, keyof TicketPresentation>>;

function groupOrderPickupsByShop(
  foodOrders: Array<FoodPass & { qr: string }>,
  retailPickups: Array<RetailPass & { qr: string }>,
  tickets: VisibleTicket[],
): ShopPickupGroup[] {
  const groups = new Map<string, ShopPickupGroup>();
  const getOrCreate = (vendorName: string, outletName: string) => {
    const key = `${vendorName.trim().toLowerCase()}\0${outletName.trim().toLowerCase()}`;
    let group = groups.get(key);
    if (!group) {
      group = { key, vendorName, outletName, foodOrders: [], retailPickups: [], tickets: [] };
      groups.set(key, group);
    }
    return group;
  };
  for (const food of foodOrders) {
    getOrCreate(food.vendorName, food.outletName).foodOrders.push(food);
  }
  for (const retail of retailPickups) {
    getOrCreate(retail.vendorName, retail.outletName).retailPickups.push(retail);
  }
  for (const ticket of tickets) {
    getOrCreate(ticket.vendorName ?? "", ticket.outletName ?? "").tickets.push(ticket);
  }
  return Array.from(groups.values());
}

const STATUS_PILL_TONES = {
  done: {
    pill: "bg-emerald-500/12 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
    dot: "bg-emerald-500 dark:bg-emerald-400",
  },
  waiting: {
    pill: "bg-amber-500/12 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300",
    dot: "bg-amber-500 dark:bg-amber-400",
  },
  arrived: {
    pill: "bg-blue-500/12 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300",
    dot: "bg-blue-500 dark:bg-blue-400",
  },
  muted: {
    pill: "bg-muted text-muted-foreground dark:bg-muted/80 dark:text-muted-foreground",
    dot: "bg-slate-400 dark:bg-slate-500",
  },
} as const;

function foodStatusTone(status: FoodPass["status"]) {
  if (status === "fulfilled") return STATUS_PILL_TONES.done;
  if (status === "checked_in") return STATUS_PILL_TONES.arrived;
  return STATUS_PILL_TONES.waiting;
}

function retailStatusTone(status: RetailPass["status"]) {
  if (status === "collected" || status === "legacy_completed") return STATUS_PILL_TONES.done;
  if (status === "pending") return STATUS_PILL_TONES.waiting;
  return STATUS_PILL_TONES.muted;
}

export function OrderPickupQrCodes({ orderId, tickets: ticketPresentations = [] }: { orderId: string; tickets?: TicketPresentation[] }) {
  const { t, i18n } = useTranslation("customer");
  const { currentUser } = useAuth();
  const ownerKey = currentUser?.id ?? "guest-session";
  const [data, setData] = useState<{ ownerKey: string; value: PickupData } | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorOwnerKey, setErrorOwnerKey] = useState<string | null>(null);
  const requestRef = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    const requestId = ++requestRef.current;
    setLoading(true);
    setErrorOwnerKey(null);
    try {
      const response = await fetch(`/api/customer/orders/${encodeURIComponent(orderId)}/qr-passes`, { cache: "no-store", signal: controller.signal });
      const payload = await response.json() as { data?: { tickets?: TicketPass[]; foodOrders?: FoodPass[]; eventPickups?: EventPass[]; retailPickups?: RetailPass[]; orderCode?: string | null } };
      if (!response.ok || !payload.data) throw new Error("pickup_passes_unavailable");
      const orderCode = payload.data.orderCode ?? null;
      const [foodOrders, eventPickups, retailPickups, orderQr] = await Promise.all([
        Promise.all((payload.data.foodOrders ?? []).map(async (pass) => pass.status === "pending" && pass.foodCode
          ? ({ ...pass, qr: await QRCode.toDataURL(pass.foodCode.replace(/-/g, ""), getCustomerPassQrOptions(512)) })
          : ({ ...pass, qr: "" }))),
        Promise.all((payload.data.eventPickups ?? []).map(async (pass) => pass.status === "pending" && pass.eventCode
          ? ({ ...pass, qr: await QRCode.toDataURL(pass.eventCode.replace(/-/g, ""), getCustomerPassQrOptions(512)) })
          : ({ ...pass, qr: "" }))),
        Promise.all((payload.data.retailPickups ?? []).map(async (pass) => pass.retailToken && pass.retailCode
          ? ({ ...pass, qr: await QRCode.toDataURL(pass.retailCode.replace(/-/g, ""), getCustomerPassQrOptions(512)) })
          : ({ ...pass, qr: "" }))),
        orderCode ? QRCode.toDataURL(orderCode.replace(/-/g, ""), getCustomerPassQrOptions(512)) : Promise.resolve(""),
      ]);
      if (requestId === requestRef.current && !controller.signal.aborted) {
        setData({ ownerKey, value: { tickets: payload.data.tickets ?? [], foodOrders, eventPickups, retailPickups, orderCode, orderQr } });
      }
    } catch {
      if (!controller.signal.aborted && requestId === requestRef.current) {
        setErrorOwnerKey(ownerKey);
      }
    } finally {
      if (requestId === requestRef.current && !controller.signal.aborted) setLoading(false);
    }
  }, [orderId, ownerKey]);

  useEffect(() => {
    // A different signed-in customer must never see the previous request's QR.
    let active = true;
    queueMicrotask(() => { if (active) void refresh(); });
    const onVisibility = () => { if (document.visibilityState === "visible") void refresh(); };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      active = false;
      controllerRef.current?.abort();
      requestRef.current += 1;
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [ownerKey, refresh]);

  const currentData = data?.ownerKey === ownerKey ? data.value : null;
  const hasError = errorOwnerKey === ownerKey;
  const isLoading = loading || (!currentData && !hasError);

  if (hasError) return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card px-4 py-3.5 text-sm text-muted-foreground sm:px-5">
      <p>{t("ui.pickupPasses.loadError")}</p>
      <button
        type="button"
        onClick={() => void refresh()}
        className="group inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-full bg-primary/[0.09] px-4 text-xs font-semibold text-primary transition-[background-color,color,transform] duration-150 ease-[cubic-bezier(0.2,0,0,1)] hover:bg-primary/[0.15] active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card motion-reduce:transform-none sm:min-h-8 sm:px-3.5 dark:bg-primary/20 dark:text-secondary-foreground dark:hover:bg-primary/30"
      >
        <RefreshIcon size={13} aria-hidden="true" className="transition-transform duration-200 group-hover:rotate-45 motion-reduce:transform-none" />
        <span>{t("ui.pickupPasses.retry")}</span>
      </button>
    </div>
  );
  if (isLoading && !currentData) return (
    <div role="status" className="rounded-2xl border border-border bg-card px-4 py-3.5 text-sm text-muted-foreground sm:px-5">
      {t("ui.pickupPasses.loading")}
    </div>
  );
  if (!currentData) return null;

  const refreshedTicketByBookingId = new Map(currentData.tickets.map((ticket) => [ticket.bookingId, ticket]));
  const visibleTickets = ticketPresentations.map((presentation) => {
    const refreshedTicket = refreshedTicketByBookingId.get(presentation.bookingId);
    return { ...presentation, ...(refreshedTicket ?? {}) };
  });

  const hasTickets = visibleTickets.length > 0;
  const hasFood = currentData.foodOrders.length > 0;
  const hasEvents = currentData.eventPickups.length > 0;
  const hasRetail = currentData.retailPickups.length > 0;
  const hasOrderPickups = hasFood || hasRetail;
  const hasOrderQr = Boolean(currentData.orderCode && currentData.orderQr);
  if (!hasTickets && !hasOrderPickups && !hasEvents) return null;

  const orderTickets = visibleTickets.filter((ticket) => ticket.orderPickup);
  const entryTickets = visibleTickets.filter((ticket) => !ticket.orderPickup);
  const hasOrderCard = hasOrderPickups || orderTickets.length > 0;
  const shopGroups = hasOrderCard
    ? groupOrderPickupsByShop(currentData.foodOrders, currentData.retailPickups, orderTickets)
    : [];

  // With nothing left to collect there is no QR, so the heading must not promise one.
  const orderHeading = hasOrderQr
    ? t(orderTickets.length > 0 ? "ui.pickupPasses.orderQrTitle" : "ui.pickupPasses.orderTitle")
    : t(hasOrderPickups ? "ui.pickupPasses.pickupTitle" : "ui.booking.entryPass");
  // Two kinds of QR on one page are named apart so the customer picks the right one.
  const orderQrLabel = t(entryTickets.some((ticket) => ticket.ticketCode) ? "ui.pickupPasses.showPickupQr" : "ui.pickupPasses.showQr");
  const entryQrLabel = t(hasOrderQr ? "ui.pickupPasses.showEntryQr" : "ui.pickupPasses.showQr");

  // Render ONE single refresh action on the first visible pass group so the page
  // never repeats identical Refresh buttons that call the same handler.
  const firstGroup: "order" | "tickets" | "events" = hasOrderCard
    ? "order"
    : entryTickets.length > 0
      ? "tickets"
      : "events";

  const refreshAction = (heading: string) => (
    <button
      type="button"
      aria-label={`${t("ui.pickupPasses.refresh")} ${heading}`}
      onClick={() => void refresh()}
      disabled={loading}
      className="group inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-full bg-muted/80 px-3.5 text-xs font-medium text-muted-foreground transition-[background-color,color,transform] duration-150 ease-[cubic-bezier(0.2,0,0,1)] hover:bg-secondary hover:text-foreground active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:opacity-50 motion-reduce:transform-none sm:min-h-8 sm:px-3 dark:bg-secondary/70 dark:hover:bg-secondary"
    >
      <RefreshIcon
        size={13}
        aria-hidden="true"
        className={loading ? "animate-spin motion-reduce:animate-none" : "transition-transform duration-200 group-hover:rotate-45 motion-reduce:transform-none"}
      />
      <span>{t("ui.pickupPasses.refresh")}</span>
    </button>
  );

  return (
    <div className="space-y-4">
      {hasOrderCard && (
        <CustomerQrPassSection
          headingId="order-pickup-qr-heading"
          title={orderHeading}
          tone="retail"
          icon={<QrCodeIcon size={15} aria-hidden="true" />}
          action={refreshAction(orderHeading)}
        >
          {hasOrderQr && currentData.orderCode && (
            <div className="flex flex-col gap-3 border-b border-border/60 bg-primary/[0.025] px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-5 dark:bg-primary/[0.06]">
              <div className="min-w-0 [&>div]:mt-0">
                <PickupCodeCopy code={currentData.orderCode} />
              </div>
              <div className="w-full shrink-0 sm:w-auto">
                <EnlargeableQrCode
                  src={currentData.orderQr}
                  alt={t(orderTickets.length > 0 ? "ui.pickupPasses.orderQrTitle" : "ui.pickupPasses.orderQrAlt")}
                  passLabel={orderHeading}
                  label={orderQrLabel}
                />
              </div>
            </div>
          )}

          <div className="divide-y divide-border/60">
            {shopGroups.map((shop) => {
              const primaryName = shop.outletName || shop.vendorName;
              const showVendorSubtitle = Boolean(
                shop.vendorName
                && shop.outletName
                && shop.vendorName.trim().toLowerCase() !== shop.outletName.trim().toLowerCase(),
              );

              return (
                <article key={shop.key} className="px-4 py-3.5 sm:px-5 sm:py-4">
                  <div className="flex items-start gap-2">
                    <ShopIcon size={15} aria-hidden="true" className="mt-0.5 shrink-0 text-primary/80" />
                    <div className="min-w-0">
                      <h3 className="break-words text-sm font-semibold leading-snug text-foreground">
                        {primaryName}
                      </h3>
                      {showVendorSubtitle && (
                        <p className="text-xs text-muted-foreground">{shop.vendorName}</p>
                      )}
                    </div>
                  </div>

                  <div className="mt-2.5 space-y-2.5">
                    {shop.foodOrders.map((food) => {
                      const tone = foodStatusTone(food.status);
                      return (
                        <div key={`${food.outletId}-${food.mode}-${food.foodToken}`} className="space-y-1.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="inline-flex items-center rounded-full bg-secondary px-2.5 py-0.5 text-[11px] font-medium text-secondary-foreground">
                              {food.mode === "dine_in"
                                ? t("ui.checkout.foodModes.dine_in")
                                : t("ui.checkout.foodModes.takeaway")}
                            </span>
                            <span
                              role="status"
                              className={`inline-flex max-w-full items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${tone.pill}`}
                            >
                              <span className={`size-1.5 shrink-0 rounded-full ${tone.dot}`} aria-hidden="true" />
                              <span>{t(`ui.booking.foodOrderStatus.${food.status}`)}</span>
                            </span>
                          </div>
                          <ul className="space-y-1 text-sm text-foreground">
                            {food.items.map((item, index) => (
                              <li key={`${item.name}-${index}`} className="leading-snug">
                                <span className="font-medium tabular-nums">{item.quantity} ×</span>{" "}
                                <span>{item.name}</span>
                                {item.variant && (
                                  <span className="text-muted-foreground"> · {item.variant}</span>
                                )}
                              </li>
                            ))}
                          </ul>
                        </div>
                      );
                    })}

                    {shop.retailPickups.length > 0 && (
                      <ul
                        className={`space-y-2 ${shop.foodOrders.length > 0 ? "border-t border-border/50 pt-2.5" : ""}`}
                      >
                        {shop.retailPickups.map((retail) => {
                          const tone = retailStatusTone(retail.status);
                          const isRefundPaused = retail.status === "refund_paused";
                          return (
                            <li key={retail.orderItemId} className="space-y-1.5">
                              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                                <span className="min-w-0 text-sm leading-snug text-foreground">
                                  <span className="font-medium tabular-nums">{retail.quantity} ×</span>{" "}
                                  <span>{retail.name}</span>
                                  {retail.variant && (
                                    <span className="text-muted-foreground"> · {retail.variant}</span>
                                  )}
                                </span>
                                {!isRefundPaused && (
                                  <span
                                    role="status"
                                    className={`inline-flex max-w-full shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${tone.pill}`}
                                  >
                                    <span className={`size-1.5 shrink-0 rounded-full ${tone.dot}`} aria-hidden="true" />
                                    <span>{t(`ui.pickupPasses.status.${retail.status}`)}</span>
                                  </span>
                                )}
                              </div>
                              {isRefundPaused && (
                                <div
                                  role="status"
                                  className={`flex items-start gap-2 rounded-2xl px-3 py-2 text-xs leading-relaxed ${tone.pill}`}
                                >
                                  <span className={`mt-1.5 size-1.5 shrink-0 rounded-full ${tone.dot}`} aria-hidden="true" />
                                  <span>{t("ui.pickupPasses.status.refund_paused")}</span>
                                </div>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    )}

                    {shop.tickets.length > 0 && (
                      <ul className="space-y-2.5">
                        {shop.tickets.map((ticket) => {
                          const progress = ticket.policy && typeof ticket.entryLimit === "number" && typeof ticket.entriesUsed === "number"
                            ? ticketProgress(ticket.policy, ticket.entryLimit, ticket.entriesUsed)
                            : null;
                          const usedUp = Boolean(progress && progress.remaining === 0);
                          const tone = usedUp ? STATUS_PILL_TONES.done : ticket.ticketCode ? STATUS_PILL_TONES.waiting : STATUS_PILL_TONES.muted;
                          return (
                            <li key={ticket.bookingId} className="space-y-1.5">
                              <p className="flex items-start gap-1.5 text-sm leading-snug text-foreground">
                                <TicketIcon size={15} aria-hidden="true" className="mt-0.5 shrink-0 text-primary/80" />
                                <span className="min-w-0 break-words">{ticket.activityName}</span>
                              </p>
                              {ticket.slotLabel && (
                                <p className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-muted-foreground">
                                  <CalendarIcon size={13} className="shrink-0 text-primary" aria-hidden="true" />
                                  <span>{ticket.slotLabel}</span>
                                </p>
                              )}
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                <span role="status" className={`inline-flex max-w-full items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${tone.pill}`}>
                                  <span className={`size-1.5 shrink-0 rounded-full ${tone.dot}`} aria-hidden="true" />
                                  <span>
                                    {usedUp
                                      ? t("ui.booking.allEntriesUsed")
                                      : !ticket.ticketCode
                                        ? t("ui.booking.qrUnavailable")
                                        : progress
                                          ? t("ui.booking.entryProgress", { used: progress.used, total: progress.total, unit: t(`ui.booking.entryUnits.${progress.unit === "entry" ? "entry" : progress.unit === "visits" ? "visits" : "guests"}`) })
                                          : t("ui.booking.entryPass")}
                                  </span>
                                </span>
                                {!usedUp && ticket.ticketCode && ticket.policy === "multi_entry" && ticket.validUntil && (
                                  <span className="text-[11px] text-muted-foreground">
                                    {t("ui.booking.passExpires", { date: new Date(ticket.validUntil).toLocaleDateString(displayDateLocale(i18n?.language)) })}
                                  </span>
                                )}
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </CustomerQrPassSection>
      )}

      {entryTickets.length > 0 && (
        <CustomerQrPassSection
          headingId="entry-pass-heading"
          title={t("ui.booking.entryPass")}
          tone="ticket"
          icon={<TicketIcon size={15} aria-hidden="true" />}
          count={entryTickets.length}
          action={firstGroup === "tickets" ? refreshAction(t("ui.booking.entryPass")) : undefined}
        >
          {entryTickets.map((ticket) => {
            const ticketCode = ticket.status === "active" ? ticket.ticketCode ?? null : null;
            return (
              <CustomerQrPassCard
                key={ticket.bookingId}
                title={ticket.activityName}
                merchantLabel={ticket.vendorName ? t("ui.labels.providedBy", { vendor: ticket.vendorName }) : undefined}
                outletLabel={ticket.outletName ? `${t("ui.labels.outlet")}: ${ticket.outletName}` : undefined}
                qr={
                  <BookingQrCode
                    className="w-full sm:w-auto"
                    bookingId={ticket.bookingId}
                    orderId={orderId}
                    size={176}
                    passToken={ticket.passToken}
                    policy={ticket.policy}
                    entryLimit={ticket.entryLimit}
                    entriesUsed={ticket.entriesUsed}
                    validUntil={ticket.validUntil ?? undefined}
                    qrPayload={ticketCode?.replace(/-/g, "")}
                    passLabel={ticket.activityName}
                    label={entryQrLabel}
                    refreshManagedByParent
                  />
                }
              >
                {ticket.slotLabel && (
                  <p className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-muted-foreground">
                    <CalendarIcon size={13} className="shrink-0 text-primary" aria-hidden="true" />
                    <span>{ticket.slotLabel}</span>
                  </p>
                )}
                {ticketCode && (
                  <div className="[&>div]:mt-2.5">
                    <PickupCodeCopy code={ticketCode} />
                  </div>
                )}
              </CustomerQrPassCard>
            );
          })}
        </CustomerQrPassSection>
      )}

      {hasEvents && (
        <EventPickupQrCodes
          orderId={orderId}
          passes={currentData.eventPickups}
          onRefresh={() => void refresh()}
          parentRefreshing={loading}
          hideAction={firstGroup !== "events"}
        />
      )}
    </div>
  );
}
