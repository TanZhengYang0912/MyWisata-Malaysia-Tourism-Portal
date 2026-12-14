"use client";

import { getImageProps } from "next/image";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { CSSProperties, ReactNode } from "react";
import { CalendarDays } from "lucide-react";
import type { Place } from "@/backend/core/types";
import { LocalizedContent } from "@/components/customer/localized-content";
import { PlaceActivityCard } from "@/components/customer/place-activity-card";
import { PhotoLabel } from "@/components/customer/photo-rating-badge";
import { ReferencePrice } from "@/components/shared/reference-price";
import { getMalaysiaDateInputValue } from "@/lib/datetime/date-input";
import { HERO_EDGE_FALLBACK, readImageEdgeColor } from "@/lib/customer/image-edge-color";
import type { PlaceEvent } from "@/lib/customer/promotion-campaigns";
import { localizeMalaysiaLocation } from "@/lib/i18n/malaysia-states";
import { getEventSessionOn } from "@/lib/promotion-campaigns/locations";
import { isOptimizableImageUrl, storageImageLoader } from "@/lib/storage/optimizable-image";

/** What a visitor pays to enter, from the place's own entry fee (never from how many products link to it). */
export function entryLabel(place: Place, t: (key: string, options?: Record<string, unknown>) => string): ReactNode {
  if (place.entryFee === null) return t("ui.place.entryNotSpecified", { ns: "customer" });
  if (place.entryFee === 0) return <span className="text-emerald-700 dark:text-emerald-300">{t("ui.place.freeEntry", { ns: "customer" })}</span>;
  return <><ReferencePrice amountMYR={place.entryFee} className="font-bold text-foreground" /> {t("ui.place.referenceEntry", { ns: "customer" })}</>;
}

/** The status dots of the Home event hero, on the photo's edge colour. */
const STATUS_DOT = {
  open: "bg-[#34d399] shadow-[0_0_0_3px_rgba(52,211,153,.25)]",
  closed: "bg-[#f87171] shadow-[0_0_0_3px_rgba(248,113,113,.25)]",
} as const;

/**
 * A place's nearest event along the bottom of its card photo: today's status and distance, then the event title.
 * Status follows EventCard for one location; `now` is null until mounted, so the server and client markup agree.
 */
export function PlaceCardEvent({ event, now }: { event: PlaceEvent; now: Date | null }) {
  const { t } = useTranslation("customer");
  const { campaign, location, distanceKm, atPlace } = event;
  const today = now ? getMalaysiaDateInputValue(now) : null;
  const comingSoon = Boolean(today && today < location.startsOn);
  const session = today && !comingSoon ? getEventSessionOn([location], today, now ?? undefined) : null;
  const dot = session?.openNow === true ? "open" : session?.openNow === false ? "closed" : null;
  const status = comingSoon ? t("ui.promotionCampaigns.upcoming")
    : dot === "open" ? t("ui.operatingHours.openNow")
      : dot === "closed" ? t("ui.operatingHours.closedNow") : null;
  const distance = !atPlace && distanceKm !== null ? t("ui.place.cardEventDistance", { distance: distanceKm.toFixed(1) }) : null;
  return (
    <div className="flex flex-col gap-[3px] bg-[linear-gradient(0deg,rgb(var(--card-edge)/.9)_0%,rgb(var(--card-edge)/.45)_45%,transparent_100%)] px-3.5 pb-3 pt-12 text-[#f7faff]">
      {(status || distance) && (
        <span className="flex items-center gap-1.5 text-[11px] font-semibold">
          {status && <span className="inline-flex items-center gap-[5px] font-bold">{dot && <i aria-hidden="true" className={`size-[7px] rounded-full ${STATUS_DOT[dot]}`} />}{status}</span>}
          {status && distance && <span aria-hidden="true" className="text-[#f7faff]/60">·</span>}
          {distance && <span className="text-[#f7faff]/80">{distance}</span>}
        </span>
      )}
      <span className="text-[15px] font-bold leading-tight [overflow-wrap:anywhere]">
        <LocalizedContent entityType="promotion_campaign" entityId={campaign.id} field="title" sourceText={campaign.title} />
      </span>
    </div>
  );
}

/**
 * A region or POI card in a state/region listing; productCount and events are precomputed by the page, not fetched here.
 * With events, the photo carries the count (top-left) and the nearest event (bottom) on the photo's own edge colour,
 * read once per image the way the Home event hero does.
 */
export function PlaceCard({ place, productCount, events }: { place: Place; productCount: number; events?: { nearest: PlaceEvent; count: number } }) {
  const { t } = useTranslation("customer");
  const [now, setNow] = useState<Date | null>(null);
  const [edge, setEdge] = useState<{ src: string; color: string } | null>(null);
  const imageUrl = place.imageUrl?.trim();
  const hasEvents = Boolean(events);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { if (hasEvents) setNow(new Date()); }, [hasEvents]);
  useEffect(() => {
    if (!hasEvents || !imageUrl) return;
    const { src } = getImageProps({ src: imageUrl, alt: "", width: 64, height: 48, loader: storageImageLoader(imageUrl), unoptimized: !isOptimizableImageUrl(imageUrl) }).props;
    void readImageEdgeColor(src).then((color) => { if (color) setEdge({ src: imageUrl, color }); });
  }, [hasEvents, imageUrl]);
  const edgeColor = edge && edge.src === imageUrl ? edge.color : HERO_EDGE_FALLBACK;
  // A real tagline first, then a real intro; nothing when both are blank (no generic copy).
  const descriptionField = place.tagline?.trim() ? "tagline" : place.intro?.trim() ? "intro" : undefined;
  return (
    <PlaceActivityCard
      href={`/customer/place/${place.slug}`}
      imageUrl={place.imageUrl}
      imageAlt={place.name}
      imageFallback={<span className="text-5xl font-black text-primary/30">{place.name.charAt(0)}</span>}
      meta={localizeMalaysiaLocation(place.district, place.state, t)}
      title={place.name}
      description={descriptionField ? place[descriptionField] ?? undefined : undefined}
      // Place names are proper nouns and show as written; only the description is translated.
      translation={{ entityType: "place", entityId: place.id, descriptionField }}
      descriptionLines={2}
      topLeft={events && <PhotoLabel icon={<CalendarDays size={11} className="text-[#ffcc00]" aria-hidden="true" />}>{t("ui.place.cardEventCount", { count: events.count })}</PhotoLabel>}
      photoBottom={events && <div style={{ "--card-edge": edgeColor } as CSSProperties}><PlaceCardEvent event={events.nearest} now={now} /></div>}
      footer={(
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs font-semibold text-muted-foreground">
          <span>{entryLabel(place, t)}</span>
          {productCount > 0 && <span className="text-primary">{t("ui.place.experienceCount", { count: productCount })}</span>}
        </div>
      )}
    />
  );
}
