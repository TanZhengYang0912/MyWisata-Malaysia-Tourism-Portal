"use client";

import { useCallback, useEffect, useState } from "react";
import { CalendarIcon } from "@solar-icons/react/linear/calendar";
import { RefreshIcon } from "@solar-icons/react/linear/refresh";
import { Shop2Icon } from "@solar-icons/react/linear/shop-2";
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
      icon={<Shop2Icon size={15} aria-hidden="true" />}
      count={visiblePasses.length}
      embedded={embedded}
      action={hideAction ? undefined : (
        <button
          type="button"
          aria-label={`${t("ui.pickupPasses.refresh")} ${t("ui.eventPickup.title")}`}
          onClick={() => onRefresh ? onRefresh() : void refresh()}
          disabled={isBusy}
          className="group inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-full bg-muted/80 px-3.5 text-xs font-medium text-muted-foreground transition-[background-color,color,transform] duration-150 ease-[cubic-bezier(0.2,0,0,1)] hover:bg-secondary hover:text-foreground active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:opacity-50 motion-reduce:transform-none sm:min-h-8 sm:px-3 dark:bg-secondary/70 dark:hover:bg-secondary"
        >
          <RefreshIcon
            size={13}
            aria-hidden="true"
            className={isBusy ? "animate-spin motion-reduce:animate-none" : "transition-transform duration-200 group-hover:rotate-45 motion-reduce:transform-none"}
          />
          <span>{t("ui.pickupPasses.refresh")}</span>
        </button>
      )}
    >
      {visiblePasses.map((pass) => {
        const collected = pass.status === "collected";
        const collectible = pass.status === "pending" && Boolean(pass.eventCode);
        const date = formatEventDate(pass.pickupDate, locale);
        const locationTitle = pass.pickupLabels.join(", ");
        const passLabel = locationTitle ? `${locationTitle} · ${date}` : t("ui.eventPickup.qrAlt", { date });
        return (
          <CustomerQrPassCard
            key={pass.eventToken}
            title={locationTitle}
            qr={
              collectible && pass.qr
                ? <EnlargeableQrCode src={pass.qr} alt={t("ui.eventPickup.qrAlt", { date })} passLabel={passLabel} />
                : null
            }
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-primary">
                <CalendarIcon size={13} aria-hidden="true" className="shrink-0" />
                <span>{date}</span>
              </span>
              <span
                role="status"
                className={`inline-flex max-w-full items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${collected
                  ? "bg-emerald-500/12 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
                  : "bg-amber-500/12 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300"}`}
              >
                <span className={`size-1.5 shrink-0 rounded-full ${collected ? "bg-emerald-500 dark:bg-emerald-400" : "bg-amber-500 dark:bg-amber-400"}`} aria-hidden="true" />
                <span>{t(`ui.eventPickup.status.${pass.status}`)}</span>
              </span>
            </div>
            <ul className="mt-2 space-y-0.5 text-sm text-foreground">
              {pass.items.map((item, index) => (
                <li key={item.name + index} className="leading-snug">
                  <span className="font-medium tabular-nums">{item.quantity} ×</span> {item.name}
                </li>
              ))}
            </ul>
            {collectible && pass.eventCode && (
              <div className="[&>div]:mt-2.5">
                <PickupCodeCopy code={pass.eventCode} />
              </div>
            )}
          </CustomerQrPassCard>
        );
      })}
    </CustomerQrPassSection>
  );
}
