"use client";

import { useCallback, useEffect, useState } from "react";
import { CalendarDays, CheckCircle2, Clock3, RefreshCw, Store } from "lucide-react";
import QRCode from "qrcode";
import { useTranslation } from "react-i18next";
import { CustomerQrPassCard } from "@/components/customer/customer-qr-pass-card";
import { CustomerQrPassSection } from "@/components/customer/customer-qr-pass-section";
import { PickupCodeCopy } from "@/components/customer/pickup-code-copy";
import { EnlargeableQrCode } from "@/components/customer/enlargeable-qr-code";
import { getCustomerPassQrOptions } from "@/lib/customer/pass-qr-options";
import { DEFAULT_LOCALE, isAppLocale } from "@/lib/i18n/locale";
import { formatEventDate } from "@/lib/promotion-campaigns/locations";

type EventPickupPass = {
  vendorName: string;
  pickupDate: string;
  /** "Location · 10:00–11:00" snapshots, one per pickup window in this group. */
  pickupLabels: string[];
  status: "pending" | "collected";
  items: { name: string; quantity: number }[];
  eventToken: string;
  eventCode: string | null;
};
type EventPickupPassDisplay = EventPickupPass & { qr: string };

/** QR codes for collecting event reservations — one per stall and pickup date, valid on that date only. */
export function EventPickupQrCodes({
  orderId,
  passes: controlledPasses,
  onRefresh,
  parentRefreshing = false,
  embedded = false,
  hideAction = false,
}: {
  orderId: string;
  passes?: EventPickupPassDisplay[];
  onRefresh?: () => void;
  parentRefreshing?: boolean;
  embedded?: boolean;
  hideAction?: boolean;
}) {
  const { t, i18n } = useTranslation("customer");
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const [passes, setPasses] = useState<EventPickupPassDisplay[]>([]);

  const refresh = useCallback(async () => {
    try {
      const response = await fetch("/api/customer/orders/" + encodeURIComponent(orderId) + "/qr-passes", { cache: "no-store" });
      const payload = await response.json() as { data?: { eventPickups?: EventPickupPass[] } };
      if (!response.ok) {
        setPasses([]);
        return;
      }
      setPasses(await Promise.all((payload.data?.eventPickups ?? []).map(async (pass) => pass.status === "pending" && pass.eventCode
        ? { ...pass, qr: await QRCode.toDataURL(pass.eventCode.replace(/-/g, ""), getCustomerPassQrOptions(512)) }
        : { ...pass, qr: "" })));
    } catch {
      setPasses([]);
    }
  }, [orderId]);

  useEffect(() => {
    if (controlledPasses !== undefined) return;
    const load = () => { void refresh(); };
    load();
    window.addEventListener("focus", load);
    return () => window.removeEventListener("focus", load);
  }, [controlledPasses, refresh]);

  const visiblePasses = controlledPasses ?? passes;
  if (visiblePasses.length === 0) return null;

  const isBusy = onRefresh ? parentRefreshing : false;

  return (
    <CustomerQrPassSection
      headingId="event-pickup-qr-heading"
      title={t("ui.eventPickup.title")}
      tone="event"
      icon={<Store size={16} aria-hidden="true" />}
      count={visiblePasses.length}
      embedded={embedded}
      action={hideAction ? undefined : (
        <button
          type="button"
          onClick={() => onRefresh ? onRefresh() : void refresh()}
          disabled={isBusy}
          className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-slate-200/90 bg-white px-3 text-xs font-medium text-foreground shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition hover:border-slate-300 hover:bg-slate-50 disabled:opacity-50 dark:border-border dark:bg-secondary/60 dark:hover:bg-secondary"
        >
          <RefreshCw size={13} aria-hidden="true" className={isBusy ? "animate-spin" : ""} />
          <span>{t("ui.pickupPasses.refresh")}</span>
        </button>
      )}
    >
      {visiblePasses.map((pass) => {
        const collected = pass.status === "collected";
        const collectible = pass.status === "pending" && Boolean(pass.eventCode);
        const date = formatEventDate(pass.pickupDate, locale);
        return (
          <CustomerQrPassCard
            key={pass.eventToken}
            title={pass.pickupLabels.join(", ")}
            mobileStacked
            qr={
              collectible && pass.qr
                ? <EnlargeableQrCode src={pass.qr} alt={t("ui.eventPickup.qrAlt", { date })} />
                : <div className="flex w-full flex-col items-center justify-center gap-1.5 py-6 text-center text-xs text-muted-foreground">
                    {collected
                      ? <CheckCircle2 size={18} aria-hidden="true" className="text-emerald-600 dark:text-emerald-400" />
                      : <Clock3 size={18} aria-hidden="true" className="text-muted-foreground" />}
                    <span className="max-w-[12ch] leading-snug">{t("ui.pickupPasses.noActiveQr")}</span>
                  </div>
            }
          >
            <p className="flex items-center gap-1.5 text-xs font-medium text-primary"><CalendarDays size={13} aria-hidden="true" />{date}</p>
            <ul className="mt-2.5 space-y-1 text-sm text-foreground">
              {pass.items.map((item, index) => <li key={item.name + index}>{item.quantity} × {item.name}</li>)}
            </ul>
            {collectible && pass.eventCode && <PickupCodeCopy code={pass.eventCode} />}
            <div
              role="status"
              className={`mt-4 inline-flex max-w-full items-center gap-2 rounded-full px-3 py-1 text-xs font-medium ${collected
                ? "bg-emerald-50/90 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"
                : "bg-amber-50/90 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300"}`}
            >
              <span className={`size-1.5 shrink-0 rounded-full ${collected ? "bg-emerald-500" : "bg-amber-500"}`} aria-hidden="true" />
              <span>{t(`ui.eventPickup.status.${pass.status}`)}</span>
            </div>
          </CustomerQrPassCard>
        );
      })}
    </CustomerQrPassSection>
  );
}
