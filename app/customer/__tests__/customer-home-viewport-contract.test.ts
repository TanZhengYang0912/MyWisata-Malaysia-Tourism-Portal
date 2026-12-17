import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const shellSource = readFileSync(resolve(process.cwd(), "components/customer/customer-page-shell.tsx"), "utf8");
const homeSource = readFileSync(
  resolve(process.cwd(), "app/customer/customer-home-client.tsx"),
  "utf8",
);
const homePageSource = readFileSync(
  resolve(process.cwd(), "app/customer/page.tsx"),
  "utf8",
);
const activityCardSource = readFileSync(
  resolve(process.cwd(), "components/customer/product-card.tsx"),
  "utf8",
);
const eventPartnersSource = readFileSync(resolve(process.cwd(), "components/customer/event-partners-section.tsx"), "utf8");

describe("customer home first viewport", () => {
  // Approved B2 Home (docs/plans/2026-12-16-2317-b2-home-landing.md).
  it("pages portrait state cards in the shared card carousel, states with events first", () => {
    expect(homeSource).toContain('"Kuala Lumpur", "Penang", "Sabah", "Melaka"');
    expect(homeSource).toContain('<CardCarousel label={t("ui.home.exploreByState")} photoAspect={0.75}>');
    expect(homeSource).toContain(".sort((a, b) => eventCount(b.state) - eventCount(a.state))");
    const cardMappingStart = homeSource.indexOf("homeDestinations.map((destination) => {");
    const cardMapping = homeSource.slice(cardMappingStart, homeSource.indexOf("</CardCarousel>", cardMappingStart));
    expect(cardMapping).toContain("href={destinationHref(destination.state)}");
    expect(cardMapping).toContain("aspect-[3/4]");
    expect(cardMapping).toContain("<PhotoLabel");
    expect(cardMapping).toContain('t("ui.explore.postcard.eventCount", { count })');
    // No save heart (Q5) and no CardFrame: the name sits on the photo.
    for (const gone of ["<SaveToggleButton", "<CardFrame", "toggleSaved", "atlas-destination", "HomeDestinationWormIndicator", "useHomeDestinationPager(", "ui.home.destinationCarousel"]) {
      expect(homeSource).not.toContain(gone);
    }
  });

  it("renders an Explore by state section header above the state cards, with See more to the Explore map", () => {
    const headingIndex = homeSource.indexOf('<CustomerSectionHeader as={StatesHeading} id="home-states-heading" title={t("ui.home.exploreByState")} action={<SeeMoreLink href="/customer/explore" />}');
    expect(headingIndex).toBeGreaterThanOrEqual(0);
    expect(headingIndex).toBeLessThan(homeSource.indexOf('<CardCarousel label={t("ui.home.exploreByState")}'));
    expect(homeSource.indexOf("<HomeEventHero")).toBeLessThan(headingIndex);
    expect(homeSource).toContain('const StatesHeading = hasEventHero ? "h2" : "h1";');
  });

  it("orders hero, states, Order ahead, More around Malaysia and the vendor band, with no For You", () => {
    const order = ["<HomeEventHero", 'id="home-states-heading"', "<HomeOrderAhead", 'id="featured-highlights-heading"', "<HomeVendorBand"].map((marker) => homeSource.indexOf(marker));
    expect(order.every((position) => position >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((left, right) => left - right));
    for (const gone of ["forYouItems", 'ui.home.forYou"', "for-you-heading", "<EventPartnersSection", "ui.home.nearbyPartners", "ui.home.featuredPartners", "<VendorCard", "/api/customer/nearby-partners", "/customer/vendors"]) {
      expect(homeSource).not.toContain(gone);
    }
    // Home reads no recommendation feed any more (Q2).
    expect(homePageSource).toContain("selectHomeDiscoverySections(activities, [], placements, requestedAt)");
    for (const gone of ["getRecommendedFeed", "getClaimsUserId", "Instrument_Serif", "getCachedHomeVendors", "getCachedVendorMedia", "getCachedEventPartnerVendors", "getCachedVendorRatings"]) {
      expect(homePageSource).not.toContain(gone);
    }
  });

  it("shows the discovery shelf as More around Malaysia and records impressions only for the page it settles on", () => {
    expect(homeSource).toContain("export const SHOW_FEATURED_HIGHLIGHTS = true;");
    expect(homeSource).toContain("highlightItems: (DiscoveryResult & { property?: DiscoveryPropertySummary })[]");
    expect(homeSource).toContain('title={t("ui.explore.moreAroundMalaysia")}');
    expect(homeSource).toContain('<CardCarousel label={t("ui.explore.moreAroundMalaysia")} onPageView={recordHighlightImpressions}>');
    expect(homeSource).toContain("featuredHighlights.slice(first, first + perPage)");
    expect(homeSource).toContain("<ActivityCard");
    expect(homeSource).toContain("<ProductCard");
    expect(homeSource).not.toContain("detailsRevealStyle");
    expect(activityCardSource).toContain("<CardFrame");
  });

  it("gives Home's section headers the larger, line-free B2 title and keeps the shared defaults", () => {
    expect(shellSource).toContain("mb-5 flex flex-wrap items-center justify-between gap-4 border-b border-border/70 pb-4");
    expect(homeSource.match(/<CustomerSectionHeader\b/g)).toHaveLength(2);
    expect(homeSource.match(/className=\{SECTION_HEADER_CLASS\}/g)).toHaveLength(2);
    expect(homeSource).toContain("border-b-0 pb-0");
    expect(homeSource.match(/<CardCarousel /g)).toHaveLength(2);
    expect(eventPartnersSource).toContain("<CardCarousel ");
  });

  it("keeps generic marketing copy and the event calendar card out of the customer home", () => {
    expect(homeSource).not.toContain("heroDescription");
    expect(homeSource).not.toContain("featuredHighlightsSubtitle");
    expect(homeSource).not.toContain("eventCalendarKicker");
    expect(homeSource).not.toContain("eventCalendarPromptDescription");
    expect(homeSource).not.toContain("wanderWays");
    expect(homeSource).not.toContain('t("ui.home.eventCalendar")');
    expect(homeSource).not.toContain('t("ui.home.viewEventCalendar")');
  });

  it("does not load or render the event calendar dialog from the home route", () => {
    expect(homeSource).not.toContain("EventCalendarDialog");
    expect(homeSource).not.toContain("eventCalendarOpen");
  });
});
