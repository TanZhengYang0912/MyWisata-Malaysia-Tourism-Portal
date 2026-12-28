"use client";

import { useEffect, useState } from "react";
import { RefreshIcon } from "@solar-icons/react/linear/refresh";
import { useTranslation } from "react-i18next";
import { RedemptionScanner } from "@/components/vendor/redemption-scanner";
import { useAuth } from "@/hooks/use-auth";
import { outletIdLabel } from "@/lib/outlet-display";
import type { ScannerCapabilities } from "@/lib/vendor/scanner-capabilities";

type Outlet = { id: string; name: string };

export default function VendorScannerPage() {
  const { t } = useTranslation("vendor");
  const { user, loading: authLoading, isEventVendor } = useAuth();
  const vendorId = user?.activeVendorId;
  const activeOutletIdsKey = user?.activeOutletIds?.join("|") ?? "";
  const [outlets, setOutlets] = useState<Outlet[]>([]);
  const [capabilities, setCapabilities] = useState<ScannerCapabilities | undefined>(undefined);
  const [outletsLoading, setOutletsLoading] = useState(true);
  const [outletsError, setOutletsError] = useState(false);

  useEffect(() => {
    // Event vendors have no outlets; they only scan event pickups.
    if (authLoading || isEventVendor) return;
    if (!vendorId) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setOutletsLoading(false);
      return;
    }
    let active = true;
    const assignedOutlets = activeOutletIdsKey
      .split("|")
      .filter(Boolean)
      .map((id) => ({ id, name: user?.activeOutletName ?? outletIdLabel(id) }));
    setOutletsLoading(true);
    setOutletsError(false);
    fetch(`/api/vendors/${vendorId}/outlets?view=booking_metadata&pageSize=200&sort=name&includeCapabilities=1`, { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("outlet_load_failed");
        return response.json() as Promise<{ data?: { items?: Outlet[]; scannerCapabilities?: ScannerCapabilities } }>;
      })
      .then((payload) => {
        if (!active) return;
        const loadedOutlets = (payload.data?.items ?? []).map((outlet) => ({ id: outlet.id, name: outlet.name }));
        const availableOutlets = loadedOutlets.length ? loadedOutlets : assignedOutlets;
        setOutlets(availableOutlets);
        setCapabilities(payload.data?.scannerCapabilities);
        setOutletsError(availableOutlets.length === 0);
      })
      .catch(() => {
        if (!active) return;
        setOutlets(assignedOutlets);
        setCapabilities(undefined);
        setOutletsError(assignedOutlets.length === 0);
      })
      .finally(() => { if (active) setOutletsLoading(false); });
    return () => { active = false; };
  }, [activeOutletIdsKey, authLoading, isEventVendor, user?.activeOutletName, vendorId]);

  if (authLoading) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center gap-2 text-sm text-muted-foreground" role="status" aria-live="polite">
        <RefreshIcon size={18} className="animate-spin" aria-hidden="true" />
        {t("builder.loading")}
      </div>
    );
  }

  if (!vendorId) {
    return <p className="mx-auto max-w-xl px-4 py-16 text-center text-sm text-muted-foreground" role="alert">{t("ui.scanner.noVendor")}</p>;
  }

  if (isEventVendor) return <RedemptionScanner vendorId={vendorId} outlets={[]} />;

  if (outletsLoading) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center gap-2 text-sm text-muted-foreground" role="status" aria-live="polite">
        <RefreshIcon size={18} className="animate-spin" aria-hidden="true" />
        {t("ui.scanner.loadingOutlets")}
      </div>
    );
  }

  if (outletsError || outlets.length === 0) {
    return <p className="mx-auto max-w-xl px-4 py-16 text-center text-sm text-muted-foreground" role="alert">{t("ui.scanner.outletsUnavailable")}</p>;
  }

  return <RedemptionScanner vendorId={vendorId} outlets={outlets} capabilities={capabilities} />;
}
