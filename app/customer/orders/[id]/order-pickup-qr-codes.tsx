"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import { CalendarDays, CheckCircle2, Clock3, QrCode, RefreshCw, ShoppingBag, Ticket } from "lucide-react";
import { useTranslation } from "react-i18next";
import { CustomerQrPassCard } from "@/components/customer/customer-qr-pass-card";
import { BookingQrCode } from "@/components/customer/booking-qr-code";
import { CustomerQrPassSection } from "@/components/customer/customer-qr-pass-section";
import { EventPickupQrCodes } from "@/components/customer/event-pickup-qr-codes";
import { FoodOrderQrCodes } from "@/components/customer/food-order-qr-codes";
import { PickupCodeCopy } from "@/components/customer/pickup-code-copy";
import { EnlargeableQrCode } from "@/components/customer/enlargeable-qr-code";
import { useAuth } from "@/components/providers/auth";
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

export function OrderPickupQrCodes({ orderId, tickets: ticketPresentations = [] }: { orderId: string; tickets?: TicketPresentation[] }) {
  const { t } = useTranslation("customer");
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
    <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white px-5 py-4 text-sm text-muted-foreground dark:border-border dark:bg-card">
      <p>{t("ui.pickupPasses.loadError")}</p>
      <button
        type="button"
        onClick={() => void refresh()}
        className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-slate-200/90 bg-white px-3.5 text-xs font-medium text-foreground shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition hover:border-slate-300 hover:bg-slate-50 dark:border-border dark:bg-secondary/60"
      >
        <RefreshCw size={13} aria-hidden="true" />
        <span>{t("ui.pickupPasses.retry")}</span>
      </button>
    </div>
  );
  if (isLoading && !currentData) return (
    <div role="status" className="rounded-2xl border border-slate-200/80 bg-white px-5 py-4 text-sm text-muted-foreground dark:border-border dark:bg-card">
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
  const hasOrderQr = Boolean(currentData.orderCode && currentData.orderQr);
  if (!hasTickets && !hasFood && !hasEvents && !hasRetail) return null;

  // Render ONE single refresh action on the first visible pass group so the page
  // never repeats three identical Refresh buttons that call the same handler.
  const firstGroup: "order" | "tickets" | "food" | "events" | "retail" = hasOrderQr
    ? "order"
    : hasTickets
    ? "tickets"
    : hasFood
      ? "food"
      : hasEvents
        ? "events"
        : "retail";

  const refreshAction = (heading: string) => (
    <button
      type="button"
      aria-label={`${t("ui.pickupPasses.refresh")} ${heading}`}
      onClick={() => void refresh()}
      disabled={loading}
      className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-slate-200/90 bg-white px-3 text-xs font-medium text-foreground shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition hover:border-slate-300 hover:bg-slate-50 active:scale-[0.98] disabled:opacity-50 dark:border-border dark:bg-secondary/60 dark:hover:bg-secondary"
    >
      <RefreshCw size={13} aria-hidden="true" className={loading ? "animate-spin" : ""} />
      <span>{t("ui.pickupPasses.refresh")}</span>
    </button>
  );

  return (
    <div className="space-y-6">
      {hasOrderQr && currentData.orderCode && (
        <CustomerQrPassSection
          headingId="order-pickup-qr-heading"
          title={t("ui.pickupPasses.orderTitle")}
          tone="retail"
          icon={<QrCode size={16} aria-hidden="true" />}
          action={refreshAction(t("ui.pickupPasses.orderTitle"))}
        >
          <CustomerQrPassCard
            title={t("ui.pickupPasses.orderHint")}
            mobileStacked
            qr={<EnlargeableQrCode src={currentData.orderQr} alt={t("ui.pickupPasses.orderQrAlt")} />}
          >
            <PickupCodeCopy code={currentData.orderCode} />
          </CustomerQrPassCard>
        </CustomerQrPassSection>
      )}

      {hasTickets && (
        <CustomerQrPassSection
          headingId="entry-pass-heading"
          title={t("ui.booking.entryPass")}
          tone="ticket"
          icon={<Ticket size={16} aria-hidden="true" />}
          count={visibleTickets.length}
          action={firstGroup === "tickets" ? refreshAction(t("ui.booking.entryPass")) : undefined}
        >
          {visibleTickets.map((ticket) => {
            const ticketCode = ticket.status === "active" ? ticket.ticketCode ?? null : null;
            return (
              <CustomerQrPassCard
                key={ticket.bookingId}
                title={ticket.activityName}
                merchantLabel={ticket.vendorName ? t("ui.labels.providedBy", { vendor: ticket.vendorName }) : undefined}
                outletLabel={ticket.outletName ? `${t("ui.labels.outlet")}: ${ticket.outletName}` : undefined}
                mobileStacked
                qr={
                  <BookingQrCode
                    className="w-full"
                    bookingId={ticket.bookingId}
                    orderId={orderId}
                    size={176}
                    passToken={ticket.passToken}
                    policy={ticket.policy}
                    entryLimit={ticket.entryLimit}
                    entriesUsed={ticket.entriesUsed}
                    validUntil={ticket.validUntil ?? undefined}
                    qrPayload={ticketCode?.replace(/-/g, "")}
                    refreshManagedByParent
                  />
                }
              >
                {ticket.slotLabel && (
                  <p className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-muted-foreground">
                    <CalendarDays size={13} className="shrink-0 text-primary" aria-hidden="true" />
                    <span>{ticket.slotLabel}</span>
                  </p>
                )}
                {ticketCode && <PickupCodeCopy code={ticketCode} />}
              </CustomerQrPassCard>
            );
          })}
        </CustomerQrPassSection>
      )}

      {hasFood && (
        <FoodOrderQrCodes
          orderId={orderId}
          passes={currentData.foodOrders}
          onRefresh={() => void refresh()}
          parentRefreshing={loading}
          hideAction={firstGroup !== "food"}
          orderQrShown={hasOrderQr}
        />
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

      {hasRetail && (
        <CustomerQrPassSection
          headingId="retail-pickup-qr-heading"
          title={t("ui.pickupPasses.retailTitle")}
          tone="retail"
          icon={<ShoppingBag size={16} aria-hidden="true" />}
          count={currentData.retailPickups.length}
          action={firstGroup === "retail" ? refreshAction(t("ui.pickupPasses.retailTitle")) : undefined}
        >
          {currentData.retailPickups.map((pass) => {
            const collectible = pass.status === "pending" && Boolean(pass.retailToken && pass.retailCode);
            const usesOrderQr = pass.status === "pending" && Boolean(pass.orderPickup && hasOrderQr);
            const complete = pass.status === "collected" || pass.status === "legacy_completed";
            const statusTone = complete
              ? { dot: "bg-emerald-500", bg: "bg-emerald-50/90 dark:bg-emerald-950/40", text: "text-emerald-700 dark:text-emerald-300" }
              : collectible || usesOrderQr
                ? { dot: "bg-amber-500", bg: "bg-amber-50/90 dark:bg-amber-950/40", text: "text-amber-700 dark:text-amber-300" }
                : { dot: "bg-slate-400", bg: "bg-slate-100/90 dark:bg-muted", text: "text-muted-foreground" };

            return (
              <CustomerQrPassCard
                key={pass.orderItemId}
                title={pass.name}
                outletLabel={`${t("ui.labels.outlet")}: ${pass.outletName}`}
                mobileStacked
                qr={
                  collectible && pass.qr ? (
                    <EnlargeableQrCode src={pass.qr} alt={t("ui.pickupPasses.retailQrAlt", { product: pass.name })} />
                  ) : (
                    <div className="flex w-full flex-col items-center justify-center gap-1.5 py-6 text-center text-xs text-muted-foreground">
                      {complete
                        ? <CheckCircle2 size={18} aria-hidden="true" className="text-emerald-600 dark:text-emerald-400" />
                        : <Clock3 size={18} aria-hidden="true" className="text-muted-foreground" />}
                      <span className="max-w-[12ch] leading-snug">{t(usesOrderQr ? "ui.pickupPasses.useOrderQr" : "ui.pickupPasses.noActiveQr")}</span>
                    </div>
                  )
                }
              >
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
                  {pass.variant && <span className="font-medium text-foreground">{pass.variant}</span>}
                  {pass.variant && <span className="text-muted-foreground/40">·</span>}
                  <span className="text-muted-foreground">{t("ui.pickupPasses.quantity", { count: pass.quantity })}</span>
                </div>
                {collectible && pass.retailCode && <PickupCodeCopy code={pass.retailCode} />}
                <div
                  role="status"
                  className={`mt-4 inline-flex max-w-full items-center gap-2 rounded-full px-3 py-1 text-xs font-medium ${statusTone.bg} ${statusTone.text}`}
                >
                  <span className={`size-1.5 shrink-0 rounded-full ${statusTone.dot}`} aria-hidden="true" />
                  <span>{t(`ui.pickupPasses.status.${pass.status}`)}</span>
                </div>
              </CustomerQrPassCard>
            );
          })}
        </CustomerQrPassSection>
      )}
    </div>
  );
}
