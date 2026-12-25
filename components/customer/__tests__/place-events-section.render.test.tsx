import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { PlaceEvent } from "@/lib/customer/promotion-campaigns";
import type { PromotionCampaignPublic } from "@/lib/promotion-campaigns/types";

vi.mock("next/link", () => ({ default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => <a href={href} {...props}>{children}</a> }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string, options?: Record<string, unknown>) => options ? `${key}:${JSON.stringify(options)}` : key, i18n: { resolvedLanguage: "en" } }) }));
vi.mock("@/components/customer/event-card", () => ({ EventCard: ({ campaign, location, meta, showHours }: { campaign: { slug: string }; location: { id: string }; meta?: React.ReactNode; showHours?: boolean }) => <article data-event={campaign.slug} data-stop={location.id} data-hours={String(showHours)}>{meta}</article> }));
vi.mock("@/components/shared/pagination", async (original) => ({
  ...(await original<typeof import("@/components/shared/pagination")>()),
  Pagination: ({ totalItems, pageSize }: { totalItems: number; pageSize: number }) => <nav data-pagination={`${totalItems}/${pageSize}`} />,
}));

import { PlaceEventsSection } from "@/components/customer/place-events-section";

const entry = (index: number, extra: Partial<PlaceEvent> = {}): PlaceEvent => ({
  campaign: { id: `c${index}`, slug: `event-${index}`, title: `Event ${index}`, locations: [], vendors: [] } as unknown as PromotionCampaignPublic,
  location: { id: `l${index}`, name: "Stop", address: null, lat: null, lng: null, startsOn: "2026-12-01", endsOn: "2026-12-31", opensAt: "10:00", closesAt: "22:00" },
  distanceKm: 0.64, atPlace: false, ...extra,
});
const render = (events: PlaceEvent[]) => renderToStaticMarkup(<PlaceEventsSection events={events} placeName="Jalan Alor" />).replaceAll("&quot;", "\"");

describe("PlaceEventsSection", () => {
  it("heads the section with Within 5 km, Events nearby and See more to all events", () => {
    const markup = render([entry(1)]);
    expect(markup).toContain('ui.place.withinKm:{"distance":5}');
    expect(markup).toContain("ui.place.eventsNearby");
    expect(markup).toContain('href="/customer/events"');
  });

  it("lays the cards out two per row and labels distance or the place link", () => {
    const markup = render([entry(1), entry(2, { atPlace: true, distanceKm: null })]);
    expect(markup).toContain("grid gap-4 grid-cols-1 items-start gap-x-4 gap-y-6 lg:gap-x-6 lg:grid-cols-2");
    expect(markup).toContain('ui.place.eventDistance:{"distance":"0.6","place":"Jalan Alor"}');
    expect(markup).toContain('ui.place.eventAtPlace:{"place":"Jalan Alor"}');
    expect(markup).toContain('data-event="event-1" data-stop="l1" data-hours="true"');
  });

  it("pages only above six events, six at a time", () => {
    const six = render(Array.from({ length: 6 }, (_, index) => entry(index)));
    expect(six).not.toContain("data-pagination");
    expect(six.match(/data-event=/g)).toHaveLength(6);
    const seven = render(Array.from({ length: 7 }, (_, index) => entry(index)));
    expect(seven).toContain('data-pagination="7/6"');
    expect(seven.match(/data-event=/g)).toHaveLength(6);
  });

  it("renders nothing without events", () => {
    expect(render([])).toBe("");
  });
});
