"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { BrowserMultiFormatReader, type IScannerControls } from "@zxing/browser";
import { BarcodeFormat, DecodeHintType } from "@zxing/library";
import { CameraIcon } from "@solar-icons/react/linear/camera";
import { CheckCircleIcon } from "@solar-icons/react/linear/check-circle";
import { ClipboardCheckIcon } from "@solar-icons/react/linear/clipboard-check";
import { ClockCircleIcon } from "@solar-icons/react/linear/clock-circle";
import { KeyboardIcon } from "@solar-icons/react/linear/keyboard";
import { MaximizeSquareIcon } from "@solar-icons/react/linear/maximize-square";
import { MinimizeSquareIcon } from "@solar-icons/react/linear/minimize-square";
import { QrCodeIcon } from "@solar-icons/react/linear/qr-code";
import { RefreshIcon } from "@solar-icons/react/linear/refresh";
import { ShieldWarningIcon } from "@solar-icons/react/linear/shield-warning";
import { StarsMinimalisticIcon } from "@solar-icons/react/linear/stars-minimalistic";
import { StopIcon } from "@solar-icons/react/bold/stop";
import { TagIcon } from "@solar-icons/react/linear/tag";
import { TicketCheckIcon } from "@solar-icons/react/linear/ticket-check";
import { TicketIcon } from "@solar-icons/react/linear/ticket";
import { UserIcon } from "@solar-icons/react/linear/user";
import { VolumeCrossIcon } from "@solar-icons/react/linear/volume-cross";
import { VolumeLoudIcon as VolumeLoudBoldIcon } from "@solar-icons/react/bold/volume-loud";
import { useTranslation } from "react-i18next";
import { EMPTY_REDEMPTION_STATION_STATS, mapRedemptionStationStats, type RedemptionStationStats, type RedemptionApiStats } from "@/lib/vendor/redemption-station-stats";
import { resolveScannerDomains, type ScannerCapabilities, type ScannerDomain } from "@/lib/vendor/scanner-capabilities";
import { VendorPageHeader } from "@/components/vendor/vendor-page-header";
import {
  UnderlineSectionTabs,
  UnderlineSectionTabsContent,
  UnderlineSectionTabsList,
} from "@/components/vendor/vendor-primitives";
import { VendorMobileRecordCard } from "@/components/vendor/mobile-record-card";

type OutletOption = { id: string; name: string };
type CameraFacingMode = "user" | "environment";
type ResolvedScan =
  | { kind: "ticket"; bookingId: string; passToken: string | null; outletId: string; outletName: string; vendorName: string; status: string; productName: string; quantity: number; pass: { policy?: string; entry_limit?: number; entries_used?: number; remaining?: number; status?: string; valid_until?: string | null } | null }
  | { kind: "food_order"; orderId: string; foodToken: string; outletId: string; outletName: string; vendorName: string; mode: "dine_in" | "takeaway"; items: { id: string; name: string; variant: string | null; quantity: number }[] }
  | { kind: "retail_pickup"; orderId: string; orderItemId: string; retailToken: string; vendorId: string; outletId: string; vendorName: string; outletName: string; status: string; name: string; variant: string | null; quantity: number }
  | { kind: "voucher"; claimId: string; voucherId: string; outletId: string; code: string; name: string; voucherType: string; discountValue: number; validUntil: string | null; redemptionMode: string; vendorName: string; outletName: string }
  | { kind: "event_pickup"; orderId: string; eventToken: string; vendorName: string; pickupDate: string; items: { id: string; name: string; variant: string | null; quantity: number }[] };

interface RecentScanItem {
  id: string;
  kind: "voucher" | "ticket" | "event_pickup" | "retail_pickup" | "food_order";
  redeemedAt: string;
  outlet: { id: string | null; name: string };
  item: { code?: string; name: string; details: string; discountValue?: number };
  customer: { name: string; email: string };
}

interface RedemptionScannerProps {
  vendorId: string;
  outlets: OutletOption[];
  capabilities?: ScannerCapabilities;
}

function playBeep(success = true) {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.type = "sine";
    osc.frequency.setValueAtTime(success ? 880 : 320, ctx.currentTime);
    if (success) {
      gain.gain.setValueAtTime(0.12, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.15);
      osc.start(ctx.currentTime);
      osc.stop(ctx.currentTime + 0.15);
    } else {
      gain.gain.setValueAtTime(0.18, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.28);
      osc.start(ctx.currentTime);
      osc.stop(ctx.currentTime + 0.28);
    }
  } catch {
    // Ignore audio context errors gracefully
  }
}

function formatScanTime(isoString: string) {
  try {
    const d = new Date(isoString);
    return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  } catch {
    return isoString;
  }
}

export function RedemptionScanner({ vendorId, outlets, capabilities }: RedemptionScannerProps) {
  const { t } = useTranslation("vendor");
  const videoRef = useRef<HTMLVideoElement>(null);
  const controlsRef = useRef<IScannerControls | null>(null);
  const [outletId, setOutletId] = useState(outlets.length === 1 ? outlets[0]?.id ?? "" : "");
  const [eventContext, setEventContext] = useState<{ locationId: string; pickupDate: string; locationName: string } | null>(null);
  const [isScannerContextReady, setIsScannerContextReady] = useState(false);
  const [cameraOn, setCameraOn] = useState(false);
  const [cameraFacingMode, setCameraFacingMode] = useState<CameraFacingMode>("environment");
  const [manualValue, setManualValue] = useState("");
  const [result, setResult] = useState<ResolvedScan | null>(null);
  const [scanError, setScanError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [entriesToAdmit, setEntriesToAdmit] = useState(1);

  // Layout & Productivity States
  const [activeTab, setActiveTab] = useState<"scanner" | "manual" | "history">("scanner");
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [loadingStats, setLoadingStats] = useState(false);
  const [stats, setStats] = useState<RedemptionStationStats>(EMPTY_REDEMPTION_STATION_STATS);
  const [statsFailed, setStatsFailed] = useState(false);
  const [recentLogs, setRecentLogs] = useState<RecentScanItem[]>([]);

  useEffect(() => {
    if (!outletId && outlets.length === 1 && outlets[0]?.id) {
      // Only a single authorized outlet is unambiguous enough to select automatically.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setOutletId(outlets[0].id);
    }
  }, [outletId, outlets]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const locationId = params.get("locationId") ?? "";
    const pickupDate = params.get("date") ?? "";
    if (params.get("mode") === "event-pickup" && /^[0-9a-f-]{36}$/i.test(locationId) && /^\d{4}-\d{2}-\d{2}$/.test(pickupDate)) {
      // The signed QR is checked against these reservation-derived values by both APIs.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setEventContext({ locationId, pickupDate, locationName: params.get("locationName") || t("ui.scanner.eventLocation", "Event location") });
    }
    setIsScannerContextReady(true);
  }, [t]);

  const loadStationData = useCallback(async () => {
    if (!vendorId || !isScannerContextReady) return;
    setLoadingStats(true);
    try {
      const params = new URLSearchParams({ pageSize: "8" });
      if (eventContext) params.set("kind", "event_pickup");
      else if (outletId) params.set("outletId", outletId);
      const response = await fetch(`/api/vendors/${vendorId}/redemptions?${params.toString()}`, { cache: "no-store" });
      const payload = await response.json() as { data?: { stats?: RedemptionApiStats; items?: RecentScanItem[] } };
      if (!response.ok || !payload.data) throw new Error("redemption_stats_unavailable");
      setStats(mapRedemptionStationStats(payload.data.stats));
      setRecentLogs(payload.data.items ?? []);
      setStatsFailed(false);
    } catch {
      // Keep the last figures but say they may be stale instead of failing silently.
      setStatsFailed(true);
    } finally {
      setLoadingStats(false);
    }
  }, [eventContext, isScannerContextReady, outletId, vendorId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadStationData();
  }, [loadStationData]);

  useEffect(() => {
    function handleFsChange() {
      setIsFullscreen(Boolean(document.fullscreenElement));
    }
    document.addEventListener("fullscreenchange", handleFsChange);
    return () => document.removeEventListener("fullscreenchange", handleFsChange);
  }, []);

  function toggleFullscreen() {
    if (!document.fullscreenElement) {
      void document.documentElement.requestFullscreen().catch(() => {});
      setIsFullscreen(true);
    } else {
      void document.exitFullscreen().catch(() => {});
      setIsFullscreen(false);
    }
  }

  const resolve = useCallback(async (rawValue: string) => {
    setBusy(true);
    setResult(null);
    setScanError("");
    setMessage("");
    try {
      const response = await fetch(`/api/vendors/${vendorId}/scanner/resolve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rawValue,
          ...(outletId ? { outletId } : {}),
          ...(eventContext ? { eventLocationId: eventContext.locationId, pickupDate: eventContext.pickupDate } : {}),
        }),
      });
      const payload = await response.json() as { data?: ResolvedScan; error?: { code?: string; message?: string } };
      if (payload.error?.code === "FOOD_ORDER_FULFILLED") void loadStationData();
      if (!response.ok || !payload.data) throw new Error(payload.error?.message ?? t("ui.scanner.invalidCode"));
      setResult(payload.data);
      if (soundEnabled) playBeep(true);
      if (payload.data.kind === "ticket") {
        setEntriesToAdmit(Math.min(1, Math.max(1, payload.data.pass?.remaining ?? (payload.data.pass?.entry_limit ?? payload.data.quantity) - (payload.data.pass?.entries_used ?? 0))));
      }
    } catch (error) {
      if (soundEnabled) playBeep(false);
      setScanError(error instanceof Error ? error.message : t("ui.scanner.resolveFailed"));
    } finally {
      setBusy(false);
    }
  }, [eventContext, loadStationData, outletId, soundEnabled, t, vendorId]);

  useEffect(() => {
    const videoElement = videoRef.current;
    if (!cameraOn || !videoElement) return;
    let cancelled = false;
    const hints = new Map<DecodeHintType, unknown>();
    hints.set(DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.QR_CODE, BarcodeFormat.CODE_128]);
    const reader = new BrowserMultiFormatReader(hints);

    async function startCamera() {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error(t("ui.scanner.cameraUnsupported"));
      try {
        controlsRef.current = await reader.decodeFromConstraints(
          { video: { facingMode: { ideal: cameraFacingMode } }, audio: false },
          videoElement ?? undefined,
          (decoded) => {
            if (cancelled || !decoded || result) return;
            cancelled = true;
            controlsRef.current?.stop();
            setManualValue(decoded.getText());
            setCameraOn(false);
            void resolve(decoded.getText());
          },
        );
      } catch (error) {
        if (!cancelled) {
          setScanError(error instanceof Error ? error.message : t("ui.scanner.cameraFailed"));
          setCameraOn(false);
        }
      }
    }

    void startCamera();
    return () => {
      cancelled = true;
      controlsRef.current?.stop();
      controlsRef.current = null;
      BrowserMultiFormatReader.releaseAllStreams();
    };
  }, [cameraFacingMode, cameraOn, resolve, result, t]);

  async function confirm() {
    if (!result || (!outletId && result.kind !== "event_pickup")) return;
    setBusy(true);
    setScanError("");
    try {
      let successMessage = "";
      if (result.kind === "ticket") {
        const entriesAdmitted = result.pass?.policy === 'group_entry' ? entriesToAdmit : 1;
        const response = await fetch(`/api/vendors/${vendorId}/bookings/${result.bookingId}/checkin`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ passToken: result.passToken, entriesAdmitted }),
        });
        const payload = await response.json() as { data?: { pass?: { entries_used?: number; entry_limit?: number; remaining?: number } }; error?: { message?: string } };
        if (!response.ok) throw new Error(payload.error?.message ?? t("ui.scanner.commitFailed"));
        const progress = payload.data?.pass;
        successMessage = progress
          ? t("ui.scanner.ticketAcceptedCount", { used: progress.entries_used ?? 0, total: progress.entry_limit ?? 1, remaining: progress.remaining ?? 0 })
          : t("ui.scanner.ticketAccepted");
      } else if (result.kind === "event_pickup") {
        if (!eventContext) throw new Error(t("ui.scanner.eventContextRequired", "Open this scanner from a reservation at the selected event location and date."));
        const pickupContext = eventContext;
        const response = await fetch(`/api/vendors/${vendorId}/scanner/fulfil-event-pickup`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ eventToken: result.eventToken, eventLocationId: pickupContext.locationId, pickupDate: pickupContext.pickupDate }),
        });
        const payload = await response.json() as { error?: { message?: string } };
        if (!response.ok) throw new Error(payload.error?.message ?? t("ui.scanner.commitFailed"));
        successMessage = t("ui.scanner.eventPickupCollected");
      } else if (result.kind === "food_order") {
        const response = await fetch("/api/vendors/" + vendorId + "/scanner/fulfil-food-order", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ foodToken: result.foodToken, outletId }),
        });
        const payload = await response.json() as { data?: { mode?: "dine_in" | "takeaway"; status?: "checked_in" | "fulfilled" }; error?: { message?: string } };
        if (!response.ok) throw new Error(payload.error?.message ?? t("ui.scanner.commitFailed"));
        const items = result.items.map((item) => `${item.quantity} × ${item.name}${item.variant ? ` · ${item.variant}` : ""}`).join(", ");
        successMessage = payload.data?.status === "checked_in"
          ? t("ui.scanner.foodDineInCheckedInWithItems", { items })
          : t("ui.scanner.foodOrderFulfilledWithItems", { items });
      } else if (result.kind === "retail_pickup") {
        const response = await fetch(`/api/vendors/${vendorId}/scanner/fulfil-retail-pickup`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ retailToken: result.retailToken, outletId }),
        });
        const payload = await response.json() as { error?: { message?: string } };
        if (!response.ok) throw new Error(payload.error?.message ?? t("ui.scanner.commitFailed"));
        successMessage = t("ui.scanner.retailPickupCollected", { quantity: result.quantity });
      } else {
        const response = await fetch(`/api/vendors/${vendorId}/scanner/redeem-voucher`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token: manualValue || "", outletId }),
        });
        const payload = await response.json() as { error?: { message?: string } };
        if (!response.ok) throw new Error(payload.error?.message ?? t("ui.scanner.commitFailed"));
        successMessage = t("ui.scanner.voucherRedeemed");
      }
      if (soundEnabled) playBeep(true);
      setMessage(successMessage);
      setResult(null);
      setManualValue("");
      void loadStationData();
    } catch (error) {
      if (soundEnabled) playBeep(false);
      setScanError(error instanceof Error ? error.message : t("ui.scanner.commitFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function resolveManual() {
    const value = manualValue.trim();
    if (value) await resolve(value);
  }

  const assignedOutlet = outlets.find((o) => o.id === outletId);
  const visibleScannerDomains = resolveScannerDomains({
    businessTypes: capabilities?.businessTypes,
    productCategorySlugs: outletId
      ? capabilities?.productCategorySlugsByOutlet?.[outletId]
      : Object.values(capabilities?.productCategorySlugsByOutlet ?? {}).flat(),
    productTypes: outletId
      ? capabilities?.productTypesByOutlet?.[outletId]
      : Object.values(capabilities?.productTypesByOutlet ?? {}).flat(),
  });
  const ticketRemaining = result?.kind === "ticket"
    ? result.pass?.remaining ?? Math.max(0, (result.pass?.entry_limit ?? result.quantity) - (result.pass?.entries_used ?? 0))
    : null;

  return (
    <div className="space-y-4 sm:space-y-5">
      <VendorPageHeader
        title={t("ui.scanner.title")}
        actions={
        <div className="flex flex-nowrap items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={() => setSoundEnabled((prev) => !prev)}
            aria-label={soundEnabled ? t("ui.scanner.soundOn", "Sound on") : t("ui.scanner.soundOff", "Sound muted")}
            title={soundEnabled ? t("ui.scanner.soundOn", "Sound on") : t("ui.scanner.soundOff", "Sound muted")}
            className={`group inline-flex size-9 cursor-pointer items-center justify-center rounded-full border p-0 text-sm font-semibold shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-[background-color,border-color,color,box-shadow,transform] duration-150 ease-[cubic-bezier(0.2,0,0,1)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.97] motion-reduce:transform-none dark:shadow-none sm:h-10 sm:w-auto sm:gap-2 sm:px-4 ${
              soundEnabled
                ? "border-primary/30 bg-card text-primary hover:bg-muted dark:border-primary/40 dark:bg-secondary"
                : "border-input bg-card text-muted-foreground hover:border-border hover:bg-muted hover:text-foreground dark:border-border dark:bg-secondary"
            }`}
          >
            {soundEnabled ? <VolumeLoudBoldIcon size={16} aria-hidden="true" /> : <VolumeCrossIcon size={16} aria-hidden="true" />}
            <span className="hidden sm:inline">{soundEnabled ? t("ui.scanner.soundOn", "Sound On") : t("ui.scanner.soundOff", "Muted")}</span>
          </button>
          <button
            type="button"
            onClick={toggleFullscreen}
            aria-label={isFullscreen ? t("ui.scanner.exitFullscreen", "Exit") : t("ui.scanner.fullscreen", "Fullscreen")}
            title={isFullscreen ? t("ui.scanner.exitFullscreen", "Exit") : t("ui.scanner.fullscreen", "Fullscreen")}
            className="group inline-flex size-9 cursor-pointer items-center justify-center rounded-full border border-input bg-card p-0 text-sm font-semibold text-foreground shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-[background-color,border-color,color,box-shadow,transform] duration-150 ease-[cubic-bezier(0.2,0,0,1)] hover:border-border hover:bg-muted hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.97] motion-reduce:transform-none dark:border-border dark:bg-secondary dark:shadow-none sm:h-10 sm:w-auto sm:gap-2 sm:px-4"
          >
            {isFullscreen ? <MinimizeSquareIcon size={16} aria-hidden="true" /> : <MaximizeSquareIcon size={16} aria-hidden="true" />}
            <span className="hidden sm:inline">{isFullscreen ? t("ui.scanner.exitFullscreen", "Exit") : t("ui.scanner.fullscreen", "Fullscreen")}</span>
          </button>
          <button
            type="button"
            onClick={() => void loadStationData()}
            disabled={loadingStats}
            aria-label={t("actions.refresh", "Refresh")}
            title={t("actions.refresh", "Refresh")}
            className="group inline-flex size-9 cursor-pointer items-center justify-center rounded-full border border-input bg-card p-0 text-sm font-semibold text-foreground shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-[background-color,border-color,color,box-shadow,transform] duration-150 ease-[cubic-bezier(0.2,0,0,1)] hover:border-border hover:bg-muted hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.97] motion-reduce:transform-none disabled:pointer-events-none disabled:opacity-50 dark:border-border dark:bg-secondary dark:shadow-none sm:h-10 sm:w-auto sm:gap-2 sm:px-4"
          >
            <RefreshIcon size={15} className={loadingStats ? "animate-spin" : "transition-transform duration-150 ease-[cubic-bezier(0.2,0,0,1)] group-hover:scale-110 motion-reduce:transform-none"} aria-hidden="true" />
            <span className="hidden sm:inline">{t("actions.refresh", "Refresh")}</span>
          </button>
        </div>
        }
      />

      {/* Counters are scoped to this station: the selected outlet, or the event location in pickup mode. */}
      {statsFailed && (
        <p role="status" className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100">
          {t("ui.scanner.statsFailed")}
          <button type="button" onClick={() => void loadStationData()} className="font-semibold underline underline-offset-2">{t("actions.refresh", "Refresh")}</button>
        </p>
      )}
      {/*
        Two scopes, two groups: "Today" counts every scan at this station today;
        the type counters are all-time totals. They used to sit in one row of
        identical cards, which made the time scope unreadable. The station name
        lives in the outlet control in the toolbar below.
      */}
      <section
        aria-label={t("ui.scanner.countersLabel")}
        aria-busy={loadingStats}
        data-scanner-counters
        className="flex flex-col gap-3 rounded-2xl border border-border bg-card px-4 py-3.5 shadow-none sm:flex-row sm:items-center sm:gap-6 sm:px-5"
      >
        <div className="flex items-baseline gap-2 sm:block">
          <p className="text-xs font-semibold text-muted-foreground">{t("ui.scanner.scopeToday")}</p>
          <p className="text-2xl font-bold leading-tight tabular-nums text-foreground">
            {stats.todayScans}
            <span className="ml-1.5 text-sm font-medium text-muted-foreground">{t("ui.scanner.scansUnit", { count: stats.todayScans })}</span>
          </p>
        </div>
        <div aria-hidden="true" className="hidden h-10 w-px bg-[#F1F3F7] dark:bg-border sm:block" />
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold text-muted-foreground">{t("ui.scanner.scopeAllTime")}</p>
          <dl className="mt-1 grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:flex sm:flex-wrap">
            {(eventContext
              ? [{ key: "eventPickups", label: t("ui.scanner.eventPickups"), value: stats.eventPickups }]
              : ([
                { key: "tickets" as ScannerDomain, label: t("ui.scanner.ticketsAdmitted"), value: stats.ticketAdmissions },
                { key: "vouchers" as ScannerDomain, label: t("ui.scanner.vouchersUsed"), value: stats.voucherRedemptions },
                { key: "retail" as ScannerDomain, label: t("ui.redemptions.retailPickups"), value: stats.retailPickups },
                { key: "food" as ScannerDomain, label: t("ui.scanner.foodOrders"), value: stats.foodOrders },
              ]).filter((counter) => visibleScannerDomains.includes(counter.key))).map((counter) => (
              <div key={counter.key} className="flex min-w-0 items-baseline justify-between gap-2 sm:justify-start">
                <dt className="truncate text-muted-foreground">{counter.label}</dt>
                {/* null = the server does not report this counter yet; never shown as 0. */}
                <dd className="font-semibold tabular-nums text-foreground" title={counter.value === null && !loadingStats ? t("ui.scanner.counterPending") : undefined}>
                  {counter.value ?? "—"}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      {/* 3. Unified Workstation Card (Integrated Underline Tabs + Outlet Selector + Body) */}
      <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-none">
        <UnderlineSectionTabs<"scanner" | "manual" | "history"> value={activeTab} onValueChange={setActiveTab}>
        <div className="flex flex-col gap-3 border-b border-border px-4 pt-2 sm:px-6 md:flex-row md:items-center md:justify-between">
          <UnderlineSectionTabsList<"scanner" | "manual" | "history">
            ariaLabel={t("ui.scanner.title")}
            borderless
            options={[
              { value: "scanner", label: t("ui.scanner.cameraTab", "Live Camera") },
              { value: "manual", label: t("ui.scanner.manualTab", "Barcode Gun / Manual") },
              { value: "history", label: t("ui.scanner.historyTab", "Recent Scans"), count: recentLogs.length > 0 ? recentLogs.length : undefined },
            ]}
          />

          {/* Outlet Switcher (event-only vendors have none) */}
          <div className="pb-3 md:pb-2">
            {eventContext ? (
              <div className="inline-flex items-center gap-2 whitespace-nowrap rounded-full border border-primary/15 bg-primary/5 px-3 py-1 text-xs font-semibold text-primary" data-event-scan-context>
                <span>{eventContext.locationName}</span>
                <span aria-hidden="true" className="text-primary/40">·</span>
                <time dateTime={eventContext.pickupDate}>{eventContext.pickupDate}</time>
              </div>
            ) : outlets.length === 0 ? (
              <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                <span>{t("ui.scanner.eventPickupsOnly")}</span>
                <Link href="/vendor/event-orders" className="font-semibold text-primary underline-offset-4 hover:underline">{t("ui.scanner.openReservations", "Open reservations")}</Link>
              </div>
            ) : outlets.length > 1 ? (
              <label className="flex items-center gap-2 text-xs font-semibold text-muted-foreground">
                <span>{t("common:format.label", { text: t("ui.scanner.outlet") })}</span>
                <select
                  value={outletId}
                  onChange={(event) => {
                    setOutletId(event.target.value);
                    setResult(null);
                    setScanError("");
                  }}
                  className="h-9 rounded-xl border border-input bg-card px-2.5 text-xs font-medium text-foreground outline-none focus:border-primary dark:border-border"
                  disabled={cameraOn || busy}
                >
                  <option value="" disabled>{t("ui.scanner.selectOutlet", "Select an outlet")}</option>
                  {outlets.map((outlet) => (
                    <option key={outlet.id} value={outlet.id}>
                      {outlet.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                <span>{t("common:format.label", { text: t("ui.scanner.outlet") })}</span>
                <span className="font-semibold text-foreground">
                  {assignedOutlet?.name || t("ui.scanner.assignedOutlet", "Assigned outlet")}
                </span>
              </div>
            )}
          </div>
        </div>

        <div className="p-4 sm:p-6">
        {(["scanner", "manual"] as const).map((mode) => (
          <UnderlineSectionTabsContent key={mode} value={mode} className="vp-panel-enter space-y-4 sm:space-y-6">
            <div className="grid gap-4 sm:gap-6 lg:grid-cols-[minmax(0,1.2fr)_minmax(340px,0.8fr)]">
              {/* Left Column: Viewfinder or Dedicated Gun Input */}
              {mode === "scanner" ? (
                <div className="rounded-2xl bg-slate-950 p-3.5 text-white ring-1 ring-white/10 shadow-inner sm:p-5">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-white/85">
                      <CameraIcon size={14} className="text-accent" aria-hidden="true" />
                      <span>{t("ui.scanner.supportsQrAndBarcode")}</span>
                    </span>
                    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${cameraOn ? "bg-emerald-500/20 text-emerald-200" : "bg-white/10 text-white/70"}`}>
                      <span className={`size-1.5 rounded-full ${cameraOn ? "bg-emerald-400 animate-pulse" : "bg-white/40"}`} aria-hidden="true" />
                      {cameraOn ? t("ui.scanner.stationActive", "Ready to scan") : t("ui.scanner.cameraOff")}
                    </span>
                  </div>

                  <div className="relative h-[260px] w-full overflow-hidden rounded-2xl bg-black sm:h-[330px]">
                    <video
                      ref={videoRef}
                      muted
                      playsInline
                      className="h-full w-full object-cover"
                      aria-label={t("ui.scanner.cameraPreview")}
                    />
                    <div className="pointer-events-none absolute inset-[10%] flex flex-col items-center justify-center gap-2 rounded-2xl shadow-[0_0_0_999px_rgba(2,6,23,0.45)] sm:inset-[14%]">
                      <span className="absolute left-0 top-0 h-7 w-7 rounded-tl-xl border-l-[3px] border-t-[3px] border-accent drop-shadow-[0_1px_4px_rgba(0,0,0,0.75)]" aria-hidden="true" />
                      <span className="absolute right-0 top-0 h-7 w-7 rounded-tr-xl border-r-[3px] border-t-[3px] border-accent drop-shadow-[0_1px_4px_rgba(0,0,0,0.75)]" aria-hidden="true" />
                      <span className="absolute bottom-0 left-0 h-7 w-7 rounded-bl-xl border-b-[3px] border-l-[3px] border-accent drop-shadow-[0_1px_4px_rgba(0,0,0,0.75)]" aria-hidden="true" />
                      <span className="absolute bottom-0 right-0 h-7 w-7 rounded-br-xl border-b-[3px] border-r-[3px] border-accent drop-shadow-[0_1px_4px_rgba(0,0,0,0.75)]" aria-hidden="true" />
                      {cameraOn && (
                        <div className="absolute inset-x-3 top-1/2 h-0.5 -translate-y-1/2 animate-pulse rounded-full bg-accent shadow-[0_0_12px_var(--accent)]" />
                      )}
                      {!cameraOn && <TicketCheckIcon size={32} className="shrink-0 text-accent" aria-hidden="true" />}
                      {!cameraOn && <p className="max-w-full px-4 text-center text-xs leading-snug text-white/80 sm:text-sm">{t("ui.scanner.cameraPrompt")}</p>}
                    </div>
                  </div>

                  <div className="mt-4 flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setScanError("");
                        setMessage("");
                        setCameraOn((current) => !current);
                      }}
                      disabled={busy || (!outletId && !eventContext)}
                      className="inline-flex min-h-11 flex-1 cursor-pointer items-center justify-center gap-2 rounded-full bg-accent px-5 py-2.5 text-sm font-bold text-accent-foreground transition-[background-color,box-shadow,transform,filter] duration-150 ease-[cubic-bezier(0.2,0,0,1)] hover:brightness-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent active:scale-[0.97] motion-reduce:transform-none disabled:pointer-events-none disabled:opacity-50"
                    >
                      {cameraOn ? (
                        <>
                          <StopIcon size={15} aria-hidden="true" /> {t("ui.scanner.stopCamera")}
                        </>
                      ) : (
                        <>
                          <CameraIcon size={16} aria-hidden="true" /> {t("ui.scanner.openCamera")}
                        </>
                      )}
                    </button>
                    {cameraOn && (
                      <button
                        type="button"
                        onClick={() => {
                          setScanError("");
                          setMessage("");
                          setCameraFacingMode((mode) => mode === "environment" ? "user" : "environment");
                        }}
                        disabled={busy}
                        aria-label={cameraFacingMode === "environment" ? t("ui.scanner.switchToFrontCamera") : t("ui.scanner.switchToBackCamera")}
                        title={cameraFacingMode === "environment" ? t("ui.scanner.switchToFrontCamera") : t("ui.scanner.switchToBackCamera")}
                        className="inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center gap-2 rounded-full bg-white/15 px-4 text-white transition-[background-color,box-shadow,transform] duration-150 ease-[cubic-bezier(0.2,0,0,1)] hover:bg-white/25 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent active:scale-[0.97] motion-reduce:transform-none disabled:pointer-events-none disabled:opacity-50"
                      >
                        <RefreshIcon size={16} aria-hidden="true" />
                        <span className="whitespace-nowrap text-xs font-semibold">{t("ui.scanner.switchCamera")}</span>
                      </button>
                    )}
                  </div>
                  <p className="mt-2.5 text-center text-xs text-white/50">{t("ui.scanner.cameraHint")}</p>
                </div>
              ) : (
                <div className="flex flex-col justify-center rounded-2xl border border-border/80 bg-muted/20 p-5 sm:p-6">
                  <div className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-primary/10 text-primary">
                    <KeyboardIcon size={22} aria-hidden="true" />
                  </div>
                  <h3 className="mt-4 text-lg font-bold tracking-tight text-foreground">{t("ui.scanner.manualTitle")}</h3>
                  <p className="mt-1 text-sm text-muted-foreground">{t("ui.scanner.manualDescription")}</p>

                  <div className="mt-5 space-y-3">
                    <div className="relative">
                      <input
                        autoFocus
                        value={manualValue}
                        onChange={(event) => setManualValue(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") void resolveManual();
                        }}
                        placeholder={t("ui.scanner.manualPlaceholder")}
                        className="h-12 w-full rounded-xl border-2 border-border bg-background px-4 font-mono text-sm uppercase tracking-wide text-foreground placeholder:normal-case placeholder:tracking-normal placeholder:text-muted-foreground/70 outline-none transition-colors focus:border-primary focus:ring-4 focus:ring-primary/10"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => void resolveManual()}
                      disabled={!manualValue.trim() || busy || (!outletId && !eventContext)}
                      className="inline-flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-primary px-5 py-2.5 text-sm font-bold text-primary-foreground shadow-sm transition-[background-color,box-shadow,transform] duration-150 ease-[cubic-bezier(0.2,0,0,1)] hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98] motion-reduce:transform-none disabled:pointer-events-none disabled:opacity-50"
                    >
                      {busy ? <RefreshIcon size={16} className="animate-spin" aria-hidden="true" /> : <QrCodeIcon size={16} aria-hidden="true" />}
                      <span>{t("ui.scanner.checkCode")}</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Right Column: Code Input / Review Box / Alerts */}
              <div className="flex flex-col justify-between space-y-4">
                <div className="space-y-4">
                  {/* Recent activity panel */}
                  {mode === "scanner" && (
                    <div className="space-y-3 rounded-2xl border border-border/80 bg-muted/20 p-4">
                      <div className="flex items-center justify-between gap-3 border-b border-border/70 pb-2.5">
                        <div className="flex items-center gap-2 text-xs font-bold text-foreground">
                          <ClockCircleIcon size={14} className="text-primary" aria-hidden="true" />
                          <span>{t("ui.scanner.recentRedemptions", "Recent Redemptions")}</span>
                        </div>
                        {recentLogs.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setActiveTab("history")}
                            className="cursor-pointer whitespace-nowrap text-xs font-semibold text-primary hover:underline"
                          >
                            {t("ui.scanner.viewHistory", "View full logs")} →
                          </button>
                        )}
                      </div>

                      {recentLogs.length === 0 ? (
                        <div className="flex flex-col items-center justify-center py-6 text-center">
                          <TicketCheckIcon size={24} className="mb-1.5 text-muted-foreground/40" aria-hidden="true" />
                          <p className="text-xs text-muted-foreground">{t("ui.scanner.noRecentActivity")}</p>
                        </div>
                      ) : (
                        <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
                          {recentLogs.slice(0, 4).map((item) => (
                            <div
                              key={item.id}
                              className="flex min-w-0 items-start gap-2.5 border-b border-border/60 pb-2.5 text-xs"
                            >
                              <div className="mt-0.5 text-primary">
                                {item.kind === "voucher" ? <TagIcon size={14} aria-hidden="true" /> : item.kind === "food_order" ? <TicketCheckIcon size={14} aria-hidden="true" /> : item.kind === "event_pickup" ? <ClockCircleIcon size={14} aria-hidden="true" /> : item.kind === "retail_pickup" ? <ClipboardCheckIcon size={14} aria-hidden="true" /> : <TicketIcon size={14} aria-hidden="true" />}
                              </div>
                              <div className="min-w-0 flex-1">
                                <p className="truncate font-semibold text-foreground">{item.item.name}</p>
                                <p className="truncate text-[11px] text-muted-foreground">
                                  {item.outlet.name} · {item.customer.name} · {formatScanTime(item.redeemedAt)}
                                </p>
                                <p className="truncate text-[11px] text-muted-foreground">{item.item.details}</p>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                  {mode === "manual" && !result && !scanError && !message && (
                    <div className="flex min-h-[220px] flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-muted/15 p-6 text-center">
                      <div className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
                        <QrCodeIcon size={20} aria-hidden="true" />
                      </div>
                      <p className="mt-3 text-sm font-semibold text-foreground">{t("ui.scanner.reviewBeforeConfirm")}</p>
                      <p className="mt-1 max-w-xs text-xs text-muted-foreground">{t("ui.scanner.pressEnter")}</p>
                    </div>
                  )}

                  {/* Feedback Alerts */}
                  {scanError && (
                    <div role="alert" className="vp-sheet-up-in flex gap-3 rounded-2xl bg-red-50 p-4 text-sm text-red-700 ring-1 ring-red-200/80 dark:bg-red-500/10 dark:text-red-200 dark:ring-red-500/30">
                      <ShieldWarningIcon size={18} className="shrink-0 text-red-600 dark:text-red-300" aria-hidden="true" />
                      <span>{scanError}</span>
                    </div>
                  )}
                  {message && (
                    <div role="status" className="vp-sheet-up-in flex gap-3 rounded-2xl bg-emerald-50 p-4 text-sm font-semibold text-emerald-700 ring-1 ring-emerald-200/80 dark:bg-emerald-500/10 dark:text-emerald-200 dark:ring-emerald-500/30">
                      <CheckCircleIcon size={18} className="shrink-0 text-emerald-600 dark:text-emerald-300" aria-hidden="true" />
                      <span>{message}</span>
                    </div>
                  )}

                  {/* Resolved Review Card */}
                  {result && (
                    <div role="status" aria-live="assertive" className="vp-scan-lock rounded-2xl border border-primary/20 bg-primary/[0.035] p-5 shadow-[0_8px_24px_-12px_rgba(15,23,42,0.12)] dark:bg-primary/15 dark:shadow-none">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-bold text-primary">
                          {t("ui.scanner.reviewBeforeConfirm")}
                        </p>
                        <span className="rounded-md bg-card px-2 py-0.5 text-[10px] font-bold uppercase text-primary">
                          {result.kind === "voucher" ? t("ui.scanner.voucherKind") : result.kind === "food_order" ? t("ui.scanner.foodOrderKind") : result.kind === "event_pickup" ? t("ui.scanner.eventPickupKind") : result.kind === "retail_pickup" ? t("ui.scanner.retailPickupKind") : t("ui.scanner.ticketKind")}
                        </span>
                      </div>

                      {result.kind === "event_pickup" ? (
                        <div className="mt-3">
                          <h2 className="text-lg font-bold text-gray-950 dark:text-foreground">{t("ui.scanner.eventPickupTitle", { order: result.orderId.slice(0, 8).toUpperCase() })}</h2>
                          <p className="mt-1 text-xs text-gray-600 dark:text-muted-foreground">{t("common:format.label", { text: t("ui.scanner.vendor") })} <span className="font-semibold text-gray-900 dark:text-foreground">{result.vendorName}</span></p>
                          <p className="text-xs text-gray-600 dark:text-muted-foreground">{t("common:format.label", { text: t("ui.scanner.pickupDate") })} <span className="font-semibold text-gray-900 dark:text-foreground">{result.pickupDate}</span></p>
                          <ul className="mt-3 space-y-1 text-sm text-gray-700 dark:text-foreground">
                            {result.items.map((item) => <li key={item.id}>{item.quantity} × {item.name}{item.variant ? " · " + item.variant : ""}</li>)}
                          </ul>
                        </div>
                      ) : result.kind === "food_order" ? (
                        <div className="mt-3">
                          <h2 className="text-lg font-bold text-gray-950 dark:text-foreground">{t("ui.scanner.foodOrderTitle", { order: result.orderId.slice(0, 8).toUpperCase() })}</h2>
                          <p className="mt-1 text-xs text-gray-600 dark:text-muted-foreground">{t("common:format.label", { text: t("ui.scanner.vendor") })} <span className="font-semibold text-gray-900 dark:text-foreground">{result.vendorName}</span></p>
                          <p className="text-xs text-gray-600 dark:text-muted-foreground">{t("common:format.label", { text: t("ui.scanner.outlet") })} <span className="font-semibold text-gray-900 dark:text-foreground">{result.outletName}</span></p>
                          <p className="mt-1 text-sm font-semibold text-primary">{result.mode === "dine_in" ? t("ui.scanner.customerFoodMode.dine_in") : t("ui.scanner.customerFoodMode.takeaway")}</p>
                          <ul className="mt-3 space-y-1 text-sm text-gray-700 dark:text-foreground">
                            {result.items.map((item) => <li key={item.id}>{item.quantity} × {item.name}{item.variant ? " · " + item.variant : ""}</li>)}
                          </ul>
                        </div>
                      ) : result.kind === "retail_pickup" ? (
                        <div className="mt-3">
                          <h2 className="text-lg font-bold text-gray-950 dark:text-foreground">{result.name}</h2>
                          <p className="mt-1 text-xs text-gray-600 dark:text-muted-foreground">{t("common:format.label", { text: t("ui.scanner.vendor") })} <span className="font-semibold text-gray-900 dark:text-foreground">{result.vendorName}</span></p>
                          <p className="text-xs text-gray-600 dark:text-muted-foreground">{t("common:format.label", { text: t("ui.scanner.outlet") })} <span className="font-semibold text-gray-900 dark:text-foreground">{result.outletName}</span></p>
                          <p className="mt-2 text-sm font-semibold text-primary">{t("ui.scanner.retailPickupQuantity", { quantity: result.quantity })}</p>
                          {result.variant && <p className="text-xs text-gray-600 dark:text-muted-foreground">{result.variant}</p>}
                          <p className="mt-1 font-mono text-xs text-gray-500 dark:text-muted-foreground">{t("ui.scanner.orderReference", { order: result.orderId.slice(0, 8).toUpperCase() })}</p>
                        </div>
                      ) : result.kind === "voucher" ? (
                        <div className="mt-3">
                          <h2 className="text-lg font-bold text-gray-950 dark:text-foreground">{result.name}</h2>
                          <div className="mt-1 flex items-center gap-2">
                            <span className="rounded-md bg-card px-2 py-0.5 font-mono text-xs font-bold text-primary shadow-xs">
                              {result.code}
                            </span>
                          </div>
                          <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-primary/10 pt-3 text-xs">
                            <div>
                              <dt className="text-gray-500 dark:text-muted-foreground">{t("ui.scanner.vendor")}</dt>
                              <dd className="mt-0.5 font-semibold text-gray-900 dark:text-foreground">{result.vendorName}</dd>
                            </div>
                            <div>
                              <dt className="text-gray-500 dark:text-muted-foreground">{t("ui.scanner.outlet")}</dt>
                              <dd className="mt-0.5 font-semibold text-gray-900 dark:text-foreground">{result.outletName}</dd>
                            </div>
                            <div>
                              <dt className="text-gray-500 dark:text-muted-foreground">{t("ui.scanner.discount")}</dt>
                              <dd className="mt-0.5 font-semibold text-gray-900 dark:text-foreground">{result.discountValue}</dd>
                            </div>
                          </dl>
                        </div>
                      ) : (
                        <div className="mt-3">
                          <h2 className="text-lg font-bold text-gray-950 dark:text-foreground">{result.productName}</h2>
                          <p className="mt-1 text-xs text-gray-600 dark:text-muted-foreground">{t("common:format.label", { text: t("ui.scanner.vendor") })} <span className="font-semibold text-gray-900 dark:text-foreground">{result.vendorName}</span></p>
                          <p className="text-xs text-gray-600 dark:text-muted-foreground">{t("common:format.label", { text: t("ui.scanner.outlet") })} <span className="font-semibold text-gray-900 dark:text-foreground">{result.outletName}</span></p>
                          <p className="mt-1 font-mono text-xs text-gray-500 dark:text-muted-foreground">{result.bookingId}</p>
                          <div className="mt-4 grid grid-cols-2 gap-3 border-t border-primary/10 pt-3 text-xs">
                            <div>
                              <p className="text-gray-500 dark:text-muted-foreground">{t("ui.scanner.remaining")}</p>
                              <p className="mt-0.5 text-base font-bold text-primary">
                                {ticketRemaining ?? 0}
                              </p>
                              <p className="mt-1 text-[11px] text-gray-500 dark:text-muted-foreground">
                                {t("ui.scanner.ticketProgress", { used: result.pass?.entries_used ?? 0, total: result.pass?.entry_limit ?? result.quantity })}
                              </p>
                            </div>
                            {result.pass?.policy === 'group_entry' ? (
                              <label className="text-gray-500 dark:text-muted-foreground">
                                <span>{t("ui.scanner.entriesToAdmit")}</span>
                                <input
                                  type="number"
                                  min={1}
                                  max={ticketRemaining ?? 1}
                                  value={entriesToAdmit}
                                  onChange={(event) => setEntriesToAdmit(Math.min(ticketRemaining ?? 1, Math.max(1, Number(event.target.value) || 1)))}
                                  className="mt-1 h-9 w-full rounded-lg border border-gray-200 dark:border-border bg-card px-2 font-semibold text-gray-900 dark:text-foreground"
                                />
                              </label>
                            ) : (
                              <div className="text-gray-500 dark:text-muted-foreground">
                                <p>{result.pass?.policy === 'multi_entry' ? t('ui.scanner.multiEntryPass') : t('ui.scanner.singleEntryPass')}</p>
                                <p className="mt-1 text-sm font-semibold text-gray-900 dark:text-foreground">{t('ui.scanner.oneEntryPerScan')}</p>
                              </div>
                            )}
                          </div>
                          {result.pass?.policy === "multi_entry" && result.pass.valid_until && <p className="mt-3 text-xs text-gray-500 dark:text-muted-foreground">{t("ui.scanner.passExpires", { date: new Date(result.pass.valid_until).toLocaleDateString() })}</p>}
                        </div>
                      )}

                      <div className="mt-5 space-y-2">
                        <button
                          type="button"
                          onClick={() => void confirm()}
                          disabled={busy}
                          className="inline-flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-full bg-primary px-5 py-2.5 text-sm font-bold text-primary-foreground shadow-sm transition-[background-color,box-shadow,transform] duration-150 ease-[cubic-bezier(0.2,0,0,1)] hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.97] motion-reduce:transform-none disabled:pointer-events-none disabled:opacity-50"
                        >
                          {busy ? <RefreshIcon size={16} className="animate-spin" aria-hidden="true" /> : <CheckCircleIcon size={16} aria-hidden="true" />}
                          <span>{result.kind === "retail_pickup" ? t("ui.scanner.confirmRetailPickup") : result.kind === "food_order" ? t("ui.scanner.confirmFoodOrder") : t("ui.scanner.confirm")}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setResult(null);
                            setManualValue("");
                          }}
                          disabled={busy}
                          className="w-full cursor-pointer rounded-full py-2 text-xs font-semibold text-muted-foreground transition-[background-color,color,box-shadow,transform] duration-150 ease-[cubic-bezier(0.2,0,0,1)] hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.97] motion-reduce:transform-none disabled:pointer-events-none disabled:opacity-50"
                        >
                          {t("ui.scanner.cancel")}
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                <p className="border-t border-border pt-3 text-xs text-muted-foreground">
                  <span className="font-semibold text-foreground">{t("ui.scanner.quickInputHint")}</span>{" "}
                  {t("ui.scanner.pressEnter")}
                </p>
              </div>
            </div>
          </UnderlineSectionTabsContent>
        ))}

        {/* Full History Tab View */}
        <UnderlineSectionTabsContent value="history" className="vp-panel-enter">
            <div className="mb-4 flex items-center justify-between gap-3">
              <h3 className="text-base font-bold text-foreground">{t("ui.scanner.historyTab", "Recent Scans")}</h3>
            </div>

            {recentLogs.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-border bg-muted/15 py-14 text-center text-sm text-muted-foreground">
                <TicketCheckIcon className="mx-auto mb-2.5 opacity-30" size={32} aria-hidden="true" />
                <p>{t("ui.scanner.noRecentActivity")}</p>
              </div>
            ) : (
              <div className="space-y-3 md:space-y-0">
                <div className="space-y-3 md:hidden">
                  {recentLogs.map((item) => (
                    <VendorMobileRecordCard
                      key={item.id}
                      header={
                        <>
                          <div className="min-w-0">
                            <span
                              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                item.kind === "voucher"
                                  ? "bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-200"
                                  : "bg-primary/10 text-primary"
                              }`}
                            >
                              {item.kind === "voucher" ? <TagIcon size={10} aria-hidden="true" /> : item.kind === "food_order" ? <TicketCheckIcon size={10} aria-hidden="true" /> : item.kind === "retail_pickup" ? <ClipboardCheckIcon size={10} aria-hidden="true" /> : <TicketIcon size={10} aria-hidden="true" />}
                              <span>{item.kind === "food_order" ? t("ui.scanner.foodOrderKind") : item.kind === "retail_pickup" ? t("ui.scanner.retailPickupKind") : item.kind === "event_pickup" ? t("ui.scanner.eventPickupKind") : item.kind === "voucher" ? t("ui.scanner.voucherKind") : t("ui.scanner.ticketKind")}</span>
                            </span>
                            <h4 className="mt-1.5 break-words text-sm font-semibold text-foreground">{item.item.name}</h4>
                          </div>
                          <time dateTime={item.redeemedAt} className="shrink-0 whitespace-nowrap pt-1 text-xs text-muted-foreground">
                            {formatScanTime(item.redeemedAt)}
                          </time>
                        </>
                    }
                      footer={
                        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
                          <div className="flex min-w-0 items-center gap-1.5 text-xs">
                            <UserIcon size={12} className="shrink-0 text-muted-foreground" aria-hidden="true" />
                            <span className="text-muted-foreground">{t("ui.redemptions.table.customer")}</span>
                            <span className="min-w-0 break-words font-semibold text-foreground">{item.customer.name}</span>
                          </div>
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-50 dark:bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-200">
                            <StarsMinimalisticIcon size={10} aria-hidden="true" />
                            <span>{t("ui.redemptions.table.verifiedBy")}</span>
                          </span>
                        </div>
                      }
                    >
                      {item.item.code && (
                        <p className="break-all font-mono text-xs font-semibold text-muted-foreground">
                          ({item.item.code})
                        </p>
                      )}
                      <p className="break-words text-sm text-muted-foreground">{item.item.details}</p>
                    </VendorMobileRecordCard>
                  ))}
                </div>
                <div className="-mx-4 hidden overflow-x-auto border-t border-border sm:-mx-6 md:block">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-border bg-muted font-semibold text-muted-foreground dark:bg-muted/50">
                      <tr>
                        <th className="px-6 py-3">{t("ui.redemptions.table.time")}</th>
                        <th className="px-4 py-3">{t("ui.redemptions.table.type")}</th>
                        <th className="px-4 py-3">{t("ui.redemptions.table.item")}</th>
                        <th className="px-4 py-3">{t("ui.redemptions.table.customer")}</th>
                        <th className="px-6 py-3 text-right">{t("ui.vouchers.status")}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {recentLogs.map((item) => (
                        <tr key={item.id} className="transition hover:bg-muted/40">
                          <td className="whitespace-nowrap px-6 py-3 tabular-nums text-muted-foreground">
                            {formatScanTime(item.redeemedAt)}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3">
                            <span
                              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                item.kind === "voucher"
                                  ? "bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-200"
                                  : "bg-primary/10 text-primary"
                              }`}
                            >
                              {item.kind === "voucher" ? <TagIcon size={10} aria-hidden="true" /> : item.kind === "food_order" ? <TicketCheckIcon size={10} aria-hidden="true" /> : item.kind === "retail_pickup" ? <ClipboardCheckIcon size={10} aria-hidden="true" /> : <TicketIcon size={10} aria-hidden="true" />}
                              <span>{item.kind === "food_order" ? t("ui.scanner.foodOrderKind") : item.kind === "retail_pickup" ? t("ui.scanner.retailPickupKind") : item.kind === "event_pickup" ? t("ui.scanner.eventPickupKind") : item.kind === "voucher" ? t("ui.scanner.voucherKind") : t("ui.scanner.ticketKind")}</span>
                            </span>
                          </td>
                          <td className="px-4 py-3 font-semibold text-foreground">
                            {item.item.name}
                            {item.item.code && (
                              <span className="ml-2 whitespace-nowrap font-mono text-[11px] text-muted-foreground">
                                ({item.item.code})
                              </span>
                            )}
                            <p className="mt-1 font-normal text-muted-foreground">{item.item.details}</p>
                          </td>
                          <td className="px-4 py-3 text-muted-foreground">
                            <span className="inline-flex items-center gap-1">
                              <UserIcon size={12} className="text-muted-foreground" aria-hidden="true" />
                              <span>{item.customer.name}</span>
                            </span>
                          </td>
                          <td className="whitespace-nowrap px-6 py-3 text-right">
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 dark:bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-200">
                              <StarsMinimalisticIcon size={10} aria-hidden="true" />
                              <span>{t("ui.redemptions.table.verifiedBy")}</span>
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
        </UnderlineSectionTabsContent>
        </div>
        </UnderlineSectionTabs>
      </section>
    </div>
  );
}
