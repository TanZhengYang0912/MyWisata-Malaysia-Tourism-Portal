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
  it("pages the state cards in the shared card carousel, like the other Home rows", () => {
    expect(homeSource).toContain('"Kuala Lumpur", "Penang", "Sabah", "Melaka"');
    expect(homeSource).toContain('<CardCarousel label={t("ui.home.exploreByState")}>');
    const cardMappingStart = homeSource.indexOf("homeDestinations.map((destination) => {");
    const cardMappingEnd = homeSource.indexOf("</CardCarousel>", cardMappingStart);
    const cardMapping = homeSource.slice(cardMappingStart, cardMappingEnd);
    // A state card is the shared CardFrame: photo, save on the photo, region line and state name linking to the state page.
    expect(cardMapping).toContain("<CardFrame");
    expect(cardMapping).toContain("href={destinationHref(destination.state)}");
    expect(cardMapping).toContain("<SaveToggleButton");
    expect(cardMapping).toContain("savedStates.has(destination.state)");
    expect(cardMapping).toContain("toggleSaved(destination.state)");
    expect(cardMapping).toContain("localizeMalaysiaDestination(destination, t).zone");
    // The old rail, its worm and its arrows are gone.
    for (const gone of ["atlas-destination", "HomeDestinationWormIndicator", "useHomeDestinationPager(", "ui.home.destinationCarousel"]) {
      expect(homeSource).not.toContain(gone);
    }
  });

  it("renders an Explore by state section header above the state cards, with See more to the Explore map", () => {
    const headingIndex = homeSource.indexOf('<CustomerSectionHeader as={StatesHeading} id="home-states-heading" title={t("ui.home.exploreByState")} action={<SeeMoreLink href="/customer/explore" />} />');
    expect(headingIndex).toBeGreaterThanOrEqual(0);
    expect(headingIndex).toBeLessThan(homeSource.indexOf('<CardCarousel label={t("ui.home.exploreByState")}>'));
    expect(homeSource.indexOf("<HomeEventHero")).toBeLessThan(headingIndex);
    expect(homeSource).toContain('const StatesHeading = hasEventHero ? "h2" : "h1";');
  });

  it("keeps the homepage discovery shelf under the Featured Highlights label", () => {
    expect(homePageSource).toContain("selectHomeDiscoverySections(activities, recommended, placements, requestedAt)");
    expect(homeSource).toContain("highlightItems: (DiscoveryResult & { property?: DiscoveryPropertySummary })[]");
    expect(homeSource).toContain("forYouItems: (ComputedActivity & { property?: DiscoveryPropertySummary })[]");
    expect(homeSource).not.toContain("groupAccommodationByProperty(popular)");
    expect(homeSource).toContain('t("ui.home.featuredHighlights")');
    expect(homeSource).toContain('t("ui.home.forYou")');
    expect(homeSource).toContain("!isGuest && forYouItems.length > 0");
    expect(homeSource).not.toContain('t("ui.home.popularExperiences")');
    expect(homeSource).not.toContain('t("ui.home.localDelicacies")');
    expect(homeSource).toContain('<SeeMoreLink href="/customer/explore" />');
  });

  it("orders Featured Highlights above For You and nothing after", () => {
    const highlightsIndex = homeSource.indexOf('t("ui.home.featuredHighlights")');
    const forYouIndex = homeSource.indexOf('t("ui.home.forYou")');
    expect(highlightsIndex).toBeGreaterThanOrEqual(0);
    expect(forYouIndex).toBeGreaterThan(highlightsIndex);
    expect(homeSource).toContain("featuredHighlights.map((activity)");
    expect(homeSource).toContain("forYouItems.map((activity)");
    // The vendor sections were removed (2026-12-13), with the reads that fed them.
    for (const gone of ["<EventPartnersSection", "ui.home.nearbyPartners", "ui.home.featuredPartners", "<VendorCard", "/api/customer/nearby-partners", "/customer/vendors"]) {
      expect(homeSource).not.toContain(gone);
    }
    for (const gone of ["getCachedHomeVendors", "getCachedVendorMedia", "getCachedEventPartnerVendors", "getCachedVendorRatings"]) {
      expect(homePageSource).not.toContain(gone);
    }
  });

  it("uses the shared CardFrame, with no drawer, on home product and partner cards", () => {
    expect(homeSource).not.toContain("detailsRevealOnHover");
    expect(activityCardSource).toContain("<CardFrame");
    expect(activityCardSource).not.toContain("ExpandCard");
    expect(activityCardSource).not.toContain("bg-primary/95");
  });

  it("uses the compact map-style reveal across the homepage product cards", () => {
    const forYouStart = homeSource.indexOf('aria-labelledby="for-you-heading"');
    const forYouEnd = homeSource.indexOf("</section>", forYouStart);
    const forYouSection = homeSource.slice(forYouStart, forYouEnd);
    const highlightsStart = homeSource.indexOf('aria-labelledby="featured-highlights-heading"');
    const highlightsEnd = homeSource.indexOf("</section>", highlightsStart);
    const highlightsSection = homeSource.slice(highlightsStart, highlightsEnd);

    expect(forYouSection).toContain("forYouItems.map((activity)");
    expect(forYouSection).toContain("<ActivityCard");
    expect(forYouSection).toContain('<ProductCard key={activity.id} listing={toDiscoveryCatalogueCard(activity, { labels: false })} returnTo="/customer" />');
    expect(forYouSection).not.toContain("detailsRevealStyle");
    expect(highlightsSection).toContain("<ActivityCard");
    expect(highlightsSection).not.toContain("detailsRevealStyle");
    expect(homeSource).toContain('<CustomerSectionHeader id="featured-highlights-heading" title={t("ui.home.featuredHighlights")}');
    expect(homeSource).toContain('<CustomerSectionHeader id="for-you-heading" icon={<Sparkles');
    expect(shellSource).toContain('"flex items-center gap-2 font-[family-name:var(--font-display)] text-2xl font-bold text-foreground"');
  });

  it("pages Featured Highlights in a card carousel and records impressions only for the page it settles on", () => {
    expect(homeSource).toContain('<CardCarousel label={t("ui.home.featuredHighlights")} onPageView={recordHighlightImpressions}>');
    expect(homeSource).toContain("featuredHighlights.slice(first, first + perPage)");
    expect(homeSource).not.toContain("pageHomeHighlights");
    for (const href of ["/customer/explore", "/customer/for-you"]) {
      expect(homeSource).toContain(`<SeeMoreLink href="${href}" />`);
    }
  });

  it("puts a line under every card-carousel section header, with See more centred on the title", () => {
    // Every Home section uses the shared section header, which centres See more and draws the line.
    expect(shellSource).toContain("mb-5 flex flex-wrap items-center justify-between gap-4 border-b border-border/70 pb-4");
    expect(homeSource.match(/<CustomerSectionHeader\b/g)).toHaveLength(3);
    for (const id of ["featured-highlights-heading", "for-you-heading"]) {
      expect(homeSource).toContain(`<CustomerSectionHeader id="${id}"`);
    }
    expect(eventPartnersSource).toContain("<CustomerSectionHeader");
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
