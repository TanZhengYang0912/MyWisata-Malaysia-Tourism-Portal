"use client";

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { CustomerCardGrid, CustomerSectionHeader } from "@/components/customer/customer-page-shell";
import { EventCard } from "@/components/customer/event-card";
import { SeeMoreLink } from "@/components/customer/see-more-link";
import { Pagination, getPageRange } from "@/components/shared/pagination";
import type { PlaceEvent } from "@/lib/customer/promotion-campaigns";

/** Long cards, two per row: page only above six (rows of four small cards page above eight). */
const PAGE_SIZE = 6;
const RADIUS_KM = 5;

/** Events at or near a place, first on its page (events are the platform's priority). Nothing renders without events. */
export function PlaceEventsSection({ events, placeName }: { events: PlaceEvent[]; placeName: string }) {
  const { t } = useTranslation("customer");
  const [page, setPage] = useState(1);
  // null until mounted, so the server and client agree on Open now / Coming soon.
  const [now, setNow] = useState<Date | null>(null);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => setNow(new Date()), []);
  if (events.length === 0) return null;

  const totalPages = Math.ceil(events.length / PAGE_SIZE);
  const currentPage = Math.min(page, totalPages);
  const { from, to } = getPageRange(currentPage, PAGE_SIZE, events.length);

  return (
    <section aria-labelledby="place-events-heading">
      <CustomerSectionHeader
        id="place-events-heading"
        eyebrow={t("ui.place.withinKm", { distance: RADIUS_KM })}
        title={t("ui.place.eventsNearby")}
        action={<SeeMoreLink href="/customer/events" ariaLabel={t("ui.promotionCampaigns.allEvents")} />}
      />
      <CustomerCardGrid className="grid-cols-1 items-start gap-x-4 gap-y-6 lg:gap-x-6 lg:grid-cols-2">
        {events.slice(from - 1, to).map(({ campaign, location, distanceKm, atPlace }) => (
          <EventCard
            key={location.id}
            campaign={campaign}
            location={location}
            now={now}
            showHours
            meta={atPlace || distanceKm === null
              ? t("ui.place.eventAtPlace", { place: placeName })
              : t("ui.place.eventDistance", { distance: distanceKm.toFixed(1), place: placeName })}
          />
        ))}
      </CustomerCardGrid>
      {totalPages > 1 && <Pagination ariaLabel={t("ui.place.eventsNearby")} currentPage={currentPage} onPageChange={setPage} pageSize={PAGE_SIZE} totalItems={events.length} totalPages={totalPages} />}
    </section>
  );
}
