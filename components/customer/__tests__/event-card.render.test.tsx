import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PromotionCampaignPublic } from "@/lib/promotion-campaigns/types";

vi.mock("next/link", () => ({ default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => <a href={href} {...props}>{children}</a> }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string, options?: { count?: number }) => options?.count === undefined ? key : `${key}:${options.count}`, i18n: { resolvedLanguage: "en" } }) }));
vi.mock("@/components/customer/localized-content", () => ({ LocalizedContent: ({ sourceText, children }: { sourceText: string; children: (value: { text: string; control: null }) => React.ReactNode }) => children({ text: sourceText, control: null }) }));

import { EventCard } from "@/components/customer/event-card";
import { formatEventDateRange, formatEventHours } from "@/lib/promotion-campaigns/locations";

const stall = (locationId: string) => ({ registrationId: locationId, locationId, stallNumber: "1", stallDescription: "", stallPosterUrl: "", products: [] });
const campaign: PromotionCampaignPublic = {
  id: "c1", slug: "night-market", title: "Bangsar Night Market", summary: "", description: "", posterUrl: null, operatingHours: null,
  startsAt: "2026-11-12T00:00:00+08:00", endsAt: "2026-11-14T23:59:59+08:00", visibility: "live",
  locations: [{ id: "l1", name: "Bangsar Village", address: null, lat: null, lng: null, startsOn: "2026-11-12", endsOn: "2026-11-14", opensAt: "10:00", closesAt: "18:00" }],
  vendors: [{ vendorId: "v1", vendorName: "V1", vendorLogoUrl: null, vendorKind: "shop", stalls: [stall("l1"), stall("other")] }, { vendorId: "v2", vendorName: "V2", vendorLogoUrl: null, vendorKind: "event", stalls: [stall("l1")] }],
};
const now = new Date("2026-11-13T14:30:00+08:00");

const later = { ...campaign.locations[0], id: "l2", name: "Penang Esplanade", startsOn: "2026-11-28", endsOn: "2026-11-30" };
const tour: PromotionCampaignPublic = {
  ...campaign,
  locations: [campaign.locations[0], later],
  vendors: [...campaign.vendors, { vendorId: "v3", vendorName: "V3", vendorLogoUrl: null, vendorKind: "shop", stalls: [stall("l2")] }],
};

describe("EventCard", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(now); });
  afterEach(() => vi.useRealTimers());

  it("is one location: links to it and shows its title, dates, name, stalls and Live now, with no icons or hours", () => {
    const markup = renderToStaticMarkup(<EventCard campaign={tour} location={tour.locations[0]} now={null} />);
    expect(markup).toContain('data-card-frame="place"');
    expect(markup).toContain('href="/customer/events/night-market?stop=l1"');
    expect(markup).toContain("Bangsar Night Market");
    expect(markup).toContain(formatEventDateRange("2026-11-12", "2026-11-14", "en"));
    expect(markup).toContain("Bangsar Village");
    expect(markup).not.toContain("Penang Esplanade");
    expect(markup).toContain("ui.promotionCampaigns.stallCount:2");
    expect(markup).toContain("ui.promotionCampaigns.live");
    expect(markup).toContain("text-emerald-700");
    expect(markup).not.toContain(formatEventHours("10:00", "18:00", "en"));
    expect(markup).not.toContain("ui.operatingHours.");
    for (const icon of ["lucide-map", "lucide-tent"]) expect(markup).not.toContain(icon);
    expect(markup.toLowerCase()).not.toContain("entry");
  });

  it("marks a later stop Coming soon with its own link and stalls, with or without hours", () => {
    for (const showHours of [false, true]) {
      const markup = renderToStaticMarkup(<EventCard campaign={tour} location={later} now={now} showHours={showHours} />);
      expect(markup).toContain("?stop=l2");
      expect(markup).toContain(formatEventDateRange("2026-11-28", "2026-11-30", "en"));
      expect(markup).toContain("ui.promotionCampaigns.stallCount:1");
      expect(markup).toContain("ui.promotionCampaigns.upcoming");
      expect(markup).not.toContain("ui.promotionCampaigns.live");
      expect(markup).not.toContain("ui.operatingHours.openNow");
    }
  });

  it("still says Live now on the last day, and nothing once the stop has ended", () => {
    vi.setSystemTime(new Date("2026-11-14T23:00:00+08:00"));
    expect(renderToStaticMarkup(<EventCard campaign={campaign} location={campaign.locations[0]} now={null} />)).toContain("ui.promotionCampaigns.live");
    vi.setSystemTime(new Date("2026-11-15T00:30:00+08:00"));
    const ended = renderToStaticMarkup(<EventCard campaign={campaign} location={campaign.locations[0]} now={null} />);
    expect(ended).not.toContain("ui.promotionCampaigns.live");
    expect(ended).not.toContain("ui.promotionCampaigns.upcoming");
  });

  it("with showHours adds the opening hours on their own line and Open now or Closed now in place of Live now", () => {
    const at = (time: string) => renderToStaticMarkup(<EventCard campaign={campaign} location={campaign.locations[0]} now={new Date(`2026-11-13T${time}:00+08:00`)} meta="0.6 km from Jalan Alor" showHours />);
    const open = at("14:30");
    expect(open).toContain("0.6 km from Jalan Alor");
    expect(open).toMatch(new RegExp(`<p [^>]*><b [^>]*>${formatEventDateRange("2026-11-12", "2026-11-14", "en")}</b></p>`));
    expect(open).toContain(`<span class="block tabular-nums">${formatEventHours("10:00", "18:00", "en")}</span>`);
    expect(open).toContain("ui.operatingHours.openNow");
    expect(open).not.toContain("ui.promotionCampaigns.live");
    expect(at("20:00")).toContain("ui.operatingHours.closedNow");
  });

  it("with showHours shows no open state before the page knows the time", () => {
    const markup = renderToStaticMarkup(<EventCard campaign={campaign} location={campaign.locations[0]} now={null} showHours />);
    expect(markup).toContain("Bangsar Village");
    expect(markup).not.toContain("ui.operatingHours.openNow");
    expect(markup).not.toContain("ui.operatingHours.closedNow");
    expect(markup).not.toContain("ui.promotionCampaigns.upcoming");
  });

  it("falls back to a calendar picture without a poster", () => {
    expect(renderToStaticMarkup(<EventCard campaign={campaign} location={campaign.locations[0]} now={now} />)).toContain("lucide-calendar-days");
  });
});
