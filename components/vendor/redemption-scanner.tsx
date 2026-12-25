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
import { VolumeCrossIcon } from "@solar-icons/react/linear/volume-cross";
import { VolumeLoudIcon as VolumeLoudBoldIcon } from "@solar-icons/react/bold/volume-loud";
import { useTranslation } from "react-i18next";
import { getMalaysiaDateKey } from "@/lib/customer/operating-hours";
import { redemptionDetails } from "@/lib/vendor/redemption-details";
import { scanErrorText, type ScanApiError } from "@/lib/vendor/scan-error";
import { formatDateTime, displayDateLocale } from "@/lib/i18n/format";
import { DEFAULT_LOCALE, isAppLocale } from "@/lib/i18n/locale";
import { EMPTY_REDEMPTION_STATION_STATS, mapRedemptionStationStats, type RedemptionStationStats, type RedemptionApiStats } from "@/lib/vendor/redemption-station-stats";
import { resolveScannerDomains, type ScannerCapabilities, type ScannerDomain } from "@/lib/vendor/scanner-capabilities";
import type { ResolvedCustomerPassAtStation, ResolvedCustomerPassItem } from "@/lib/customer/customer-pass-aggregator";
import { VendorPageHeader } from "@/components/vendor/vendor-page-header";
import {
  UnderlineSectionTabs,
  UnderlineSectionTabsContent,
  UnderlineSectionTabsList,
  VendorCopyButton,
  VendorCustomerAvatar,
} from "@/components/vendor/vendor-primitives";
import { VendorMobileRecordCard } from "@/components/vendor/mobile-record-card";
import { requestErrorMessage } from "@/lib/request-error-message";

type OutletOption = { id: string; name: string };
type CameraFacingMode = "user" | "environment";
type ResolvedScan =
  | { kind: "ticket"; bookingId: string; bookingReference?: string | null; customerName?: string | null; startsAt?: string | null; passToken: string | null; outletId: string; outletName: string; vendorName: string; status: string; productName: string; quantity: number; pass: { policy?: string; entry_limit?: number; entries_used?: number; remaining?: number; status?: string; valid_until?: string | null } | null }
  | { kind: "food_order"; orderId: string; orderReference: string | null; foodToken: string; outletId: string; outletName: string; vendorName: string; mode: "dine_in" | "takeaway"; items: { id: string; name: string; variant: string | null; quantity: number }[] }
  | { kind: "retail_pickup"; orderId: string; orderReference: string | null; orderItemId: string; retailToken: string; vendorId: string; outletId: string; vendorName: string; outletName: string; status: string; name: string; variant: string | null; quantity: number }
  | { kind: "voucher"; claimId: string; voucherId: string; outletId: string; code: string; name: string; voucherType: string; discountValue: number; validUntil: string | null; redemptionMode: string; vendorName: string; outletName: string }
  | { kind: "event_pickup"; orderId: string; orderReference: string | null; eventToken: string; vendorName: string; pickupDate: string; items: { id: string; name: string; variant: string | null; quantity: number }[] }
  | ResolvedCustomerPassAtStation;

interface RecentScanItem {
  id: string;
  kind: "voucher" | "ticket" | "event_pickup" | "retail_pickup" | "food_order";
  redeemedAt: string;
  outlet: { id: string | null; name: string };
  item: { code?: string; name: string; details: string; discountValue?: number };
  customer: { name: string; email: string; avatarUrl?: string | null };
}

interface RedemptionScannerProps {
  /** Event staff only scan: past redemptions carry customer names, so the server refuses them the list and totals. */
  showHistory?: boolean;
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
    return d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "Asia/Kuala_Lumpur" });
  } catch {
    return isoString;
  }
}

function formatVoucherDiscount(voucherType: string, discountValue: number): string {
  const normalized = voucherType.toLowerCase();
  if (normalized === "percent" || normalized === "percentage") {
    return `${discountValue}%`;
  }
  if (normalized === "bogo" || normalized === "buy_one_get_one") {
    return "BOGO";
  }
  return `RM ${Number.isFinite(discountValue) ? discountValue.toFixed(2) : discountValue}`;
}

class UncertainScanOutcomeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UncertainScanOutcomeError";
  }
}

/** An old ticket can still be admitted, but staff should notice that it was booked for another day. */
function OtherDayWarning({ startsAt }: { startsAt?: string | null }) {
  const { t } = useTranslation("vendor");
  if (!startsAt || getMalaysiaDateKey(new Date(startsAt)) === getMalaysiaDateKey()) return null;
  return (
    <p role="alert" className="mt-2 flex items-start gap-1.5 rounded-xl bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">
      <ShieldWarningIcon size={14} className="mt-px shrink-0" aria-hidden="true" />
      {t("ui.scanner.otherDay")}
    </p>
  );
}

export function RedemptionScanner({ vendorId, outlets, capabilities, showHistory = true }: RedemptionScannerProps) {
  const { t, i18n } = useTranslation("vendor");
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const sessionTime = useCallback((startsAt: string) => formatDateTime(startsAt, locale, { weekday: "short", timeZone: "Asia/Kuala_Lumpur" }), [locale]);
  /** Known scan refusals in the staff member's language; anything else keeps the server's own words. */
  const errorText = useCallback((error: ScanApiError | null | undefined, fallback: string) => (
    scanErrorText(error, error?.message ?? fallback, t, locale)
  ), [locale, t]);
  const videoRef = useRef<HTMLVideoElement>(null);
  const controlsRef = useRef<IScannerControls | null>(null);
  const lastResolvedRawValueRef = useRef("");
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
  const [selectedPassKeys, setSelectedPassKeys] = useState<string[]>([]);
  const [passTicketEntries, setPassTicketEntries] = useState<Record<string, number>>({});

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
    if (!vendorId || !isScannerContextReady || !showHistory) return;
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
  }, [eventContext, isScannerContextReady, outletId, showHistory, vendorId]);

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
    setSelectedPassKeys([]);
    setPassTicketEntries({});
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
      const payload = await response.json() as { data?: ResolvedScan; error?: ScanApiError };
      if (payload.error?.code === "FOOD_ORDER_FULFILLED") void loadStationData();
      if (!response.ok || !payload.data) throw new Error(errorText(payload?.error, t("ui.scanner.invalidCode")));
      lastResolvedRawValueRef.current = rawValue;
      setResult(payload.data);
      if (soundEnabled) playBeep(true);
      if (payload.data.kind === "ticket") {
        setEntriesToAdmit(Math.min(1, Math.max(1, payload.data.pass?.remaining ?? (payload.data.pass?.entry_limit ?? payload.data.quantity) - (payload.data.pass?.entries_used ?? 0))));
      } else if (payload.data.kind === "customer_pass") {
        setSelectedPassKeys(payload.data.items.map((entry) => entry.key));
        const initialTicketCounts: Record<string, number> = {};
        for (const entry of payload.data.items) {
          if (entry.kind === "ticket") {
            initialTicketCounts[entry.key] = 1;
          }
        }
        setPassTicketEntries(initialTicketCounts);
      }
    } catch (error) {
      if (soundEnabled) playBeep(false);
      setScanError(requestErrorMessage(error, t("ui.scanner.resolveFailed")));
    } finally {
      setBusy(false);
    }
  }, [errorText, eventContext, loadStationData, outletId, soundEnabled, t, vendorId]);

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
          setScanError(requestErrorMessage(error, t("ui.scanner.cameraFailed")));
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

  function togglePassItem(key: string) {
    setSelectedPassKeys((current) =>
      current.includes(key) ? current.filter((itemKey) => itemKey !== key) : [...current, key],
    );
  }

  async function submitJsonMutation<T>(url: string, body: Record<string, unknown>): Promise<T> {
    let response: Response;
    try {
      response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    } catch {
      throw new UncertainScanOutcomeError(t("ui.scanner.uncertainOutcomeVerify"));
    }

    let payload: (T & { error?: ScanApiError }) | null = null;
    try {
      payload = await response.json() as T & { error?: ScanApiError };
    } catch {
      if (response.ok || response.status >= 500) {
        throw new UncertainScanOutcomeError(t("ui.scanner.uncertainOutcomeVerify"));
      }
      throw new Error(t("ui.scanner.commitFailed"));
    }

    if (!response.ok) {
      if (response.status >= 500) {
        throw new UncertainScanOutcomeError(errorText(payload?.error, t("ui.scanner.uncertainOutcomeVerify")));
      }
      throw new Error(errorText(payload?.error, t("ui.scanner.commitFailed")));
    }

    return payload as T;
  }

  async function reconcileResolvedScan(): Promise<
    | { ok: true; exhausted: true }
    | { ok: true; exhausted: false; data: ResolvedScan }
    | { ok: false; error: string }
  > {
    const rawValue = lastResolvedRawValueRef.current;
    if (!rawValue) {
      return { ok: false, error: t("ui.scanner.uncertainOutcomeVerify") };
    }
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
      const payload = await response.json() as { data?: ResolvedScan; error?: ScanApiError };
      if (payload.error?.code === "CUSTOMER_PASS_EMPTY" || payload.error?.code === "TICKET_FULLY_REDEEMED") {
        return { ok: true, exhausted: true };
      }
      if (response.ok && payload.data) {
        return { ok: true, exhausted: false, data: payload.data };
      }
      return { ok: false, error: errorText(payload?.error, t("ui.scanner.uncertainOutcomeVerify")) };
    } catch {
      return { ok: false, error: t("ui.scanner.uncertainOutcomeVerify") };
    }
  }

  async function confirmCustomerPassItem(entry: ResolvedCustomerPassItem): Promise<void> {
    if (entry.kind === "ticket") {
      const rawCount = Math.trunc(passTicketEntries[entry.key] ?? 1);
      const entriesAdmitted = entry.pass.policy === "group_entry"
        ? Math.min(Math.max(1, entry.pass.remaining), Math.max(1, Number.isFinite(rawCount) ? rawCount : 1))
        : 1;
      try {
        await submitJsonMutation(`/api/vendors/${vendorId}/bookings/${entry.bookingId}/checkin`, {
          passToken: entry.passToken,
          entriesAdmitted,
        });
        return;
      } catch (error) {
        if (!(error instanceof UncertainScanOutcomeError)) throw error;
        const reconciled = await reconcileResolvedScan();
        if (!reconciled.ok) {
          throw new UncertainScanOutcomeError(t("ui.scanner.uncertainOutcomeVerify"));
        }
        if (reconciled.exhausted) return;
        if (reconciled.data.kind === "customer_pass") {
          const freshItem = reconciled.data.items.find(
            (item) => item.kind === "ticket" && (item.key === entry.key || item.bookingId === entry.bookingId),
          );
          if (!freshItem || (freshItem.kind === "ticket" && (freshItem.pass.entries_used ?? 0) > (entry.pass.entries_used ?? 0))) {
            return;
          }
          // An unchanged count may mean the original check-in transaction is still committing.
          throw new UncertainScanOutcomeError(t("ui.scanner.uncertainOutcomeVerify"));
        }
        throw new UncertainScanOutcomeError(t("ui.scanner.uncertainOutcomeVerify"));
      }
    }
    if (entry.kind === "food_order") {
      const response = await fetch(`/api/vendors/${vendorId}/scanner/fulfil-food-order`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ foodToken: entry.foodToken, outletId }),
      });
      const payload = await response.json() as { error?: ScanApiError };
      if (!response.ok) throw new Error(errorText(payload?.error, t("ui.scanner.commitFailed")));
      return;
    }
    if (entry.kind === "retail_pickup") {
      const response = await fetch(`/api/vendors/${vendorId}/scanner/fulfil-retail-pickup`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ retailToken: entry.retailToken, outletId }),
      });
      const payload = await response.json() as { error?: ScanApiError };
      if (!response.ok) throw new Error(errorText(payload?.error, t("ui.scanner.commitFailed")));
      return;
    }
    if (entry.kind === "event_pickup") {
      if (!eventContext) throw new Error(t("ui.scanner.eventContextRequired", "Open this scanner from a reservation at the selected event location and date."));
      const response = await fetch(`/api/vendors/${vendorId}/scanner/fulfil-event-pickup`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          eventToken: entry.eventToken,
          eventLocationId: eventContext.locationId,
          pickupDate: eventContext.pickupDate,
        }),
      });
      const payload = await response.json() as { error?: ScanApiError };
      if (!response.ok) throw new Error(errorText(payload?.error, t("ui.scanner.commitFailed")));
      return;
    }
    const response = await fetch(`/api/vendors/${vendorId}/scanner/redeem-voucher`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: entry.voucherToken, outletId }),
    });
    const payload = await response.json() as { error?: ScanApiError };
    if (!response.ok) throw new Error(errorText(payload?.error, t("ui.scanner.commitFailed")));
  }

  async function confirm() {
    if (!result || (!outletId && result.kind !== "event_pickup" && !(result.kind === "customer_pass" && Boolean(eventContext)))) return;
    setBusy(true);
    setScanError("");
    try {
      if (result.kind === "customer_pass") {
        const chosenItems = result.items.filter((entry) => selectedPassKeys.includes(entry.key));
        if (chosenItems.length === 0) return;

        const succeededKeys: string[] = [];
        const failedItems: ResolvedCustomerPassItem[] = [];
        const failureMessages: string[] = [];
        let uncertainMessage: string | null = null;

        for (const entry of chosenItems) {
          try {
            await confirmCustomerPassItem(entry);
            succeededKeys.push(entry.key);
          } catch (error) {
            if (error instanceof UncertainScanOutcomeError) {
              uncertainMessage = error.message || t("ui.scanner.uncertainOutcomeVerify");
              break;
            }
            failedItems.push(entry);
            failureMessages.push(requestErrorMessage(error, t("ui.scanner.commitFailed")));
          }
        }

        const remainingItems = result.items.filter((entry) => !succeededKeys.includes(entry.key));
        if (succeededKeys.length > 0) {
          setPassTicketEntries((prev) => {
            const next = { ...prev };
            for (const key of succeededKeys) delete next[key];
            return next;
          });
        }

        if (uncertainMessage !== null) {
          setResult(null);
          setSelectedPassKeys([]);
          setPassTicketEntries({});
          setManualValue("");
          if (succeededKeys.length > 0) {
            setMessage(t("ui.scanner.customerPassConfirmed", { count: succeededKeys.length }));
          }
          if (soundEnabled) playBeep(false);
          setScanError(
            failureMessages.length > 0
              ? `${uncertainMessage} (${failureMessages[0]})`
              : uncertainMessage,
          );
          void loadStationData();
          return;
        }

        if (failedItems.length === 0) {
          if (soundEnabled) playBeep(true);
          setMessage(t("ui.scanner.customerPassConfirmed", { count: succeededKeys.length }));
          if (remainingItems.length > 0) {
            setResult({ ...result, items: remainingItems });
            setSelectedPassKeys([]);
          } else {
            setResult(null);
            setSelectedPassKeys([]);
            setPassTicketEntries({});
            setManualValue("");
          }
          void loadStationData();
          return;
        }

        setResult({ ...result, items: remainingItems });
        setSelectedPassKeys(failedItems.map((entry) => entry.key));
        if (succeededKeys.length > 0) {
          setMessage(t("ui.scanner.customerPassPartialSuccess", { succeeded: succeededKeys.length, failed: failedItems.length }));
        }
        if (soundEnabled) playBeep(false);
        setScanError(failureMessages[0] ?? t("ui.scanner.commitFailed"));
        void loadStationData();
        return;
      }

      let successMessage = "";
      if (result.kind === "ticket") {
        const entriesAdmitted = result.pass?.policy === "group_entry" ? entriesToAdmit : 1;
        try {
          const payload = await submitJsonMutation<{ data?: { pass?: { entries_used?: number; entry_limit?: number; remaining?: number } } }>(
            `/api/vendors/${vendorId}/bookings/${result.bookingId}/checkin`,
            { passToken: result.passToken, entriesAdmitted },
          );
          const progress = payload.data?.pass;
          successMessage = progress
            ? t("ui.scanner.ticketAcceptedCount", { used: progress.entries_used ?? 0, total: progress.entry_limit ?? 1, remaining: progress.remaining ?? 0 })
            : t("ui.scanner.ticketAccepted");
        } catch (error) {
          if (!(error instanceof UncertainScanOutcomeError)) throw error;
          const reconciled = await reconcileResolvedScan();
          if (!reconciled.ok) {
            setResult(null);
            setSelectedPassKeys([]);
            setPassTicketEntries({});
            setManualValue("");
            if (soundEnabled) playBeep(false);
            setScanError(t("ui.scanner.uncertainOutcomeVerify"));
            void loadStationData();
            return;
          }
          if (reconciled.exhausted) {
            const totalLimit = result.pass?.entry_limit ?? result.quantity;
            successMessage = result.pass
              ? t("ui.scanner.ticketAcceptedCount", { used: totalLimit, total: totalLimit, remaining: 0 })
              : t("ui.scanner.ticketAccepted");
          } else if (reconciled.data.kind === "ticket") {
            const previousUsed = result.pass?.entries_used ?? 0;
            const reconciledUsed = reconciled.data.pass?.entries_used ?? 0;
            if (reconciledUsed > previousUsed) {
              const progress = reconciled.data.pass;
              successMessage = progress
                ? t("ui.scanner.ticketAcceptedCount", { used: progress.entries_used ?? 0, total: progress.entry_limit ?? 1, remaining: progress.remaining ?? 0 })
                : t("ui.scanner.ticketAccepted");
            } else {
              // An unchanged count may mean the original check-in transaction is still committing.
              setResult(null);
              setSelectedPassKeys([]);
              setPassTicketEntries({});
              setManualValue("");
              if (soundEnabled) playBeep(false);
              setScanError(t("ui.scanner.uncertainOutcomeVerify"));
              void loadStationData();
              return;
            }
          } else {
            setResult(null);
            setSelectedPassKeys([]);
            setPassTicketEntries({});
            setManualValue("");
            if (soundEnabled) playBeep(false);
            setScanError(t("ui.scanner.uncertainOutcomeVerify"));
            void loadStationData();
            return;
          }
        }
      } else if (result.kind === "event_pickup") {
        if (!eventContext) throw new Error(t("ui.scanner.eventContextRequired", "Open this scanner from a reservation at the selected event location and date."));
        const pickupContext = eventContext;
        const response = await fetch(`/api/vendors/${vendorId}/scanner/fulfil-event-pickup`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ eventToken: result.eventToken, eventLocationId: pickupContext.locationId, pickupDate: pickupContext.pickupDate }),
        });
        const payload = await response.json() as { error?: ScanApiError };
        if (!response.ok) throw new Error(errorText(payload?.error, t("ui.scanner.commitFailed")));
        successMessage = t("ui.scanner.eventPickupCollected");
      } else if (result.kind === "food_order") {
        const response = await fetch("/api/vendors/" + vendorId + "/scanner/fulfil-food-order", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ foodToken: result.foodToken, outletId }),
        });
        const payload = await response.json() as { data?: { mode?: "dine_in" | "takeaway"; status?: "checked_in" | "fulfilled" }; error?: ScanApiError };
        if (!response.ok) throw new Error(errorText(payload?.error, t("ui.scanner.commitFailed")));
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
        const payload = await response.json() as { error?: ScanApiError };
        if (!response.ok) throw new Error(errorText(payload?.error, t("ui.scanner.commitFailed")));
        successMessage = t("ui.scanner.retailPickupCollected", { quantity: result.quantity });
      } else {
        const response = await fetch(`/api/vendors/${vendorId}/scanner/redeem-voucher`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token: manualValue || "", outletId }),
        });
        const payload = await response.json() as { error?: ScanApiError };
        if (!response.ok) throw new Error(errorText(payload?.error, t("ui.scanner.commitFailed")));
        successMessage = t("ui.scanner.voucherRedeemed");
      }
      if (soundEnabled) playBeep(true);
      setMessage(successMessage);
      setResult(null);
      setManualValue("");
      void loadStationData();
    } catch (error) {
      if (soundEnabled) playBeep(false);
      setScanError(requestErrorMessage(error, t("ui.scanner.commitFailed")));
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
    <div className="space-y-6">
      <VendorPageHeader
        title={eventContext || outlets.length === 0 ? t("ui.scanner.eventTitle") : t("ui.scanner.title")}
        actions={
        <div className="vp-action-group flex flex-nowrap items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={() => setSoundEnabled((prev) => !prev)}
            aria-label={soundEnabled ? t("ui.scanner.soundOn", "Sound on") : t("ui.scanner.soundOff", "Sound muted")}
            title={soundEnabled ? t("ui.scanner.soundOn", "Sound on") : t("ui.scanner.soundOff", "Sound muted")}
            className={`${soundEnabled ? "vp-btn-secondary-active" : "vp-btn-secondary"} group inline-flex size-9 cursor-pointer items-center justify-center p-0 text-sm font-semibold outline-none sm:h-10 sm:w-auto sm:gap-2 sm:px-4`}
          >
            {soundEnabled ? <VolumeLoudBoldIcon size={16} className="vp-ico-tilt" aria-hidden="true" /> : <VolumeCrossIcon size={16} className="vp-ico-tilt" aria-hidden="true" />}
            <span className="hidden sm:inline">{soundEnabled ? t("ui.scanner.soundOn", "Sound On") : t("ui.scanner.soundOff", "Muted")}</span>
          </button>
          <button
            type="button"
            onClick={toggleFullscreen}
            aria-label={isFullscreen ? t("ui.scanner.exitFullscreen", "Exit") : t("ui.scanner.fullscreen", "Fullscreen")}
            title={isFullscreen ? t("ui.scanner.exitFullscreen", "Exit") : t("ui.scanner.fullscreen", "Fullscreen")}
            className="vp-btn-secondary group inline-flex size-9 cursor-pointer items-center justify-center p-0 text-sm font-semibold outline-none sm:h-10 sm:w-auto sm:gap-2 sm:px-4"
          >
            {isFullscreen ? <MinimizeSquareIcon size={16} className="vp-ico-scan" aria-hidden="true" /> : <MaximizeSquareIcon size={16} className="vp-ico-scan" aria-hidden="true" />}
            <span className="hidden sm:inline">{isFullscreen ? t("ui.scanner.exitFullscreen", "Exit") : t("ui.scanner.fullscreen", "Fullscreen")}</span>
          </button>
          {showHistory && <button
            type="button"
            onClick={() => void loadStationData()}
            disabled={loadingStats}
            aria-label={t("actions.refresh", "Refresh")}
            title={t("actions.refresh", "Refresh")}
            className="vp-btn-secondary group inline-flex size-9 cursor-pointer items-center justify-center p-0 text-sm font-semibold outline-none disabled:pointer-events-none disabled:opacity-50 sm:h-10 sm:w-auto sm:gap-2 sm:px-4"
          >
            <RefreshIcon size={15} className={loadingStats ? "animate-spin" : "vp-ico-spin"} aria-hidden="true" />
            <span className="hidden sm:inline">{t("actions.refresh", "Refresh")}</span>
          </button>}
        </div>
        }
      />

      {/* Counters are scoped to this station: the selected outlet, or the event location in pickup mode. */}
      {statsFailed && (
        <p role="status" className="flex flex-wrap items-center gap-2 rounded-2xl bg-amber-50 px-4 py-2.5 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-100">
          {t("ui.scanner.statsFailed")}
          <button type="button" onClick={() => void loadStationData()} className="font-semibold underline underline-offset-2">{t("actions.refresh", "Refresh")}</button>
        </p>
      )}
      {/* Open-canvas station counters */}
      {showHistory && <section
        aria-label={t("ui.scanner.countersLabel")}
        aria-busy={loadingStats}
        data-scanner-counters
        className="vp-stage-tint flex flex-col gap-4 rounded-[20px] px-5 py-4 sm:flex-row sm:items-end sm:gap-10"
      >
        <div className="flex items-baseline gap-2 sm:block">
          <p className="inline-flex items-center gap-2 text-[12.5px] font-medium text-muted-foreground">
            <span className="vp-live-dot" data-tone={statsFailed ? "amber" : undefined} aria-hidden="true" />
            <span>{t("ui.scanner.scopeToday")}</span>
          </p>
          <p className="mt-1 text-[1.625rem] font-semibold leading-none tracking-[-0.03em] tabular-nums text-foreground sm:text-[1.875rem]">
            {stats.todayScans}
            <span className="ml-1.5 text-sm font-medium tracking-normal text-muted-foreground">{t("ui.scanner.scansUnit", { count: stats.todayScans })}</span>
          </p>
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-[12.5px] font-medium text-muted-foreground">{t("ui.scanner.scopeAllTime")}</p>
          <dl className="mt-1.5 grid grid-cols-2 gap-x-6 gap-y-1.5 text-sm sm:flex sm:flex-wrap sm:gap-x-8">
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
      </section>}

      {/* Open-canvas Workstation (Underline Tabs + Outlet Selector + Body) */}
      <section className="min-w-0">
        <UnderlineSectionTabs<"scanner" | "manual" | "history"> value={activeTab} onValueChange={setActiveTab}>
        <div className="mb-5 flex flex-col gap-3 border-b border-border md:flex-row md:items-center md:justify-between">
          <UnderlineSectionTabsList<"scanner" | "manual" | "history">
            ariaLabel={t("ui.scanner.title")}
            borderless
            options={[
              { value: "scanner", label: t("ui.scanner.cameraTab", "Live Camera") },
              { value: "manual", label: t("ui.scanner.manualTab", "Barcode Gun / Manual") },
              ...(showHistory ? [{ value: "history" as const, label: t("ui.scanner.historyTab", "Recent Scans"), count: recentLogs.length > 0 ? recentLogs.length : undefined }] : []),
            ]}
          />

          {/* Outlet Switcher (event-only vendors have none) */}
          <div className="pb-2.5 md:pb-2">
            {eventContext ? (
              <div className="inline-flex items-center gap-2 whitespace-nowrap rounded-full bg-primary/[0.07] px-3 py-1 text-xs font-semibold text-primary dark:bg-white/[0.08]" data-event-scan-context>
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
                <span className="shrink-0 whitespace-nowrap">{t("common:format.label", { text: t("ui.scanner.outlet") })}</span>
                <select
                  value={outletId}
                  onChange={(event) => {
                    setOutletId(event.target.value);
                    setResult(null);
                    setScanError("");
                    setSelectedPassKeys([]);
                    setPassTicketEntries({});
                  }}
                  className="vp-select-pill h-9 px-3 text-xs font-medium text-foreground outline-none"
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
                <span className="shrink-0 whitespace-nowrap">{t("common:format.label", { text: t("ui.scanner.outlet") })}</span>
                <span className="font-semibold text-foreground">
                  {assignedOutlet?.name || t("ui.scanner.assignedOutlet", "Assigned outlet")}
                </span>
              </div>
            )}
          </div>
        </div>

        <div>
        {(["scanner", "manual"] as const).map((mode) => (
          <UnderlineSectionTabsContent key={mode} value={mode} className="vp-panel-enter space-y-5">
            <div className="grid gap-5 lg:grid-cols-[minmax(0,1.2fr)_minmax(340px,0.8fr)]">
              {/* Left Column: Viewfinder or Dedicated Gun Input */}
              {mode === "scanner" ? (
                <div
                  data-vp-solid-surface="true"
                  className="rounded-2xl bg-slate-950 p-3.5 text-white ring-1 ring-white/10 shadow-inner sm:p-5"
                >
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
                <div className="vp-stage-tint flex flex-col justify-center rounded-[20px] p-6">
                  <div className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-primary/10 text-primary">
                    <KeyboardIcon size={22} aria-hidden="true" />
                  </div>
                  <h3 className="mt-4 text-[1.0625rem] font-semibold tracking-[-0.018em] text-foreground">{t("ui.scanner.manualTitle")}</h3>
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
                        className="h-12 w-full rounded-xl border border-input bg-background px-4 font-mono text-sm uppercase tracking-wide text-foreground placeholder:normal-case placeholder:tracking-normal placeholder:text-muted-foreground/70 outline-none transition-colors focus:border-primary focus:ring-2 focus:ring-primary/15"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => void resolveManual()}
                      disabled={!manualValue.trim() || busy || (!outletId && !eventContext)}
                      className="vp-btn-primary inline-flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold outline-none disabled:pointer-events-none disabled:opacity-50"
                    >
                      {busy ? <RefreshIcon size={16} className="animate-spin" aria-hidden="true" /> : <QrCodeIcon size={16} className="vp-ico-scan" aria-hidden="true" />}
                      <span>{t("ui.scanner.checkCode")}</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Right Column: Code Input / Review Box / Alerts */}
              <div className="flex flex-col justify-between space-y-4">
                <div className="space-y-4">
                  {/* Recent activity panel */}
                  {showHistory && mode === "scanner" && (
                    <div className="vp-stage-tint space-y-3.5 rounded-[20px] p-5">
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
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
                        <div className="grid gap-3 sm:grid-cols-2">
                          {recentLogs.slice(0, 4).map((item) => (
                            <div
                              key={item.id}
                              className="vp-card-interactive flex min-w-0 items-start gap-2.5 rounded-xl bg-background/60 p-3 text-xs dark:bg-white/[0.035]"
                            >
                              <div className="mt-0.5 text-primary">
                                {item.kind === "voucher" ? <TagIcon size={14} aria-hidden="true" /> : item.kind === "food_order" ? <TicketCheckIcon size={14} aria-hidden="true" /> : item.kind === "event_pickup" ? <ClockCircleIcon size={14} aria-hidden="true" /> : item.kind === "retail_pickup" ? <ClipboardCheckIcon size={14} aria-hidden="true" /> : <TicketIcon size={14} aria-hidden="true" />}
                              </div>
                              <div className="min-w-0 flex-1">
                                <p className="truncate font-semibold text-foreground">{item.item.name}</p>
                                <p className="truncate text-[11px] text-muted-foreground">
                                  {item.outlet.name} · {item.customer.name} · {formatScanTime(item.redeemedAt)}
                                </p>
                                <p className="truncate text-[11px] text-muted-foreground">{redemptionDetails(item.item.details, t)}</p>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                  {mode === "manual" && !result && !scanError && !message && (
                    <div className="vp-stage-tint flex min-h-[220px] flex-col items-center justify-center rounded-[20px] p-6 text-center">
                      <div className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
                        <QrCodeIcon size={20} aria-hidden="true" />
                      </div>
                      <p className="mt-3 text-sm font-semibold text-foreground">{t("ui.scanner.reviewBeforeConfirm")}</p>
                      <p className="mt-1 max-w-xs text-xs text-muted-foreground">{t("ui.scanner.pressEnter")}</p>
                    </div>
                  )}

                  {/* Feedback Alerts */}
                  {scanError && (
                    <div role="alert" className="vp-sheet-up-in flex gap-3 rounded-2xl bg-red-50 p-4 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-200">
                      <ShieldWarningIcon size={18} className="shrink-0 text-red-600 dark:text-red-300" aria-hidden="true" />
                      <span>{scanError}</span>
                    </div>
                  )}
                  {message && (
                    <div role="status" className="vp-sheet-up-in flex gap-3 rounded-2xl bg-emerald-50 p-4 text-sm font-semibold text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-200">
                      <CheckCircleIcon size={18} className="shrink-0 text-emerald-600 dark:text-emerald-300" aria-hidden="true" />
                      <span>{message}</span>
                    </div>
                  )}

                  {/* Resolved Review Card */}
                  {result && (
                    <div role="status" aria-live="assertive" className="vp-scan-lock rounded-[20px] bg-primary/[0.045] p-5 dark:bg-primary/15">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-semibold text-primary">
                          {t("ui.scanner.reviewBeforeConfirm")}
                        </p>
                        <span className="rounded-md bg-card px-2 py-0.5 text-[10px] font-bold uppercase text-primary">
                          {result.kind === "customer_pass" ? (result.orderDisplayId ? t("ui.scanner.orderPassKind") : t("ui.scanner.customerPassKind")) : result.kind === "voucher" ? t("ui.scanner.voucherKind") : result.kind === "food_order" ? t("ui.scanner.foodOrderKind") : result.kind === "event_pickup" ? t("ui.scanner.eventPickupKind") : result.kind === "retail_pickup" ? t("ui.scanner.retailPickupKind") : t("ui.scanner.ticketKind")}
                        </span>
                      </div>

                      {result.kind === "customer_pass" ? (
                        <div className="mt-3 space-y-3">
                          <div>
                            <h2 className="text-lg font-semibold text-foreground">{result.customerName}</h2>
                            <p className="mt-0.5 text-xs text-muted-foreground">
                              {result.stationName}
                              {result.orderDisplayId ? ` · ${result.orderDisplayId}` : ""}
                              {result.pickupDate ? ` · ${result.pickupDate}` : ""}
                            </p>
                          </div>

                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-medium text-muted-foreground">
                              {t("ui.scanner.customerPassSelectedCount", { selected: selectedPassKeys.length, total: result.items.length })}
                            </span>
                            {result.items.length > 1 && (
                              <button
                                type="button"
                                onClick={() => setSelectedPassKeys(
                                  selectedPassKeys.length === result.items.length ? [] : result.items.map((entry) => entry.key),
                                )}
                                className="cursor-pointer font-semibold text-primary hover:underline"
                              >
                                {selectedPassKeys.length === result.items.length
                                  ? t("ui.scanner.customerPassClearSelection")
                                  : t("ui.scanner.customerPassSelectAll")}
                              </button>
                            )}
                          </div>

                          <ul className="max-h-72 space-y-2 overflow-y-auto pr-0.5">
                            {result.items.map((entry) => {
                              const isSelected = selectedPassKeys.includes(entry.key);
                              const kindLabel =
                                entry.kind === "ticket"
                                  ? t("ui.scanner.ticketKind")
                                  : entry.kind === "food_order"
                                    ? t("ui.scanner.foodOrderKind")
                                    : entry.kind === "retail_pickup"
                                      ? t("ui.scanner.retailPickupKind")
                                      : entry.kind === "event_pickup"
                                        ? t("ui.scanner.eventPickupKind")
                                        : t("ui.scanner.voucherKind");
                              const domId = entry.key.replace(/[^a-zA-Z0-9_-]/g, "-");
                              const checkboxId = `pass-item-${domId}`;
                              const entriesInputId = `pass-entries-${domId}`;
                              return (
                                <li
                                  key={entry.key}
                                  className={`rounded-xl border p-3 transition-colors ${isSelected ? "border-primary/40 bg-card" : "border-border bg-card/60 opacity-75"}`}
                                >
                                  <div className="flex items-start gap-2.5">
                                    <input
                                      id={checkboxId}
                                      type="checkbox"
                                      checked={isSelected}
                                      onChange={() => togglePassItem(entry.key)}
                                      disabled={busy}
                                      className="mt-1 size-4 shrink-0 cursor-pointer accent-primary"
                                    />
                                    <div className="min-w-0 flex-1">
                                      <label htmlFor={checkboxId} className="block cursor-pointer">
                                        <div className="flex flex-wrap items-center gap-1.5">
                                          <span className="rounded-md bg-primary/10 px-1.5 py-0.5 text-[10px] font-bold uppercase text-primary">
                                            {kindLabel}
                                          </span>
                                          {entry.kind === "voucher" && (
                                            <span className="font-mono text-[11px] font-semibold text-muted-foreground">{entry.code}</span>
                                          )}
                                          {entry.kind === "food_order" && (
                                            <span className="text-[11px] font-semibold text-primary">
                                              {entry.mode === "dine_in" ? t("ui.scanner.customerFoodMode.dine_in") : t("ui.scanner.customerFoodMode.takeaway")}
                                            </span>
                                          )}
                                        </div>

                                        {entry.kind === "ticket" && (
                                          <div className="mt-1">
                                            <p className="text-sm font-semibold text-foreground">{entry.productName}</p>
                                            {entry.startsAt && <p className="text-xs tabular-nums text-muted-foreground">{sessionTime(entry.startsAt)}</p>}
                                            <OtherDayWarning startsAt={entry.startsAt} />
                                            <p className="text-xs text-muted-foreground">
                                              {t("ui.scanner.ticketProgress", { used: entry.pass.entries_used, total: entry.pass.entry_limit })}
                                            </p>
                                          </div>
                                        )}

                                        {entry.kind === "food_order" && (
                                          <ul className="mt-1 space-y-0.5 text-xs text-foreground">
                                            {entry.items.map((dish) => (
                                              <li key={dish.id}>
                                                {dish.quantity} × {dish.name}{dish.variant ? ` · ${dish.variant}` : ""}
                                              </li>
                                            ))}
                                          </ul>
                                        )}

                                        {entry.kind === "retail_pickup" && (
                                          <div className="mt-1">
                                            <p className="text-sm font-semibold text-foreground">{entry.name}</p>
                                            <p className="text-xs text-muted-foreground">
                                              {t("ui.scanner.retailPickupQuantity", { count: entry.quantity })}
                                              {entry.variant ? ` · ${entry.variant}` : ""}
                                            </p>
                                          </div>
                                        )}

                                        {entry.kind === "event_pickup" && (
                                          <ul className="mt-1 space-y-0.5 text-xs text-foreground">
                                            {entry.items.map((pickupItem) => (
                                              <li key={pickupItem.id}>
                                                {pickupItem.quantity} × {pickupItem.name}{pickupItem.variant ? ` · ${pickupItem.variant}` : ""}
                                              </li>
                                            ))}
                                          </ul>
                                        )}

                                        {entry.kind === "voucher" && (
                                          <div className="mt-1">
                                            <p className="text-sm font-semibold text-foreground">{entry.name}</p>
                                            <p className="text-xs text-muted-foreground">
                                              {t("common:format.label", { text: t("ui.scanner.discount") })} {formatVoucherDiscount(entry.voucherType, entry.discountValue)}
                                            </p>
                                          </div>
                                        )}
                                      </label>

                                      {entry.kind === "ticket" && entry.pass.policy === "group_entry" && (
                                        <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
                                          <label htmlFor={entriesInputId}>{t("ui.scanner.entriesToAdmit")}</label>
                                          <input
                                            id={entriesInputId}
                                            type="number"
                                            inputMode="numeric"
                                            step={1}
                                            min={1}
                                            max={Math.max(1, entry.pass.remaining)}
                                            value={passTicketEntries[entry.key] ?? 1}
                                            disabled={busy || !isSelected || entry.pass.remaining <= 0}
                                            onChange={(event) => {
                                              const parsed = Math.trunc(Number(event.target.value));
                                              const next = Number.isFinite(parsed)
                                                ? Math.min(Math.max(1, entry.pass.remaining), Math.max(1, parsed))
                                                : 1;
                                              setPassTicketEntries((prev) => ({ ...prev, [entry.key]: next }));
                                            }}
                                            className="h-8 w-20 rounded-lg border border-input bg-background px-2 font-semibold text-foreground"
                                          />
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      ) : result.kind === "event_pickup" ? (
                        <div className="mt-3">
                          <h2 className="text-lg font-semibold text-foreground">{t("ui.scanner.eventPickupTitle", { order: result.orderReference ?? result.orderId.slice(0, 8).toUpperCase() })}</h2>
                          <p className="mt-1 text-xs text-muted-foreground">{t("common:format.label", { text: t("ui.scanner.vendor") })} <span className="font-semibold text-foreground">{result.vendorName}</span></p>
                          <p className="text-xs text-muted-foreground">{t("common:format.label", { text: t("ui.scanner.pickupDate") })} <span className="font-semibold text-foreground">{result.pickupDate}</span></p>
                          <ul className="mt-3 space-y-1 text-sm text-foreground">
                            {result.items.map((item) => <li key={item.id}>{item.quantity} × {item.name}{item.variant ? " · " + item.variant : ""}</li>)}
                          </ul>
                        </div>
                      ) : result.kind === "food_order" ? (
                        <div className="mt-3">
                          <h2 className="text-lg font-semibold text-foreground">{t("ui.scanner.foodOrderTitle", { order: result.orderReference ?? result.orderId.slice(0, 8).toUpperCase() })}</h2>
                          <p className="mt-1 text-xs text-muted-foreground">{t("common:format.label", { text: t("ui.scanner.vendor") })} <span className="font-semibold text-foreground">{result.vendorName}</span></p>
                          <p className="text-xs text-muted-foreground">{t("common:format.label", { text: t("ui.scanner.outlet") })} <span className="font-semibold text-foreground">{result.outletName}</span></p>
                          <p className="mt-1 text-sm font-semibold text-primary">{result.mode === "dine_in" ? t("ui.scanner.customerFoodMode.dine_in") : t("ui.scanner.customerFoodMode.takeaway")}</p>
                          <ul className="mt-3 space-y-1 text-sm text-foreground">
                            {result.items.map((item) => <li key={item.id}>{item.quantity} × {item.name}{item.variant ? " · " + item.variant : ""}</li>)}
                          </ul>
                        </div>
                      ) : result.kind === "retail_pickup" ? (
                        <div className="mt-3">
                          <h2 className="text-lg font-semibold text-foreground">{result.name}</h2>
                          <p className="mt-1 text-xs text-muted-foreground">{t("common:format.label", { text: t("ui.scanner.vendor") })} <span className="font-semibold text-foreground">{result.vendorName}</span></p>
                          <p className="text-xs text-muted-foreground">{t("common:format.label", { text: t("ui.scanner.outlet") })} <span className="font-semibold text-foreground">{result.outletName}</span></p>
                          <p className="mt-2 text-sm font-semibold text-primary">{t("ui.scanner.retailPickupQuantity", { count: result.quantity })}</p>
                          {result.variant && <p className="text-xs text-muted-foreground">{result.variant}</p>}
                          <p className="mt-1 font-mono text-xs text-muted-foreground">{t("ui.scanner.orderReference", { order: result.orderReference ?? result.orderId.slice(0, 8).toUpperCase() })}</p>
                        </div>
                      ) : result.kind === "voucher" ? (
                        <div className="mt-3">
                          <h2 className="text-lg font-semibold text-foreground">{result.name}</h2>
                          <div className="mt-1 flex items-center gap-2">
                            <span className="rounded-md bg-card px-2 py-0.5 font-mono text-xs font-bold text-primary">
                              {result.code}
                            </span>
                          </div>
                          <dl className="mt-4 grid grid-cols-2 gap-3 pt-2 text-xs">
                            <div>
                              <dt className="text-muted-foreground">{t("ui.scanner.vendor")}</dt>
                              <dd className="mt-0.5 font-semibold text-foreground">{result.vendorName}</dd>
                            </div>
                            <div>
                              <dt className="text-muted-foreground">{t("ui.scanner.outlet")}</dt>
                              <dd className="mt-0.5 font-semibold text-foreground">{result.outletName}</dd>
                            </div>
                            <div>
                              <dt className="text-muted-foreground">{t("ui.scanner.discount")}</dt>
                              <dd className="mt-0.5 font-semibold text-foreground">{formatVoucherDiscount(result.voucherType, result.discountValue)}</dd>
                            </div>
                          </dl>
                        </div>
                      ) : (
                        <div className="mt-3">
                          <h2 className="text-lg font-semibold text-foreground">{result.productName}</h2>
                          <p className="mt-1 text-xs text-muted-foreground">{t("common:format.label", { text: t("ui.scanner.vendor") })} <span className="font-semibold text-foreground">{result.vendorName}</span></p>
                          <p className="text-xs text-muted-foreground">{t("common:format.label", { text: t("ui.scanner.outlet") })} <span className="font-semibold text-foreground">{result.outletName}</span></p>
                          {result.customerName && <p className="text-xs text-muted-foreground">{t("common:format.label", { text: t("ui.redemptions.table.customer") })} <span className="font-semibold text-foreground">{result.customerName}</span></p>}
                          {result.startsAt && <p className="text-xs text-muted-foreground">{t("common:format.label", { text: t("ui.scanner.sessionTime") })} <span className="font-semibold tabular-nums text-foreground">{sessionTime(result.startsAt)}</span></p>}
                          {result.bookingReference && <p className="mt-1 font-mono text-xs text-muted-foreground">{result.bookingReference}</p>}
                          <OtherDayWarning startsAt={result.startsAt} />
                          <div className="mt-4 grid grid-cols-2 gap-3 pt-2 text-xs">
                            <div>
                              <p className="text-muted-foreground">{t("ui.scanner.remaining")}</p>
                              <p className="mt-0.5 text-base font-bold tabular-nums text-primary">
                                {ticketRemaining ?? 0}
                              </p>
                              <p className="mt-1 text-[11px] text-muted-foreground">
                                {t("ui.scanner.ticketProgress", { used: result.pass?.entries_used ?? 0, total: result.pass?.entry_limit ?? result.quantity })}
                              </p>
                            </div>
                            {result.pass?.policy === 'group_entry' ? (
                              <label className="text-muted-foreground">
                                <span>{t("ui.scanner.entriesToAdmit")}</span>
                                <input
                                  type="number"
                                  min={1}
                                  max={ticketRemaining ?? 1}
                                  value={entriesToAdmit}
                                  onChange={(event) => setEntriesToAdmit(Math.min(ticketRemaining ?? 1, Math.max(1, Number(event.target.value) || 1)))}
                                  className="mt-1 h-9 w-full rounded-lg border border-input bg-card px-2 font-semibold text-foreground"
                                />
                              </label>
                            ) : (
                              <div className="text-muted-foreground">
                                <p>{result.pass?.policy === 'multi_entry' ? t('ui.scanner.multiEntryPass') : t('ui.scanner.singleEntryPass')}</p>
                                <p className="mt-1 text-sm font-semibold text-foreground">{t('ui.scanner.oneEntryPerScan')}</p>
                              </div>
                            )}
                          </div>
                          {result.pass?.policy === "multi_entry" && result.pass.valid_until && <p className="mt-3 text-xs text-muted-foreground">{t("ui.scanner.passExpires", { date: new Date(result.pass.valid_until).toLocaleDateString(displayDateLocale(i18n?.language)) })}</p>}
                        </div>
                      )}

                      <div className="mt-5 space-y-2">
                        <button
                          type="button"
                          onClick={() => void confirm()}
                          disabled={busy || (result.kind === "customer_pass" && selectedPassKeys.length === 0)}
                          className="vp-btn-primary inline-flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold outline-none disabled:pointer-events-none disabled:opacity-50"
                        >
                          {busy ? <RefreshIcon size={16} className="animate-spin" aria-hidden="true" /> : <CheckCircleIcon size={16} aria-hidden="true" />}
                          <span>{result.kind === "customer_pass" ? t("ui.scanner.confirmCustomerPass", { count: selectedPassKeys.length }) : result.kind === "retail_pickup" ? t("ui.scanner.confirmRetailPickup") : result.kind === "food_order" ? t("ui.scanner.confirmFoodOrder") : t("ui.scanner.confirm")}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setResult(null);
                            setSelectedPassKeys([]);
                            setPassTicketEntries({});
                            setManualValue("");
                          }}
                          disabled={busy}
                          className="w-full cursor-pointer rounded-full py-2 text-xs font-semibold text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
                        >
                          {t("ui.scanner.cancel")}
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                <p className="pt-2 text-xs text-muted-foreground">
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
              <h3 className="text-[1.0625rem] font-semibold tracking-[-0.018em] text-foreground">{t("ui.scanner.historyTab", "Recent Scans")}</h3>
            </div>

            {recentLogs.length === 0 ? (
              <div className="rounded-[20px] bg-[var(--vp-surface-tint,rgba(15,27,76,0.026))] py-14 text-center text-sm text-muted-foreground dark:bg-white/[0.032]">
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
                          <div className="flex min-w-0 items-center gap-2 text-xs">
                            <VendorCustomerAvatar
                              name={item.customer.name}
                              src={item.customer.avatarUrl}
                              size="sm"
                            />
                            <span className="min-w-0 truncate font-semibold text-foreground">{item.customer.name}</span>
                          </div>
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-50 dark:bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-200">
                            <StarsMinimalisticIcon size={10} aria-hidden="true" />
                            <span>{t("ui.scanner.verified")}</span>
                          </span>
                        </div>
                      }
                    >
                      {item.item.code && (
                        <div className="flex items-center gap-1 font-mono text-xs font-semibold text-muted-foreground">
                          <span className="break-all">{item.item.code}</span>
                          <VendorCopyButton
                            value={item.item.code}
                            label={t("ui.vouchers.copyCode")}
                            copiedLabel={t("ui.vouchers.copied")}
                            alwaysVisible
                          />
                        </div>
                      )}
                      <p className="break-words text-sm text-muted-foreground">{redemptionDetails(item.item.details, t)}</p>
                    </VendorMobileRecordCard>
                  ))}
                </div>
                <div className="hidden overflow-x-auto md:block">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-border bg-transparent text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
                      <tr>
                        <th className="px-2 py-3">{t("ui.redemptions.table.time")}</th>
                        <th className="px-4 py-3">{t("ui.redemptions.table.type")}</th>
                        <th className="px-4 py-3">{t("ui.redemptions.table.item")}</th>
                        <th className="px-4 py-3">{t("ui.redemptions.table.customer")}</th>
                        <th className="px-2 py-3 text-right">{t("ui.vouchers.status")}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {recentLogs.map((item) => (
                        <tr key={item.id} className="group vp-row-interactive">
                          <td className="whitespace-nowrap px-2 py-3.5 tabular-nums text-muted-foreground">
                            {formatScanTime(item.redeemedAt)}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3.5">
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
                          <td className="px-4 py-3.5 font-semibold text-foreground">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span>{item.item.name}</span>
                              {item.item.code && (
                                <span className="inline-flex items-center gap-1 whitespace-nowrap font-mono text-[11px] text-muted-foreground">
                                  <span>{item.item.code}</span>
                                  <VendorCopyButton
                                    value={item.item.code}
                                    label={t("ui.vouchers.copyCode")}
                                    copiedLabel={t("ui.vouchers.copied")}
                                  />
                                </span>
                              )}
                            </div>
                            <p className="mt-1 font-normal text-muted-foreground">{redemptionDetails(item.item.details, t)}</p>
                          </td>
                          <td className="px-4 py-3.5">
                            <span className="inline-flex items-center gap-2">
                              <VendorCustomerAvatar
                                name={item.customer.name}
                                src={item.customer.avatarUrl}
                                size="sm"
                              />
                              <span className="font-medium text-foreground">{item.customer.name}</span>
                            </span>
                          </td>
                          <td className="whitespace-nowrap px-2 py-3.5 text-right">
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 dark:bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-200">
                              <StarsMinimalisticIcon size={10} aria-hidden="true" />
                              <span>{t("ui.scanner.verified")}</span>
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
