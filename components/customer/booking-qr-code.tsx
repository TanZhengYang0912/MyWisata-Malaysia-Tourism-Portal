"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { displayDateLocale } from "@/lib/i18n/format";
import { CheckCircleIcon } from "@solar-icons/react/linear/check-circle";
import { QrCodeIcon } from "@solar-icons/react/linear/qr-code";
import { RefreshIcon } from "@solar-icons/react/linear/refresh";
import Image from "next/image";
import QRCode from "qrcode";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { buildTicketPassQrPayload } from "@/lib/customer/booking-qr";
import { getCustomerPassQrOptions } from "@/lib/customer/pass-qr-options";
import { ticketProgress } from "@/lib/customer/ticket-progress";

interface BookingQrCodeProps {
  bookingId: string;
  orderId?: string;
  size?: number;
  passToken?: string;
  policy?: "single_entry" | "multi_entry" | "group_entry";
  entryLimit?: number;
  entriesUsed?: number;
  validUntil?: string;
  qrPayload?: string;
  refreshManagedByParent?: boolean;
  passLabel?: string;
  /** Visible button text when a page has more than one kind of QR. */
  label?: string;
  className?: string;
}

export function BookingQrCode({
  bookingId,
  orderId,
  size = 144,
  passToken,
  policy,
  entryLimit,
  entriesUsed,
  validUntil,
  qrPayload,
  refreshManagedByParent = false,
  passLabel,
  label,
  className,
}: BookingQrCodeProps) {
  const { t, i18n } = useTranslation("customer");
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [error, setError] = useState(false);
  const [refreshedPass, setRefreshedPass] = useState<{
    bookingId: string;
    sourceToken?: string;
    sourceEntriesUsed?: number;
    sourceValidUntil?: string;
    token: string;
    ticketCode: string | null;
    entriesUsed: number;
    validUntil: string | undefined;
  }>();
  const [refreshing, setRefreshing] = useState(Boolean(orderId && !refreshManagedByParent && !qrPayload));
  const [qrDialogOpen, setQrDialogOpen] = useState(false);
  const [enlargedQr, setEnlargedQr] = useState<{ payload: string; dataUrl: string }>();
  const [enlargedQrError, setEnlargedQrError] = useState<string>();
  const currentRefreshedPass = refreshedPass?.bookingId === bookingId
    && refreshedPass.sourceToken === passToken
    && refreshedPass.sourceEntriesUsed === entriesUsed
    && refreshedPass.sourceValidUntil === validUntil
    ? refreshedPass
    : undefined;
  const liveToken = currentRefreshedPass?.token ?? passToken;
  const liveEntriesUsed = currentRefreshedPass?.entriesUsed ?? entriesUsed;
  const liveValidUntil = currentRefreshedPass?.validUntil ?? validUntil;
  const qrOrigin = typeof window === "undefined" ? undefined : window.location.origin;
  const currentQrPayload = qrPayload ?? buildTicketPassQrPayload({
    bookingId,
    orderId,
    ticketCode: currentRefreshedPass?.ticketCode,
    passToken: liveToken,
    origin: qrOrigin,
  });

  const refreshPass = useCallback(async () => {
    if (!orderId || refreshManagedByParent) return;
    setRefreshing(true);
    try {
      const response = await fetch(`/api/customer/orders/${encodeURIComponent(orderId)}/qr-passes`, { cache: "no-store" });
      const payload = await response.json() as { data?: { tickets?: Array<{ bookingId: string; passToken: string; ticketCode: string | null; entriesUsed: number; validUntil: string | null }> } };
      const ticket = response.ok ? payload.data?.tickets?.find((item) => item.bookingId === bookingId) : undefined;
      if (!ticket) return;
      setRefreshedPass({
        bookingId,
        sourceToken: passToken,
        sourceEntriesUsed: entriesUsed,
        sourceValidUntil: validUntil,
        token: ticket.passToken,
        ticketCode: ticket.ticketCode,
        entriesUsed: ticket.entriesUsed,
        validUntil: ticket.validUntil ?? undefined,
      });
    } catch {
      // Keep the server-rendered pass usable while the refresh endpoint is unavailable.
    } finally {
      setRefreshing(false);
    }
  }, [bookingId, entriesUsed, orderId, passToken, refreshManagedByParent, validUntil]);

  useEffect(() => {
    if (!orderId || refreshManagedByParent) return;
    let active = true;
    const refresh = async () => {
      if (!active) return;
      await refreshPass();
    };
    const onVisibility = () => { if (document.visibilityState === "visible") void refresh(); };
    void refresh();
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      active = false;
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [entriesUsed, orderId, passToken, refreshManagedByParent, refreshPass, validUntil]);

  useEffect(() => {
    if (!bookingId || !canvasRef.current || !currentQrPayload) return;
    const canvas = canvasRef.current;
    let active = true;
    setError(false);
    void QRCode.toCanvas(
      canvas,
      currentQrPayload,
      getCustomerPassQrOptions(size),
    ).catch(() => {
      if (active) setError(true);
    });
    return () => {
      active = false;
    };
  }, [bookingId, currentQrPayload, size]);

  useEffect(() => {
    if (!qrDialogOpen || !bookingId || !currentQrPayload) return;
    let active = true;
    void QRCode.toDataURL(
      currentQrPayload,
      getCustomerPassQrOptions(320),
    ).then((dataUrl) => {
      if (active) setEnlargedQr({ payload: currentQrPayload, dataUrl });
    }).catch(() => {
      if (active) setEnlargedQrError(currentQrPayload);
    });
    return () => {
      active = false;
    };
  }, [bookingId, currentQrPayload, qrDialogOpen]);

  if (error) {
    return (
      <div
        role="status"
        className="inline-flex items-center self-start rounded-full bg-destructive/10 px-3 py-1.5 text-xs font-medium text-destructive sm:self-end"
      >
        {t("ui.booking.qrUnavailable")}
      </div>
    );
  }

  const progress = typeof policy === "string" && typeof entryLimit === "number" && typeof liveEntriesUsed === "number"
    ? ticketProgress(policy, entryLimit, liveEntriesUsed)
    : null;
  const isFullyRedeemed = Boolean(progress && progress.remaining === 0);
  const entryUnitLabel = progress?.unit === "entry"
    ? t("ui.booking.entryUnits.entry")
    : progress?.unit === "visits"
    ? t("ui.booking.entryUnits.visits")
    : t("ui.booking.entryUnits.guests");
  const currentEnlargedQr = currentQrPayload && enlargedQr?.payload === currentQrPayload ? enlargedQr.dataUrl : undefined;
  const currentEnlargedQrError = Boolean(currentQrPayload && enlargedQrError === currentQrPayload);
  const showQrLabel = label ?? t("ui.pickupPasses.showQr");
  const buttonTargetLabel = passLabel ?? t("ui.booking.entryPass");

  return (
    <Dialog open={qrDialogOpen} onOpenChange={setQrDialogOpen}>
      <div className={`flex min-w-0 flex-col items-stretch gap-2 sm:items-end ${className ?? ""}`}>
        {currentQrPayload ? (
          <>
            <canvas ref={canvasRef} aria-hidden="true" className="hidden print:block max-w-full rounded-xl bg-white shadow-sm" />
            <DialogTrigger asChild>
              <button
                type="button"
                aria-label={`${showQrLabel}: ${buttonTargetLabel}`}
                aria-haspopup="dialog"
                onClick={() => {
                  setEnlargedQr(undefined);
                  setEnlargedQrError(undefined);
                }}
                className="group inline-flex min-h-11 w-full shrink-0 cursor-pointer items-center justify-center gap-2 rounded-full bg-primary px-5 py-2 text-xs font-semibold text-primary-foreground transition-[background-color,box-shadow,transform] duration-150 ease-[cubic-bezier(0.2,0,0,1)] hover:bg-primary/90 hover:shadow-[0_6px_16px_-6px_rgba(1,0,102,0.45)] active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card motion-reduce:transform-none sm:min-h-9 sm:w-auto dark:shadow-none print:hidden"
              >
                <QrCodeIcon
                  size={16}
                  aria-hidden="true"
                  className="shrink-0 transition-transform duration-150 ease-[cubic-bezier(0.2,0,0,1)] group-hover:scale-105 motion-reduce:transform-none"
                />
                <span>{showQrLabel}</span>
              </button>
            </DialogTrigger>
          </>
        ) : isFullyRedeemed ? (
          <div
            role="status"
            className="inline-flex items-center gap-1.5 self-start rounded-full bg-emerald-500/12 px-3 py-1 text-xs font-medium text-emerald-700 sm:self-end dark:bg-emerald-500/15 dark:text-emerald-300"
          >
            <CheckCircleIcon size={15} aria-hidden="true" className="shrink-0" />
            <span>{t("ui.booking.allEntriesUsed")}</span>
          </div>
        ) : (
          <span
            role="status"
            className="inline-flex items-center self-start rounded-full bg-muted px-3 py-1 text-xs font-medium text-muted-foreground sm:self-end"
          >
            {refreshing ? t("ui.booking.qrPreparing") : t("ui.booking.qrUnavailable")}
          </span>
        )}
        {progress && (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 sm:justify-end">
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${isFullyRedeemed
                ? "bg-emerald-500/12 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
                : "bg-primary/[0.08] text-primary dark:bg-primary/20 dark:text-secondary-foreground"}`}
            >
              {t("ui.booking.entryProgress", { used: progress.used, total: progress.total, unit: entryUnitLabel })}
            </span>
            <span className="text-[11px] text-muted-foreground">
              {t("ui.booking.entriesRemaining", { count: progress.remaining })}
            </span>
            {policy === "multi_entry" && liveValidUntil && (
              <span className="text-[11px] text-muted-foreground">
                {t("ui.booking.passExpires", { date: new Date(liveValidUntil).toLocaleDateString(displayDateLocale(i18n?.language)) })}
              </span>
            )}
          </div>
        )}
        {orderId && !refreshManagedByParent && !isFullyRedeemed && (
          <button
            type="button"
            onClick={() => void refreshPass()}
            disabled={refreshing}
            className="group inline-flex min-h-11 cursor-pointer items-center justify-center gap-1.5 self-start rounded-full bg-muted/80 px-3.5 text-xs font-medium text-muted-foreground transition-[background-color,color,transform] duration-150 ease-[cubic-bezier(0.2,0,0,1)] hover:bg-secondary hover:text-foreground active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:opacity-50 motion-reduce:transform-none sm:min-h-8 sm:self-end sm:px-3 dark:bg-secondary/70 dark:hover:bg-secondary print:hidden"
          >
            <RefreshIcon
              size={13}
              aria-hidden="true"
              className={refreshing ? "animate-spin motion-reduce:animate-none" : "transition-transform duration-200 group-hover:rotate-45 motion-reduce:transform-none"}
            />
            <span>{t("ui.booking.refreshPass")}</span>
          </button>
        )}
      </div>
      <DialogContent className="max-w-sm rounded-3xl border-border bg-card p-6 motion-reduce:animate-none sm:!max-w-sm">
        <DialogHeader className="pr-8 text-center sm:text-center">
          <DialogTitle className="text-base font-semibold text-foreground">{t("ui.booking.qrCodeLabel")}</DialogTitle>
          <DialogDescription className="sr-only">{t("ui.booking.qrEnlargeDescription")}</DialogDescription>
        </DialogHeader>
        <div className="flex min-h-72 flex-col items-center justify-center gap-4">
          {currentEnlargedQr
            ? <Image unoptimized src={currentEnlargedQr} width={320} height={320} alt={t("ui.booking.qrCodeLabel")} className="h-auto w-full max-w-80 rounded-2xl bg-white p-3 shadow-sm ring-1 ring-black/5" />
            : currentEnlargedQrError
            ? <p role="status" className="text-sm text-destructive">{t("ui.booking.qrUnavailable")}</p>
            : <span role="status" className="text-sm text-muted-foreground">{t("ui.booking.qrCodeLabel")}</span>}
          {progress && (
            <div className="flex flex-col items-center gap-1 text-center">
              <span className="rounded-full bg-primary/[0.08] px-3 py-1 text-sm font-semibold text-primary dark:bg-primary/20 dark:text-secondary-foreground">
                {t("ui.booking.entryProgress", { used: progress.used, total: progress.total, unit: entryUnitLabel })}
              </span>
              <span className="text-xs text-muted-foreground">
                {t("ui.booking.entriesRemaining", { count: progress.remaining })}
              </span>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
