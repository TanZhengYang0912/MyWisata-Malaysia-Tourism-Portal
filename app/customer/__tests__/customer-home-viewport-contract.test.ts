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
  it("uses responsive snap pages of state cards that link to their state page", () => {
    expect(homeSource).toContain('"Kuala Lumpur", "Penang", "Sabah", "Melaka"');
    expect(homeSource).toContain("scroll-snap-type: x mandatory");
    // The browser scrolls the rail under the finger (iPhone Safari cancels JS-only swipes); touch-action must not block it.
    const pagerRule = homeSource.match(/\.atlas-destination-pager \{([^}]*)\}/)?.[1] ?? "";
    expect(pagerRule).toContain("overflow-x: auto");
    expect(pagerRule).not.toMatch(/touch-action/);
    expect(homeSource).toContain("scroll-snap-align: none");
    // Four destinations per page from 1024px, three on tablets, two on phones.
    expect(homeSource).toContain("@media (min-width: 1024px)");
    expect(homeSource).toContain("@media (min-width: 640px) and (max-width: 1023.98px)");
    expect(homeSource).toContain("@media (max-width: 639.98px)");
    for (const perPage of [2, 3, 4]) {
      expect(homeSource).toContain(`--per-page: ${perPage}`);
      expect(homeSource).toContain(`nth-child(${perPage}n + 1)`);
    }
    expect(homeSource).toContain("scroll-snap-stop: always");
    // The trailing padding shrinks the content box by one gap, so a page of N cards plus N gaps equals the viewport only
    // when each card subtracts (N - 1) gaps.
    expect(homeSource).toContain("flex: 0 0 calc((100% - ((var(--per-page) - 1) * var(--destination-gap))) / var(--per-page));");
    expect(homeSource).toContain("padding-right: var(--destination-gap)");
    expect(homeSource).toContain("useHomeDestinationPager(");
    expect(homeSource).toContain('aria-label={t("ui.home.destinationCarousel")');
    // A card is a link to its state page: a 16:10 photo that zooms on hover, the state name below it.
    expect(homeSource).toContain("<Link href={destinationHref(destination.state)}");
    expect(homeSource).toContain("aspect-[16/10] overflow-hidden rounded-[6px]");
    expect(homeSource).toContain("group-hover:scale-[1.04]");
    expect(homeSource).not.toContain("aria-pressed");
    expect(homeSource).not.toContain("atlas-selected-progress");

    const cardMappingStart = homeSource.indexOf("homeDestinations.map((destination) => {");
    const cardMappingEnd = homeSource.indexOf("        </nav>", cardMappingStart);
    const cardMapping = homeSource.slice(cardMappingStart, cardMappingEnd);
    expect(cardMapping).toContain("<SaveToggleButton");
    expect(cardMapping).toContain("savedStates.has(destination.state)");
    expect(cardMapping).toContain("toggleSaved(destination.state)");
    expect(cardMapping).toMatch(/<\/Link>\s*<SaveToggleButton/);
    expect(homeSource).toContain("sizes={{ dot: 11, pill: 36, gap: 8 }}");
    expect(homeSource).toContain("sizes={{ dot: 14, pill: 50, gap: 10 }}");
    // Dots follow the real page count.
    expect(homeSource.match(/count=\{destinationPager\.pageCount\}/g)).toHaveLength(2);
  });

  it("renders an Explore by state heading above the state pager", () => {
    const headingIndex = homeSource.indexOf('t("ui.home.exploreByState")');
    expect(headingIndex).toBeGreaterThanOrEqual(0);
    expect(headingIndex).toBeLessThan(homeSource.indexOf("atlas-destination-pager pb-6"));
    expect(homeSource).toContain('id="home-states-heading"');
    expect(homeSource.indexOf("<HomeEventHero")).toBeLessThan(headingIndex);
  });

  it("exposes pager arrows alongside clickable Worm page controls", () => {
    expect(homeSource).toContain("HomeDestinationWormIndicator");
    expect(homeSource).toContain('label={t("ui.home.destinationCarouselControls")}');
    expect(homeSource).toContain('aria-label={t("ui.map.previous")}');
    expect(homeSource).toContain('aria-label={t("ui.map.next")}');
    // Arrows sit on the worm's row, right-aligned: transparent, accent on hover/press, dimmed white when disabled.
    const railSource = homeSource.slice(homeSource.indexOf("atlas-destination-pager pb-6"), homeSource.indexOf("</nav>"));
    expect(railSource.indexOf("HomeDestinationWormIndicator")).toBeLessThan(railSource.indexOf('aria-label={t("ui.map.previous")}'));
    // Arrows stay at the right edge (the user chose not to move them clear of the chat button).
    expect(homeSource).toContain('<div className="ml-auto flex items-center">');
    expect(homeSource).not.toContain("max-lg:pr-16");
    // Navy at rest, yellow on hover/press, dimmed when disabled.
    for (const token of ["text-primary", "hover:bg-transparent", "hover:text-accent", "active:bg-transparent", "active:text-accent", "active:scale-[.94]", "disabled:text-foreground/30", "disabled:opacity-100", "dark:hover:bg-transparent"]) {
      expect(homeSource).toContain(token);
    }
    expect(homeSource).not.toContain("lg:text-white");
    expect(homeSource).not.toContain("changeDestinationPage(direction:");
    expect(homeSource).not.toContain("homeDestinations.slice(");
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
    expect(homeSource.match(/<CustomerSectionHeader\b/g)).toHaveLength(2);
    for (const id of ["featured-highlights-heading", "for-you-heading"]) {
      expect(homeSource).toContain(`<CustomerSectionHeader id="${id}"`);
    }
    expect(eventPartnersSource).toContain("<CustomerSectionHeader");
    expect(homeSource.match(/<CardCarousel /g)).toHaveLength(1);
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
