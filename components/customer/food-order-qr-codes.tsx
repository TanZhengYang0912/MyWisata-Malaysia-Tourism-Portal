"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Clock3, MapPin, RefreshCw, UtensilsCrossed } from "lucide-react";
import QRCode from "qrcode";
import { useTranslation } from "react-i18next";
import { CustomerQrPassCard } from "@/components/customer/customer-qr-pass-card";
import { CustomerQrPassSection } from "@/components/customer/customer-qr-pass-section";
import { PickupCodeCopy } from "@/components/customer/pickup-code-copy";
import { EnlargeableQrCode } from "@/components/customer/enlargeable-qr-code";
import { getCustomerPassQrOptions } from "@/lib/customer/pass-qr-options";

type FoodOrderPass = {
  outletId: string;
  outletName: string;
  vendorName: string;
  mode: "dine_in" | "takeaway";
  status: "pending" | "checked_in" | "fulfilled";
  items: { name: string; variant: string | null; quantity: number }[];
  foodToken: string;
  foodCode: string | null;
  orderPickup?: boolean;
};
type FoodOrderPassDisplay = FoodOrderPass & { qr: string };

export function FoodOrderQrCodes({
  orderId,
  passes: controlledPasses,
  onRefresh,
  parentRefreshing = false,
  embedded = false,
  hideAction = false,
  orderQrShown = false,
}: {
  orderId: string;
  passes?: FoodOrderPassDisplay[];
  onRefresh?: () => void;
  parentRefreshing?: boolean;
  embedded?: boolean;
  hideAction?: boolean;
  /** The order page shows one order QR for food and retail; point pending cards to it. */
  orderQrShown?: boolean;
}) {
  const { t } = useTranslation("customer");
  const [passes, setPasses] = useState<FoodOrderPassDisplay[]>([]);
  const [refreshing, setRefreshing] = useState(false);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const response = await fetch("/api/customer/orders/" + encodeURIComponent(orderId) + "/qr-passes", { cache: "no-store" });
      const payload = await response.json() as { data?: { foodOrders?: FoodOrderPass[] } };
      if (!response.ok) {
        setPasses([]);
        return;
      }
      const next = await Promise.all((payload.data?.foodOrders ?? []).map(async (pass) => {
        if (pass.status !== "pending" || !pass.foodCode) return { ...pass, qr: "" };
        return { ...pass, qr: await QRCode.toDataURL(pass.foodCode.replace(/-/g, ""), getCustomerPassQrOptions(512)) };
      }));
      setPasses(next);
    } catch {
      setPasses([]);
    } finally {
      setRefreshing(false);
    }
  }, [orderId]);

  useEffect(() => {
    if (controlledPasses !== undefined) return;
    let active = true;
    const load = async () => { if (active) await refresh(); };
    const onVisibility = () => { if (document.visibilityState === "visible") void load(); };
    void load();
    window.addEventListener("focus", load);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      active = false;
      window.removeEventListener("focus", load);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [controlledPasses, refresh]);

  const visiblePasses = controlledPasses ?? passes;
  if (visiblePasses.length === 0) return null;

  const isBusy = onRefresh ? parentRefreshing : refreshing;

  return (
    <CustomerQrPassSection
      headingId="food-order-qr-heading"
      title={t("ui.booking.foodOrderQrTitle")}
      tone="food"
      icon={<UtensilsCrossed size={16} aria-hidden="true" />}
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
      <div>
        {visiblePasses.map((pass) => {
          const statusPresentation = pass.status === "fulfilled"
            ? { Icon: CheckCircle2, dot: "bg-emerald-500", text: "text-emerald-700 dark:text-emerald-300", bg: "bg-emerald-50/90 dark:bg-emerald-950/40" }
            : pass.status === "checked_in"
              ? { Icon: MapPin, dot: "bg-blue-500", text: "text-blue-700 dark:text-blue-300", bg: "bg-blue-50/90 dark:bg-blue-950/40" }
              : { Icon: Clock3, dot: "bg-amber-500", text: "text-amber-700 dark:text-amber-300", bg: "bg-amber-50/90 dark:bg-amber-950/40" };

          return (
            <CustomerQrPassCard
              key={pass.outletId}
              title={pass.outletName}
              mobileStacked
              qr={pass.status === "pending" && pass.foodCode && pass.qr
                ? <EnlargeableQrCode src={pass.qr} alt={t("ui.booking.foodOrderQrAlt", { outlet: pass.outletName })} />
                : <div className="flex w-full flex-col items-center justify-center gap-1.5 py-6 text-center text-xs text-muted-foreground">
                    <statusPresentation.Icon size={18} aria-hidden="true" className={statusPresentation.text} />
                    <span className="max-w-[12ch] leading-snug">{t(orderQrShown && pass.status === "pending" && pass.orderPickup ? "ui.pickupPasses.useOrderQr" : "ui.pickupPasses.noActiveQr")}</span>
                  </div>}
            >
              <p className="text-xs font-medium text-primary">{pass.mode === "dine_in" ? t("ui.checkout.foodModes.dine_in") : t("ui.checkout.foodModes.takeaway")}</p>
              <ul className="mt-2.5 space-y-1 text-sm text-foreground">
                {pass.items.map((item, index) => <li key={item.name + index}>{item.quantity} × {item.name}{item.variant ? " · " + item.variant : ""}</li>)}
              </ul>
              {pass.status === "pending" && pass.foodCode && <PickupCodeCopy code={pass.foodCode} />}
              <div
                role="status"
                className={`mt-4 inline-flex max-w-full items-center gap-2 rounded-full px-3 py-1 text-xs font-medium ${statusPresentation.bg} ${statusPresentation.text}`}
              >
                <span className={`size-1.5 shrink-0 rounded-full ${statusPresentation.dot}`} aria-hidden="true" />
                <span>{t(`ui.booking.foodOrderStatus.${pass.status}`)}</span>
              </div>
            </CustomerQrPassCard>
          );
        })}
      </div>
    </CustomerQrPassSection>
  );
}
