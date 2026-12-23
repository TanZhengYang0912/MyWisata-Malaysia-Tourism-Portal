"use client";

import { useTranslation } from "react-i18next";
import { useEffect, useState } from "react";
import Link from "next/link";
import { BackLink } from "@/components/shared/back-link";
import { ArrowLeft, CalendarDays, Clock3, MapPin, Printer, ReceiptText, Users } from "lucide-react";
import { useParams } from "next/navigation";
import { getBookingForUser, getBookingsForOrder } from "@/backend/domains/commerce";
import { getDiscoveryOutletsByIds } from "@/backend/domains/catalogue";
import { useAuth } from "@/components/providers/auth";
import { CustomerQrPassCard } from "@/components/customer/customer-qr-pass-card";
import { BookingQrCode } from "@/components/customer/booking-qr-code";
import { pendingRefundStatus, type PublicRefundStatus, RefundRequestDialog } from "@/components/customer/refund-request-dialog";
import { EmptyState } from "@/components/shared/empty-state";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { CustomerPageShell, CustomerPageTitle } from "@/components/customer/customer-page-shell";
import type { Booking, Outlet } from "@/backend/core/types";
import { hasDifferentBookingTime } from "@/lib/customer/booking-details";
import { formatBookingDate, formatBookingTime } from "@/lib/customer/itinerary-calendar";
import { formatStayRange } from "@/lib/customer/booking-view";

export default function CustomerBookingDetailsPage() {
  const { t: tCustomer } = useTranslation("customer");
  const params = useParams<{ id: string }>();
  const { currentUser } = useAuth();
  const [booking, setBooking] = useState<Booking | null | undefined>(undefined);
  const [outlets, setOutlets] = useState<Outlet[]>([]);
  const [showFullReceipt, setShowFullReceipt] = useState(false);
  const [refundModalOpen, setRefundModalOpen] = useState(false);
  const [refundDialogError, setRefundDialogError] = useState<string | null>(null);
  const [refundMessage, setRefundMessage] = useState<string | null>(null);
  const [requestingRefund, setRequestingRefund] = useState(false);
  const [refundStatus, setRefundStatus] = useState<PublicRefundStatus | null | undefined>(undefined);
  const [orderTotal, setOrderTotal] = useState<number | null>(null);

  const userId = currentUser?.id;
  useEffect(() => {
    if (!userId || !params.id) return;
    let active = true;
    void getBookingForUser(userId, params.id).then(async (nextBooking) => {
      // Without its outlet the booking still opens, with the generic outlet label.
      const nextOutlets = nextBooking && active ? await getDiscoveryOutletsByIds([nextBooking.outletId]).catch(() => []) : [];
      if (!active) return;
      setBooking(nextBooking ?? null);
      setOutlets(nextOutlets);
      setShowFullReceipt(false);
      setRefundStatus(undefined);
      setRefundMessage(null);
      if (!nextBooking) return;
      const payload = await fetch(`/api/customer/orders/${nextBooking.orderId}`, { cache: "no-store" })
        .then((response) => response.ok ? response.json() : null)
        .catch(() => null) as { data?: {
          order?: { total: number };
          bookings?: Booking[];
          bookingsUnavailable?: boolean;
          refundStatus?: PublicRefundStatus | null;
        } } | null;
      if (!active) return;
      setOrderTotal(typeof payload?.data?.order?.total === "number" ? payload.data.order.total : null);
      setRefundStatus(payload?.data?.refundStatus ?? null);
      const bookings = payload?.data?.bookings && !payload.data.bookingsUnavailable
        ? payload.data.bookings
        : await getBookingsForOrder(nextBooking.orderId).catch(() => []);
      if (active) setShowFullReceipt(hasDifferentBookingTime(nextBooking.id, bookings));
    }).catch(() => {
      if (active) setBooking(null);
    });
    return () => {
      active = false;
    };
  }, [userId, params.id]);

  async function requestRefund(reason: string, reasonCode?: string) {
    if (!booking || requestingRefund) return;
    setRequestingRefund(true);
    setRefundDialogError(null);
    setRefundMessage(null);
    try {
      const response = await fetch(`/api/orders/${booking.orderId}/refund`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reason: reason.trim(),
          ...(reasonCode ? { reasonCode } : {}),
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        data?: { amount?: number | string; created_at?: string };
        error?: { message?: string };
      };
      if (response.ok) {
        setRefundModalOpen(false);
        setRefundDialogError(null);
        setRefundStatus(pendingRefundStatus(payload?.data, orderTotal ?? 0));
        setRefundMessage(tCustomer("ui.orders.refundSubmitted"));
      } else {
        setRefundDialogError(payload.error?.message ?? tCustomer("ui.orders.refundError"));
      }
    } catch {
      setRefundDialogError(tCustomer("ui.orders.refundError"));
    } finally {
      setRequestingRefund(false);
    }
  }

  if (booking === undefined) {
    return <main className="min-h-full bg-background"><CustomerPageShell wide className="py-16 text-sm text-muted-foreground sm:py-16">{tCustomer("ui.states.loadingYourBooking")}</CustomerPageShell></main>;
  }

  if (booking === null) {
    return <main className="min-h-full bg-background"><CustomerPageShell wide className="py-16 sm:py-16"><EmptyState title={tCustomer("ui.booking.notFound")} description={tCustomer("ui.booking.unavailable")} /></CustomerPageShell></main>;
  }

  const bookingOutlet = outlets.find((outlet) => outlet.id === booking.outletId);
  const outletName = bookingOutlet?.name ?? tCustomer("ui.labels.mylawatanOutlet");
  const canRequestRefund =
    booking.status === "confirmed" &&
    refundStatus !== undefined &&
    (orderTotal === null || orderTotal > 0) &&
    !["pending", "approved", "processed"].includes(refundStatus?.status ?? "");

  return (
    <main className="min-h-full bg-background">
      <CustomerPageShell wide className="pb-0 sm:pb-0">
        <BackLink fallbackHref="/customer/activity?tab=itinerary" className="inline-flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm font-semibold text-primary transition hover:bg-secondary focus:outline-none focus:ring-2 focus:ring-primary/30">
          <ArrowLeft size={16} aria-hidden="true" /> {tCustomer("actions.back", { ns: "common" })}
        </BackLink>
      </CustomerPageShell>

      <CustomerPageTitle
        eyebrow={tCustomer("strictMigration.bookingReceipt.eyebrow")}
        title={booking.activityName}
        description={tCustomer("strictMigration.bookingReceipt.description")}
        icon={<CalendarDays size={14} />}
        actions={<StatusBadge status={booking.status} />}
        className="mb-6"
      />

      <CustomerPageShell wide className="pt-0 sm:pt-0">
        <section className="mt-7 overflow-hidden rounded-3xl border border-border bg-card shadow-[0_12px_32px_rgba(1,0,102,0.06)]" aria-labelledby="booking-summary-heading">
          <div className="flex items-center justify-between gap-3 border-b border-border bg-secondary/45 px-4 py-3.5 sm:px-7 sm:py-4">
            <h2 id="booking-summary-heading" className="text-sm font-bold uppercase tracking-[0.14em] text-primary">{tCustomer("ui.booking.details")}</h2>
            <Button type="button" variant="outline" size="sm" className="h-8 px-3.5 text-xs font-semibold print:hidden" onClick={() => window.print()}><Printer size={14} aria-hidden="true" /> {tCustomer("ui.actions.printReceipt")}</Button>
          </div>
          <dl className="grid gap-x-4 gap-y-4 p-4 min-[380px]:grid-cols-2 sm:gap-x-6 sm:gap-y-5 sm:p-7">
            <div className="min-w-0 rounded-xl bg-secondary/50 p-3 sm:p-4">
              <dt className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.1em] text-muted-foreground"><CalendarDays size={14} className="shrink-0 text-primary" /> {tCustomer("ui.labels.date")}</dt>
              <dd className="mt-1.5 break-words text-sm font-bold text-foreground">{booking.slotStartsAt && (booking.nights ?? 1) > 1 ? `${formatStayRange(booking.slotStartsAt, booking.nights!)} · ${tCustomer("ui.property.nightsSummary", { count: booking.nights })}` : formatBookingDate(booking.slotStartsAt)}</dd>
            </div>
            <div className="min-w-0 rounded-xl bg-secondary/50 p-3 sm:p-4">
              <dt className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.1em] text-muted-foreground"><Clock3 size={14} className="shrink-0 text-primary" /> {tCustomer("ui.labels.time")}</dt>
              <dd className="mt-1.5 break-words text-sm font-bold text-foreground">{formatBookingTime(booking.slotStartsAt)}</dd>
            </div>
            <div className="min-w-0 rounded-xl bg-secondary/50 p-3 sm:p-4">
              <dt className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.1em] text-muted-foreground"><MapPin size={14} className="shrink-0 text-primary" /> {tCustomer("ui.labels.location")}</dt>
              <dd className="mt-1.5 break-words text-sm font-bold text-foreground">{outletName}</dd>
            </div>
            <div className="min-w-0 rounded-xl bg-secondary/50 p-3 sm:p-4">
              <dt className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.1em] text-muted-foreground"><Users size={14} className="shrink-0 text-primary" /> {tCustomer("ui.labels.guests")}</dt>
              <dd className="mt-1.5 break-words text-sm font-bold text-foreground">{tCustomer("strictMigration.bookingReceipt.guests", { count: booking.qty })}</dd>
            </div>
          </dl>
        </section>

        <section className="mt-5 overflow-hidden rounded-3xl border border-border bg-card shadow-[0_12px_32px_rgba(1,0,102,0.06)]" aria-label={tCustomer("ui.booking.entryPass")}>
          <CustomerQrPassCard
            title={tCustomer("ui.booking.entryPass")}
            mobileStacked
            merchantLabel={bookingOutlet?.vendorName
              ? tCustomer("ui.labels.providedBy", { vendor: bookingOutlet.vendorName })
              : undefined}
            outletLabel={`${tCustomer("ui.labels.outlet")}: ${outletName}`}
            qr={
              <BookingQrCode
                className="w-full"
                bookingId={booking.id}
                orderId={booking.orderId}
                size={144}
                passToken={booking.passToken}
                policy={booking.policy}
                entryLimit={booking.entryLimit}
                entriesUsed={booking.entriesUsed}
                validUntil={booking.validUntil}
              />
            }
          >
            <p className="text-sm leading-relaxed text-muted-foreground">{tCustomer("ui.booking.scanAtOutlet")}</p>
            <p className="mt-3 inline-flex max-w-full items-center rounded-lg bg-secondary/70 px-2.5 py-1 font-mono text-xs font-medium text-primary break-all">
              {tCustomer("strictMigration.bookingReceipt.reference", { reference: booking.id })}
            </p>
          </CustomerQrPassCard>
        </section>

        {(canRequestRefund || showFullReceipt) && (
          <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-end print:hidden">
            {canRequestRefund && <Button type="button" variant="outline" className="w-full gap-2 sm:w-auto" disabled={requestingRefund} onClick={() => { setRefundMessage(null); setRefundDialogError(null); setRefundModalOpen(true); }}>{requestingRefund ? tCustomer("ui.actions.submitting") : tCustomer("ui.actions.requestRefund")}</Button>}
            {showFullReceipt && <Button asChild variant="outline" className="w-full gap-2 sm:w-auto"><Link href={`/customer/orders/${booking.orderId}`}><ReceiptText size={16} /> {tCustomer("strictMigration.bookingReceipt.viewFullReceipt")}</Link></Button>}
          </div>
        )}
        {refundMessage && <p className="mt-3 text-center text-xs font-semibold text-primary">{refundMessage}</p>}
      </CustomerPageShell>
      <RefundRequestDialog
        open={refundModalOpen}
        summary={`${booking.activityName} · ${formatBookingDate(booking.slotStartsAt)}`}
        items={[{ qty: booking.qty, label: `${booking.activityName} · ${outletName}` }]}
        submitting={requestingRefund}
        error={refundDialogError}
        onCancel={() => {
          setRefundDialogError(null);
          setRefundModalOpen(false);
        }}
        onConfirm={(reason, reasonCode) => void requestRefund(reason, reasonCode)}
      />
    </main>
  );
}
