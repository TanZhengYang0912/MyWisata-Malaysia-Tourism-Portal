import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const pageSource = readFileSync(
  resolve(process.cwd(), "app/customer/place/[slug]/page.tsx"),
  "utf8",
);

describe("place page layout and copy", () => {
  it("matches the sticky nav's container width", () => {
    expect(pageSource).toContain("mx-auto max-w-7xl px-4 pt-6 pb-12 sm:px-6");
    expect(pageSource).not.toContain("max-w-6xl");
  });

  it("puts events first, then bookable experiences, and no informational activity blocks", () => {
    // Every level reads events: POI pages list them, state and region cards show them (events-first).
    expect(pageSource).toContain("getCachedPublicPromotionCampaignsResult(),");
    expect(pageSource).not.toContain('place.level === "poi" ? getCachedPublicPromotionCampaignsResult()');
    expect(pageSource).toContain("selectPlaceEvents(");
    const eventsAt = pageSource.indexOf("<PlaceEventsSection");
    const productsAt = pageSource.indexOf("<PlaceActivitySection");
    expect(eventsAt).toBeGreaterThan(-1);
    expect(productsAt).toBeGreaterThan(eventsAt);
    expect(pageSource.indexOf('t("ui.place.knowBefore")')).toBeGreaterThan(productsAt);
    for (const removed of ["getPlaceAccesses", "getPlaceInformationalActivities", "PlaceAccessSection", "PlaceInformationalActivitySection", "ui.place.freeUnmanaged", "ui.place.activitiesHere", "getVendors"]) {
      expect(pageSource).not.toContain(removed);
    }
  });

  it("singularises the activity and vendor counts", () => {
    const activitySource = readFileSync(resolve(process.cwd(), "components/customer/place-activity-section.tsx"), "utf8");
    expect(activitySource).toContain('from "@/components/customer/place-activity-card"');
    expect(activitySource).toContain("<PlaceActivityCard");
    expect(activitySource).toContain('t("ui.place.activityCount"');
    expect(activitySource).toContain("count: products.length");
    expect(activitySource).toContain('t("ui.place.vendorCount"');
    expect(activitySource).toContain("count: providerCount");
  });

  it("uses localised labels for every activity filter instead of rendering translation keys", () => {
    const activitySource = readFileSync(resolve(process.cwd(), "components/customer/place-activity-section.tsx"), "utf8");
    expect(activitySource).toContain('key: "ui.placeActivity.filters.all"');
    expect(activitySource).toContain('key: "ui.placeActivity.filters.guideService"');
    expect(activitySource).not.toContain("fallback:");
  });

  it("gives every level the landscape hero, with directions as an outlined See more on POIs", () => {
    const heroCss = readFileSync(
      resolve(process.cwd(), "app/customer/place/[slug]/place-area-hero.module.css"),
      "utf8",
    );
    expect(pageSource.match(/<PlaceAreaHero/g)).toHaveLength(2);
    expect(pageSource).toContain('buttonVariants({ variant: "onDark" })');
    expect(pageSource).toContain("href={directionsHref}");
    expect(pageSource).not.toContain("<SeeMoreLink outlined");
    expect(pageSource).not.toContain("visitor information");
    expect(pageSource).not.toContain("min-h-[330px]");
    expect(heroCss).toContain("prefers-reduced-motion");
    expect(heroCss).toContain("var(--hero-focus-x");
  });

  it("localizes known state labels without a public operator fallback", () => {
    expect(pageSource).toContain("getMalaysiaStateTranslationKey");
    expect(pageSource).not.toContain("noOperator");
    expect(pageSource).not.toContain('?? "Open destination"');
  });
});

describe("place page discovery controls", () => {
  it("uses explicit all, bookable, and free-entry filters with visible actions", () => {
    const listSource = readFileSync(resolve(process.cwd(), "components/customer/place-list.tsx"), "utf8");
    const cardSource = readFileSync(resolve(process.cwd(), "components/customer/place-card.tsx"), "utf8");
    expect(listSource).toContain('useState<PlaceAvailabilityFilter>("all")');
    expect(listSource).toContain('ui.place.filterAvailabilityLabel');
    expect(listSource).toContain('t("ui.place.allAreas"');
    // The page's section stack owns the space above each section.
    expect(listSource).not.toContain('className="mt-14"');
    expect(pageSource).toContain('<CustomerStack gap="section"');
    expect(listSource).toContain("mt-6 rounded-2xl");
    expect(listSource).toContain("mt-6 grid grid-cols-1 items-start gap-x-4 gap-y-6 lg:gap-x-6 lg:grid-cols-2");
    // A POI is one whole-card link on the shared place card: no View Details / Choose Options buttons.
    expect(cardSource).toContain("<PlaceActivityCard");
    expect(cardSource).toContain("href={`/customer/place/${place.slug}`}");
    expect(cardSource).not.toContain('t("ui.outletMenu.chooseOptions"');
    expect(cardSource).not.toContain('t("ui.actions.viewDetails")');
    expect(cardSource).not.toContain("productCount === 0");
    expect(pageSource).toContain('<CustomerSectionHeader title={t("ui.place.placesToVisit", { count: bookableChildren.length })} />\n          <CustomerCardGrid className="grid-cols-1 items-start gap-x-4 gap-y-6 lg:gap-x-6 lg:grid-cols-2">');
  });

  it("lists places with a bookable product or an event on state and region pages, with an empty line otherwise", () => {
    expect(pageSource).toContain("keepBookablePlaces(poisShown, productCountsById, new Set(Object.keys(eventsByPoi)))");
    expect(pageSource).toContain("events={eventsByPoi[child.id]}");
    expect(pageSource).toContain("events={eventsByPoi}");
    expect(pageSource).toContain('t("ui.place.noBookablePlaces")');
    const regionFilterAt = pageSource.indexOf("regionGroups.filter(");
    expect(regionFilterAt).toBeGreaterThan(-1);
    expect(regionFilterAt).toBeLessThan(pageSource.indexOf("regions={"));
  });
});

describe("place page nearby-business filtering", () => {
  it("drops the operating vendor's own outlets from the nearby list", () => {
    expect(pageSource).toContain("place.managedByVendorId");
    expect(pageSource).toContain("entry.outlet.vendorId !== place.managedByVendorId");
    expect(pageSource).toContain("outlets={nearbyBusinesses}");
  });
});
