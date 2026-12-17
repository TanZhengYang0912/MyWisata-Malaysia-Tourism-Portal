"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ChevronRight, Store } from "lucide-react";
import { useTranslation } from "react-i18next";
import { StatusBadge } from "@/components/ui/badge";

export type BoothRow = {
  id: string; locationId: string; vendorName: string; status: string;
  stallNumber: string; requestedStallNumber: string | null; createdAt: string;
};

/**
 * Booth registrations of one event, loaded lazily: one bounded request (500 rows, `truncated` flag) on the first
 * ensureLoaded() of this hook instance, shared by every location's list. reload() runs after a review changes a booth.
 */
export function useEventBooths(campaignId: string) {
  const [rows, setRows] = useState<BoothRow[] | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [failed, setFailed] = useState(false);
  const started = useRef(false);
  const inFlight = useRef<AbortController | null>(null);

  const reload = useCallback(async () => {
    inFlight.current?.abort();
    const controller = new AbortController();
    inFlight.current = controller;
    try {
      const response = await fetch(`/api/admin/promotion-campaigns/${campaignId}/registrations`, { cache: "no-store", signal: controller.signal });
      const body = await response.json().catch(() => null) as { data?: { registrations: BoothRow[]; truncated: boolean } } | null;
      if (!response.ok || !body?.data) throw new Error(`booths ${response.status}`);
      setRows(body.data.registrations);
      setTruncated(body.data.truncated);
      setFailed(false);
    } catch (error) {
      if (controller.signal.aborted) return;
      console.error("[admin-events] booth registrations failed", error);
      setFailed(true);
    }
  }, [campaignId]);

  const ensureLoaded = useCallback(() => {
    if (started.current) return;
    started.current = true;
    void reload();
  }, [reload]);

  useEffect(() => () => inFlight.current?.abort(), []);

  return { rows, failed, truncated, ensureLoaded, reload };
}

export type EventBooths = ReturnType<typeof useEventBooths>;

/** One location's "Booths (n)" toggle and list; collapsed until the admin opens it. */
export function LocationBooths({ locationId, count, pending, source, onOpen }: {
  locationId: string;
  count: number;
  pending: number;
  source: EventBooths;
  onOpen: (registrationId: string) => void;
}) {
  const { t } = useTranslation("admin");
  const { t: tCommon } = useTranslation("common");
  const [open, setOpen] = useState(false);
  if (count === 0) return null;
  const booths = source.rows?.filter((row) => row.locationId === locationId) ?? null;

  return (
    <div className="border-t border-border">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => { if (!open) source.ensureLoaded(); setOpen(!open); }}
        className="flex w-full items-center gap-2 px-3.5 py-2 pl-12 text-left text-[12.5px] font-semibold text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/30"
      >
        <ChevronRight size={14} aria-hidden="true" className={`shrink-0 transition-transform motion-reduce:transition-none ${open ? "rotate-90" : ""}`} />
        <Store size={14} aria-hidden="true" className="shrink-0" />
        {t("promotionCampaigns.booths.toggle", { count })}
        {pending > 0 && <span className="rounded-full bg-amber-100 px-1.5 text-[11px] font-semibold text-amber-900 dark:bg-amber-500/15 dark:text-amber-200"><span aria-hidden="true">{pending}</span><span className="sr-only">{t("promotionCampaigns.booths.pending", { count: pending })}</span></span>}
      </button>
      {open && (
        <div className="px-3.5 pb-2 pl-12">
          {source.failed ? (
            <p role="alert" className="py-2 text-sm text-destructive">{t("eventRegistrations.errors.load")}</p>
          ) : booths === null ? (
            <div className="space-y-2 py-2">
              <p role="status" className="sr-only">{t("eventRegistrations.loading")}</p>
              {[0, 1].map((row) => <div key={row} aria-hidden="true" className="h-8 animate-pulse rounded-lg bg-muted motion-reduce:animate-none" />)}
            </div>
          ) : (
            <ul className="divide-y divide-border">
              {booths.map((booth) => (
                <li key={booth.id}>
                  <Link
                    href={`/admin/event-registrations/${booth.id}`}
                    // A plain click reviews in the dialog; new-tab clicks still open the detail page.
                    onClick={(event) => { if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return; event.preventDefault(); onOpen(booth.id); }}
                    className="vp-row-interactive -mx-2 grid grid-cols-[minmax(0,1fr)_auto_auto_16px] items-center gap-3 rounded-lg px-2 py-2"
                  >
                    <span className="truncate text-sm font-medium text-foreground">{booth.vendorName}</span>
                    <span className="text-xs text-muted-foreground">
                      {booth.status === "approved" ? t("eventRegistrations.stallLabel", { number: booth.stallNumber }) : t("eventRegistrations.preferredStall", { number: booth.requestedStallNumber || t("eventRegistrations.adminAllocate") })}
                    </span>
                    <StatusBadge status={booth.status} />
                    <ChevronRight size={14} aria-hidden="true" className="text-muted-foreground" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {source.truncated && (
            <p className="pt-1 text-xs text-muted-foreground">
              {t("promotionCampaigns.booths.truncated")} <Link href="/admin/event-registrations" className="font-medium text-primary underline-offset-4 hover:underline">{tCommon("actions.viewAll")}</Link>
            </p>
          )}
        </div>
      )}
    </div>
  );
}
