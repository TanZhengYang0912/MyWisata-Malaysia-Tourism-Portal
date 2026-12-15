"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useTranslation } from "react-i18next";
import { EventRegistrationReview } from "@/components/admin/event-registration-review";
import { StatusBadge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";

type BoothRow = {
  id: string; locationId: string; vendorName: string; status: string;
  stallNumber: string; requestedStallNumber: string | null; createdAt: string;
};

/** Booth registrations of one event, grouped by location; rows review in a dialog. */
export function EventBoothsPane({ campaignId, locations, onChanged }: {
  campaignId: string;
  locations: readonly { id: string; name: string }[];
  onChanged: () => void;
}) {
  const { t } = useTranslation("admin");
  const { t: tCommon } = useTranslation("common");
  const [rows, setRows] = useState<BoothRow[] | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [failed, setFailed] = useState(false);
  const [reviewId, setReviewId] = useState<string | null>(null);

  // ponytail: refetched each time the pane opens (one bounded request), no per-event cache.
  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch(`/api/admin/promotion-campaigns/${campaignId}/registrations`, { cache: "no-store", signal });
      const body = await response.json().catch(() => null) as { data?: { registrations: BoothRow[]; truncated: boolean } } | null;
      if (!response.ok || !body?.data) throw new Error(`booths ${response.status}`);
      setRows(body.data.registrations);
      setTruncated(body.data.truncated);
      setFailed(false);
    } catch (error) {
      if (signal?.aborted) return;
      console.error("[admin-events] booth registrations failed", error);
      setFailed(true);
    }
  }, [campaignId]);

  useEffect(() => {
    const controller = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  if (failed) return <p role="alert" className="text-sm text-destructive">{t("eventRegistrations.errors.load")}</p>;
  if (rows === null) return <p role="status" className="text-sm text-muted-foreground">{t("eventRegistrations.loading")}</p>;
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">{t("promotionCampaigns.booths.empty")}</p>;

  return (
    <div className="space-y-4">
      {locations.map((location) => {
        const booths = rows.filter((row) => row.locationId === location.id);
        if (booths.length === 0) return null;
        return (
          <section key={location.id} aria-label={location.name}>
            <h4 className="mb-1.5 text-xs font-semibold text-muted-foreground">{location.name}</h4>
            <ul className="divide-y divide-border">
              {booths.map((booth) => (
                <li key={booth.id}>
                  <Link
                    href={`/admin/event-registrations/${booth.id}`}
                    // A plain click reviews in a dialog; new-tab clicks still open the detail page.
                    onClick={(event) => { if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return; event.preventDefault(); setReviewId(booth.id); }}
                    className="vp-row-interactive -mx-2 flex items-center gap-3 rounded-lg px-2 py-2.5"
                  >
                    <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{booth.vendorName}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {booth.status === "approved" ? t("eventRegistrations.stallLabel", { number: booth.stallNumber }) : t("eventRegistrations.preferredStall", { number: booth.requestedStallNumber || t("eventRegistrations.adminAllocate") })}
                    </span>
                    <StatusBadge status={booth.status} className="shrink-0" />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      {truncated && (
        <p className="text-xs text-muted-foreground">
          {t("promotionCampaigns.booths.truncated")} <Link href="/admin/event-registrations" className="font-medium text-primary underline-offset-4 hover:underline">{tCommon("actions.viewAll")}</Link>
        </p>
      )}
      <Dialog open={Boolean(reviewId)} onOpenChange={(open) => { if (!open) setReviewId(null); }}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain sm:max-w-4xl">
          <DialogTitle className="sr-only">{t("eventRegistrations.reviewHeading")}</DialogTitle>
          {reviewId && <EventRegistrationReview id={reviewId} onDone={() => { void load(); onChanged(); }} />}
        </DialogContent>
      </Dialog>
    </div>
  );
}
