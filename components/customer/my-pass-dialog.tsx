"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Image from "next/image";
import Link from "next/link";
import { useTranslation } from "react-i18next";
import QRCode from "qrcode";
import { AlertCircle, Check, Copy, QrCode, RefreshCw, ShieldCheck, Ticket } from "lucide-react";

import CenteredDetailModal from "@/components/ui/centered-detail-modal";
import { getCustomerPassQrOptions } from "@/lib/customer/pass-qr-options";
import type {
  CustomerPassItemKind,
  CustomerPassOverviewItem,
  CustomerPassOverviewSummary,
} from "@/lib/customer/customer-pass-aggregator";
import { requestErrorMessage } from "@/lib/request-error-message";

interface MyPassPayload {
  passToken: string;
  expiresAt: string;
  ttlSeconds: number;
  customerName: string;
  summary: CustomerPassOverviewSummary;
  items: CustomerPassOverviewItem[];
}

interface LoadedPassState extends MyPassPayload {
  qrDataUrl: string;
}

interface MyPassTriggerProps {
  isSignedIn?: boolean;
  onRequireSignIn?: () => void;
  className?: string;
  underMaintenance?: boolean;
}

interface MyPassDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  qrUnderMaintenance?: boolean;
}

// The universal QR is paused: one scan let the vendor pick across several
// orders, so customers collect with each order's own QR for now. Flip to false
// to bring it back (both the entry points and the QR view).
export const MY_PASS_QR_UNDER_MAINTENANCE = true;

const AUTO_REFRESH_INTERVAL_MS = 60_000;
const VISIBLE_REFRESH_THRESHOLD_MS = 30_000;

export function MyPassTrigger({
  isSignedIn = true,
  onRequireSignIn,
  className,
  underMaintenance = MY_PASS_QR_UNDER_MAINTENANCE,
}: MyPassTriggerProps) {
  const { t } = useTranslation("customer");
  const [open, setOpen] = useState(false);
  if (underMaintenance) return null;
  const dialogOpen = isSignedIn && open;

  function handleClick() {
    if (!isSignedIn) {
      onRequireSignIn?.();
      return;
    }
    setOpen(true);
  }

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        className={
          className ??
          "inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border border-primary/20 bg-white px-4 text-xs font-semibold text-primary shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition hover:border-primary/35 hover:bg-primary/[0.04] active:scale-[0.98] dark:border-primary/30 dark:bg-secondary/60 dark:text-foreground dark:hover:bg-secondary"
        }
      >
        <QrCode size={14} aria-hidden="true" />
        <span>{t("ui.myPass.openButton")}</span>
      </button>
      {dialogOpen && <MyPassDialog open={dialogOpen} onOpenChange={setOpen} />}
    </>
  );
}

async function requestMyPass(signal: AbortSignal, loadFailedMessage: string): Promise<LoadedPassState> {
  const response = await fetch("/api/customer/my-pass", {
    cache: "no-store",
    signal,
  });
  const body = (await response.json().catch(() => null)) as {
    data?: MyPassPayload;
    error?: { message?: string };
  } | null;
  if (!response.ok || !body?.data) {
    const message = response.status >= 500 ? loadFailedMessage : (body?.error?.message ?? loadFailedMessage);
    throw new Error(message);
  }
  const qrDataUrl = body.data.items.length > 0
    ? await QRCode.toDataURL(body.data.passToken, getCustomerPassQrOptions(512))
    : "";
  return { ...body.data, qrDataUrl };
}

export function MyPassDialog({ open, onOpenChange, qrUnderMaintenance = MY_PASS_QR_UNDER_MAINTENANCE }: MyPassDialogProps) {
  const { t } = useTranslation("customer");
  const [passData, setPassData] = useState<LoadedPassState | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string>("");
  const [copied, setCopied] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const requestIdRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const expiresAtMsRef = useRef(0);
  const hasActiveItemsRef = useRef(false);

  const handleClose = useCallback(() => {
    onOpenChange(false);
  }, [onOpenChange]);

  async function handleManualRefresh() {
    const requestId = ++requestIdRef.current;
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setRefreshing(true);
    if (!isExpired) setError("");
    try {
      const next = await requestMyPass(controller.signal, t("ui.myPass.loadFailed"));
      if (requestId !== requestIdRef.current || controller.signal.aborted) return;
      expiresAtMsRef.current = new Date(next.expiresAt).getTime();
      hasActiveItemsRef.current = next.items.length > 0;
      setPassData(next);
      setError("");
      setNowMs(Date.now());
    } catch (err) {
      if (controller.signal.aborted || requestId !== requestIdRef.current) return;
      setError(requestErrorMessage(err, t("ui.myPass.loadFailed")));
    } finally {
      if (requestId === requestIdRef.current) {
        setRefreshing(false);
      }
    }
  }

  useEffect(() => {
    if (!open) return;

    const loadFailedMessage = t("ui.myPass.loadFailed");

    async function syncPass() {
      const requestId = ++requestIdRef.current;
      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      try {
        const next = await requestMyPass(controller.signal, loadFailedMessage);
        if (requestId !== requestIdRef.current || controller.signal.aborted) return;
        expiresAtMsRef.current = new Date(next.expiresAt).getTime();
        hasActiveItemsRef.current = next.items.length > 0;
        setPassData(next);
        setError("");
        setNowMs(Date.now());
      } catch (err) {
        if (controller.signal.aborted || requestId !== requestIdRef.current) return;
        setError(requestErrorMessage(err, loadFailedMessage));
      } finally {
        if (requestId === requestIdRef.current) {
          setRefreshing(false);
        }
      }
    }

    void syncPass();

    const refreshInterval = window.setInterval(() => {
      if (document.visibilityState === "visible" && hasActiveItemsRef.current) {
        void syncPass();
      }
    }, AUTO_REFRESH_INTERVAL_MS);

    const tickInterval = window.setInterval(() => {
      if (hasActiveItemsRef.current) {
        setNowMs(Date.now());
      }
    }, 1000);

    function handleVisibilityChange() {
      if (document.visibilityState !== "visible") return;
      const currentNow = Date.now();
      setNowMs(currentNow);
      if (
        !hasActiveItemsRef.current ||
        !expiresAtMsRef.current ||
        expiresAtMsRef.current - currentNow <= VISIBLE_REFRESH_THRESHOLD_MS
      ) {
        void syncPass();
      }
    }

    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      abortControllerRef.current?.abort();
      window.clearInterval(refreshInterval);
      window.clearInterval(tickInterval);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [open, t]);

  if (!open) return null;

  const isLoading = refreshing || (!passData && !error);
  const isInitialError = !passData && Boolean(error) && !refreshing;
  const hasActiveItems = Boolean(passData && passData.items.length > 0);
  const isEmptyPass = Boolean(passData && passData.items.length === 0);
  const expiresAtMs = passData ? new Date(passData.expiresAt).getTime() : 0;
  const secondsLeft = expiresAtMs ? Math.max(0, Math.ceil((expiresAtMs - nowMs) / 1000)) : 0;
  const isExpired = hasActiveItems && secondsLeft === 0;
  const isExpiredRefreshFailed = isExpired && Boolean(error);

  async function copyPassToken() {
    if (!passData?.passToken || isExpired) return;
    try {
      await navigator.clipboard.writeText(passData.passToken);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard permission errors
    }
  }

  function formatKindLabel(kind: CustomerPassItemKind): string {
    switch (kind) {
      case "ticket":
        return t("ui.myPass.kinds.ticket");
      case "food_order":
        return t("ui.myPass.kinds.foodOrder");
      case "retail_pickup":
        return t("ui.myPass.kinds.retailPickup");
      case "event_pickup":
        return t("ui.myPass.kinds.eventPickup");
      case "voucher":
        return t("ui.myPass.kinds.voucher");
    }
  }

  function formatBadgeText(item: CustomerPassOverviewItem): string | null {
    if (!item.badgeText) return null;
    if (item.kind === "food_order") {
      if (item.badgeText === "dine_in") return t("ui.myPass.foodModes.dineIn");
      if (item.badgeText === "takeaway") return t("ui.myPass.foodModes.takeaway");
    }
    return item.badgeText;
  }

  if (typeof document === "undefined") return null;

  return createPortal(
    <CenteredDetailModal
      eyebrow={t("ui.myPass.eyebrow")}
      title={t("ui.myPass.title")}
      subtitle={t("ui.myPass.subtitle")}
      closeLabel={t("ui.myPass.close")}
      onClose={handleClose}
      className="max-sm:fixed max-sm:inset-x-0 max-sm:bottom-0 max-sm:top-auto max-sm:max-h-[92dvh] max-sm:max-w-none max-sm:rounded-b-none max-sm:rounded-t-3xl max-sm:px-4 max-sm:pt-4 max-sm:pb-[calc(1rem+env(safe-area-inset-bottom))] sm:max-w-lg sm:rounded-3xl"
      overlayClassName="z-[60] max-sm:items-end max-sm:p-0"
    >
      <div className="mt-4 space-y-5">
        {error && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200"
          >
            <span>{error}</span>
            <button
              type="button"
              onClick={() => void handleManualRefresh()}
              disabled={isLoading}
              className="font-semibold underline underline-offset-2"
            >
              {t("ui.myPass.retry")}
            </button>
          </div>
        )}

        {isEmptyPass ? (
          <div className="flex flex-col items-center rounded-2xl border border-border bg-secondary/40 px-6 py-8 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/[0.08] text-primary dark:bg-primary/20 dark:text-foreground">
              <Ticket size={22} aria-hidden="true" />
            </div>
            <p className="mt-3.5 text-sm font-bold text-foreground">
              {t("ui.myPass.emptyTitle")}
            </p>
            <p className="mt-1.5 max-w-xs text-xs leading-relaxed text-muted-foreground">
              {t("ui.myPass.emptyState")}
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
              <Link
                href="/customer"
                onClick={handleClose}
                className="inline-flex min-h-9 items-center rounded-full bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground transition hover:bg-primary/90"
              >
                {t("ui.actions.continueExploring")}
              </Link>
              <Link
                href="/customer/orders"
                onClick={handleClose}
                className="inline-flex min-h-9 items-center rounded-full border border-border bg-card px-4 py-2 text-xs font-semibold text-foreground transition hover:bg-secondary"
              >
                {t("ui.myPass.viewAllOrders")}
              </Link>
              <button
                type="button"
                onClick={() => void handleManualRefresh()}
                disabled={isLoading}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-border bg-card px-3.5 py-2 text-xs font-semibold text-muted-foreground transition hover:bg-secondary hover:text-foreground disabled:opacity-50"
              >
                <RefreshCw size={13} className={isLoading ? "animate-spin" : ""} aria-hidden="true" />
                <span>{t("ui.myPass.refresh")}</span>
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* QR Pass Section */}
            <div className="flex flex-col items-center rounded-2xl bg-secondary/45 px-5 py-6 text-center">
              {passData?.customerName && (
                <p className="text-sm font-bold text-foreground">{passData.customerName}</p>
              )}

              <div className={`relative mt-3 flex h-56 w-56 items-center justify-center overflow-hidden rounded-2xl border border-border p-3 shadow-xs ${passData?.qrDataUrl && !qrUnderMaintenance ? "bg-white" : "bg-card"}`}>
                {qrUnderMaintenance ? (
                  <div role="status" className="flex flex-col items-center gap-2 px-4 text-center text-xs text-muted-foreground">
                    <QrCode size={22} className="text-muted-foreground/70" aria-hidden="true" />
                    <span className="font-semibold text-foreground/80">{t("ui.myPass.maintenanceTitle")}</span>
                    <span>{t("ui.myPass.maintenanceBody")}</span>
                  </div>
                ) : passData?.qrDataUrl ? (
                  <>
                    <Image
                      src={passData.qrDataUrl}
                      alt={t("ui.myPass.qrAlt")}
                      width={224}
                      height={224}
                      unoptimized
                      className={`h-full w-full object-contain transition ${isExpired ? "scale-95 opacity-20 blur-xs" : ""}`}
                    />
                    {isExpired && (
                      <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-white/90 p-4 text-center">
                        <p className="text-xs font-semibold text-slate-900">
                          {isExpiredRefreshFailed ? t("ui.myPass.qrUnavailable") : t("ui.myPass.expired")}
                        </p>
                        <button
                          type="button"
                          onClick={() => void handleManualRefresh()}
                          disabled={isLoading}
                          className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-primary px-3.5 py-1.5 text-xs font-semibold text-primary-foreground transition hover:bg-primary/90 disabled:opacity-50"
                        >
                          <RefreshCw size={13} className={isLoading ? "animate-spin" : ""} aria-hidden="true" />
                          <span>{t("ui.myPass.refresh")}</span>
                        </button>
                      </div>
                    )}
                  </>
                ) : isInitialError ? (
                  <div className="flex flex-col items-center gap-2 px-4 text-center text-xs text-muted-foreground">
                    <AlertCircle size={22} className="text-red-500/80 dark:text-red-300" aria-hidden="true" />
                    <span className="font-medium text-foreground/80">{t("ui.myPass.qrUnavailable")}</span>
                  </div>
                ) : (
                  <div className="flex flex-col items-center gap-2 text-xs text-muted-foreground">
                    <RefreshCw size={20} className="animate-spin text-primary" aria-hidden="true" />
                    <span>{t("ui.myPass.generating")}</span>
                  </div>
                )}
              </div>

              {!qrUnderMaintenance && hasActiveItems && !isExpiredRefreshFailed && (
                <div className="mt-3 flex flex-wrap items-center justify-center gap-2 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1 font-medium text-primary">
                    <ShieldCheck size={14} aria-hidden="true" />
                    {secondsLeft > 0
                      ? t("ui.myPass.expiresIn", { seconds: secondsLeft })
                      : t("ui.myPass.expired")}
                  </span>
                </div>
              )}

              {!qrUnderMaintenance && <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleManualRefresh()}
                  disabled={isLoading}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-border bg-card px-4 py-2 text-xs font-semibold text-foreground transition hover:bg-secondary disabled:opacity-50"
                >
                  <RefreshCw size={14} className={isLoading ? "animate-spin" : ""} aria-hidden="true" />
                  <span>{t("ui.myPass.refresh")}</span>
                </button>

                <button
                  type="button"
                  onClick={() => void copyPassToken()}
                  disabled={!passData?.passToken || isExpired}
                  aria-live="polite"
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-border bg-card px-4 py-2 text-xs font-semibold text-primary transition hover:bg-secondary disabled:opacity-50"
                >
                  {copied ? (
                    <>
                      <Check size={14} className="text-emerald-600 dark:text-emerald-300" aria-hidden="true" />
                      <span className="text-emerald-600 dark:text-emerald-300">{t("ui.myPass.copiedCode")}</span>
                    </>
                  ) : (
                    <>
                      <Copy size={14} aria-hidden="true" />
                      <span>{t("ui.myPass.copyCode")}</span>
                    </>
                  )}
                </button>
              </div>}
            </div>

            {/* Active Items Overview */}
            <div>
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                  {passData
                    ? t("ui.myPass.readyItemsHeading", { count: passData.summary.total })
                    : t("ui.myPass.readyItemsHeadingPending")}
                </h3>
                <Link
                  href="/customer/orders"
                  onClick={handleClose}
                  className="text-xs font-semibold text-primary underline-offset-4 hover:underline"
                >
                  {t("ui.myPass.viewAllOrders")}
                </Link>
              </div>

              {!passData && isLoading ? (
                <p className="mt-3 text-sm text-muted-foreground">{t("ui.myPass.loadingItems")}</p>
              ) : isInitialError ? (
                <div className="mt-2.5 flex items-center gap-3 rounded-2xl border border-border bg-card px-4 py-3.5 text-sm text-muted-foreground">
                  <AlertCircle size={18} className="shrink-0 text-red-500/80 dark:text-red-300" aria-hidden="true" />
                  <span>{t("ui.myPass.itemsLoadFailed")}</span>
                </div>
              ) : passData && passData.items.length > 0 ? (
                <ul className="mt-2.5 max-h-56 divide-y divide-border overflow-y-auto rounded-2xl border border-border bg-card">
                  {passData.items.map((item) => {
                    const badge = formatBadgeText(item);
                    return (
                      <li key={item.key} className="flex items-start justify-between gap-3 px-3.5 py-2.5">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-bold text-primary">
                              {formatKindLabel(item.kind)}
                            </span>
                            {badge && (
                              <span className="truncate text-[11px] font-semibold text-muted-foreground">
                                {badge}
                              </span>
                            )}
                          </div>
                          <p className="mt-1 truncate text-sm font-semibold text-foreground">{item.title}</p>
                          <p className="truncate text-xs text-muted-foreground">
                            {item.vendorName}
                            {item.subtitle && item.subtitle !== item.vendorName ? ` · ${item.subtitle}` : ""}
                          </p>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              ) : null}
            </div>
          </>
        )}
      </div>
    </CenteredDetailModal>,
    document.body,
  );
}
