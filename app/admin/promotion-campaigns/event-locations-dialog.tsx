"use client";

import { useCallback, useRef, useState } from "react";
import { X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { EventRegistrationReview } from "@/components/admin/event-registration-review";
import { useAppDialog } from "@/components/providers/app-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { LocationBooths, useEventBooths } from "./event-booths-pane";
import { EventLocationsEditor, type EditableLocation, type LocationDefaults } from "./event-locations-editor";

/**
 * One event's locations with their booth lists. A booth review replaces the list inside the same frame (Back returns
 * to it); the editor stays mounted while hidden so open booth lists and scroll survive. Mount it only while open
 * (keyed by event) so the booth list is fetched at most once per opening.
 */
export function EventLocationsDialog({ campaign, onClose, locations, defaults, disabled, onChanged, onDraftChange }: {
  campaign: { id: string; title: string };
  onClose: () => void;
  locations: EditableLocation[];
  defaults: LocationDefaults;
  disabled: boolean;
  onChanged: () => Promise<void>;
  onDraftChange: (open: boolean) => void;
}) {
  const { t } = useTranslation("admin");
  const { t: tCommon } = useTranslation("common");
  const { confirm } = useAppDialog();
  const booths = useEventBooths(campaign.id);
  const [reviewId, setReviewId] = useState<string | null>(null);
  const draftOpen = useRef(false);
  const menuOpen = useRef(false);

  const trackDraft = useCallback((open: boolean) => {
    draftOpen.current = open;
    onDraftChange(open);
  }, [onDraftChange]);

  async function requestClose() {
    if (draftOpen.current && !await confirm(t("promotionCampaigns.form.discardConfirm"))) return;
    onClose();
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) void requestClose(); }}>
      <DialogContent
        hideCloseButton
        // Escape first closes an open ⋯ menu (its own listener), not the whole dialog.
        onEscapeKeyDown={(event) => { if (menuOpen.current) event.preventDefault(); }}
        className="flex h-[min(660px,calc(100dvh-2rem))] max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl"
      >
        {reviewId && (
          <div className="flex min-h-0 flex-1 flex-col">
            <DialogTitle className="sr-only">{t("promotionCampaigns.locations.title")}</DialogTitle>
            <EventRegistrationReview
              id={reviewId}
              layout="dialog"
              backLabel={t("promotionCampaigns.locations.back")}
              onBack={() => setReviewId(null)}
              onDone={() => { void booths.reload(); void onChanged(); }}
            />
          </div>
        )}
        <div className={reviewId ? "hidden" : "flex min-h-0 flex-1 flex-col"}>
          <div className="flex shrink-0 items-start gap-3 border-b border-border px-5 py-4">
            <div className="min-w-0 flex-1">
              {!reviewId && <DialogTitle className="text-lg font-bold">{t("promotionCampaigns.locations.title")}</DialogTitle>}
              <p className="mt-0.5 truncate text-xs text-muted-foreground">{t("promotionCampaigns.locations.dialogSubtitle", { title: campaign.title, count: locations.length })}</p>
            </div>
            <Button type="button" variant="ghost" size="icon" className="size-8 shrink-0 rounded-full" aria-label={tCommon("actions.close")} onClick={() => void requestClose()}>
              <X size={16} aria-hidden="true" />
            </Button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4">
            <EventLocationsEditor
              campaignId={campaign.id}
              locations={locations}
              defaults={defaults}
              disabled={disabled}
              inDialog
              onSaved={onChanged}
              onDraftChange={trackDraft}
              onMenuOpenChange={(open) => { menuOpen.current = open; }}
              renderLocationExtra={(location) => location.id ? (
                <LocationBooths
                  locationId={location.id}
                  count={location.registrationCount ?? 0}
                  pending={location.pendingReviewCount ?? 0}
                  source={booths}
                  onOpen={setReviewId}
                />
              ) : null}
            />
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
