import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (file: string) => {
  const path = resolve(process.cwd(), file);
  return existsSync(path) ? readFileSync(path, "utf8") : "";
};
const exploreSource = read("app/customer/explore/explore-client.tsx");
const searchSource = read("app/customer/search/search-client.tsx");
const filterSource = read("components/customer/discovery-filters.tsx");
const storyMapSource = read("components/demo-map/story-map.tsx");

describe("customer discovery filter contract", () => {
  it("clips only sideways so an opened card drawer in the last row is not cut off above the footer", () => {
    // overflow-x: hidden turns overflow-y into auto, which clips anything below the wrapper.
    expect(exploreSource).toContain("min-h-screen overflow-x-clip bg-background");
    expect(exploreSource).not.toContain("min-h-screen overflow-x-hidden");
  });

  it("fits the Destinations board in one desktop screen below the header and breadcrumb, Experiences unchanged", () => {
    expect(exploreSource).toContain("lg:h-[calc(100svh-var(--customer-header-h,4.3125rem)-2rem)] lg:min-h-0 lg:flex lg:flex-col");
    // Very short desktop screens scroll instead of squeezing the map.
    expect(exploreSource).toContain("[@media(min-width:1024px)_and_(max-height:599.98px)]:h-auto");
    // Both tabs share the standard page title, so switching tabs does not move it.
    expect(exploreSource).toContain('<div className="shrink-0">\n        <CustomerPageTitle');
    expect(exploreSource).not.toMatch(/tab === "destinations" \? " py-4 sm:py-5"/);
  });

  it("omits helper copy and promotional description from the Explore header", () => {
    expect(exploreSource).not.toContain('t("ui.explore.description")');
    expect(exploreSource).not.toContain('t("ui.explore.experiencePageDescription")');
  });

  it("shares the searchable category-card controls", () => {
    expect(filterSource).toContain("placeholder");
    expect(filterSource).toContain('headingKey = "ui.explore.filterByCategory"');
    expect(filterSource).toContain("CATEGORIES.map");
    expect(filterSource).toContain("aria-pressed");
    expect(filterSource).toContain("grid-cols-2");
    expect(filterSource).toContain("sm:grid-cols-3");
    expect(filterSource).toContain("lg:grid-cols-5");
    expect(filterSource).toContain('selected ? "border-primary bg-primary text-white shadow-sm" : "border-transparent bg-card text-foreground shadow-sm"');
  });

  it("connects Explore search and filters to the shared discovery query", () => {
    expect(exploreSource).toContain("parseDiscoveryQuery");
    expect(exploreSource).toContain("serializeDiscoveryQuery");
    expect(exploreSource).toContain("<CustomerDiscoveryFilterPanel");
    expect(exploreSource).toContain("timeFrom");
    expect(exploreSource).toContain("timeTo");
    expect(exploreSource).toContain("onClear");
    expect(exploreSource).toContain("EXPERIENCE_PAGE_SIZE");
    expect(exploreSource).toContain("<Pagination");
    expect(exploreSource).not.toContain("<DirectoryPagination");
    // The search hint now lives in DiscoverySearchField itself.
    expect(exploreSource).not.toContain('placeholder={t("ui.map.searchExperience")}');
    expect(filterSource).toContain('placeholder ?? t("ui.discovery.searchPlaceholder", { ns: "customer" })');
  });

  it("clips document-level horizontal overflow without breaking sticky navigation", () => {
    expect(exploreSource).toContain('html.style.overflowX = "clip";');
    expect(exploreSource).toContain('body.style.overflowX = "clip";');
    expect(exploreSource).not.toContain('html.style.overflowX = "hidden";');
    expect(exploreSource).not.toContain('body.style.overflowX = "hidden";');
  });

  it("shares the complete weekly-hours filter surface with Partners", () => {
    expect(searchSource).toContain("<CustomerDiscoveryFilterPanel");
    expect(searchSource).toContain("operatingDays");
    expect(searchSource).toContain("hoursMode");
    expect(searchSource).toContain("<DiscoveryToolbar");
    expect(searchSource).toContain('placeholder={t("ui.search.searchVendors")}');
    expect(filterSource).toContain('t("ui.discovery.state")');
  });

  it("uses the shared sidebar and the shared pager on Experiences", () => {
    expect(exploreSource).toContain("<DialogContent");
    // The shared toolbar renders the Filters trigger inside the page's own Dialog.
    expect(exploreSource).toContain("<DiscoveryToolbar");
    expect(filterSource).toContain("<DialogTrigger asChild>");
    expect(exploreSource).toContain("totalPages={totalExperiencePages}");
    expect(exploreSource).not.toContain("visibleLimit");
    expect(exploreSource).not.toContain("setVisibleLimit");
    expect(exploreSource).not.toContain('t("ui.discovery.showAll"');
  });

  it("keeps sponsored analytics metadata and discloses Sponsored labels in the Explore map", () => {
    expect(exploreSource).toContain("sponsorship");
    expect(exploreSource).toContain("onSponsoredClick");
    expect(storyMapSource).toContain("sponsorship");
    expect(storyMapSource).toContain('t("ui.labels.sponsored")');
  });

  it("renders product results with the shared catalogue card and keeps hotel cards on the discovery card", () => {
    expect(exploreSource).toContain("listing={toDiscoveryCatalogueCard(a)}");
    expect(exploreSource).toMatch(/a\.property\s*\?\s*<ActivityCard key=\{a\.id\} activity=\{a\}/);
  });

  it("keeps the canonical category selector out of the advanced filter panel", () => {
    expect(filterSource).not.toContain('<p className="text-sm font-bold text-foreground">{t("ui.explore.filterByCategory")}</p>');
    expect(filterSource).not.toContain('CATEGORIES.filter((category) => category.id !== "hidden_gem")');
  });

  it("collapses the complete advanced filter surface behind one shared toggle", () => {
    expect(filterSource).toContain("filtersOpen");
    expect(filterSource).toContain('t("ui.map.moreFilters")');
    expect(filterSource).toContain('t("ui.map.activeFilters"');
    expect(filterSource).toContain("aria-expanded={filtersOpen}");
    expect(filterSource).toContain("filtersOpen && advancedFilters");
  });

  it("keeps Partners state and schedule filtering in the shared panel", () => {
    expect(searchSource).toContain("<CustomerDiscoveryFilterPanel");
    expect(searchSource).toContain("operatingDays");
    expect(searchSource).toContain("hoursMode");
    expect(searchSource).toContain("<DiscoveryToolbar");
    expect(searchSource).toContain('placeholder={t("ui.search.searchVendors")}');
    expect(filterSource).toContain('t("ui.discovery.state")');
  });

  it("uses an Experiences-only checkbox facet mode and keeps search beside sorting", () => {
    expect(exploreSource).toContain('mode="experiences"');
    expect(exploreSource).toContain('bar: "experience-toolbar"');
    expect(filterSource).toContain("<DiscoverySearchField value={query} onChange={onQueryChange} placeholder={placeholder} maxLength={maxLength} />");
    expect(filterSource).toContain('mode === "experiences"');
    expect(filterSource).toContain("Checkbox");
    expect(exploreSource).toContain('data-testid="experience-active-filters"');
  });

  it("matches the compact Events pill style with the Explore switch in the page title's actions", () => {
    expect(exploreSource).toMatch(/actions=\{\s*<div className="inline-flex shrink-0 rounded-full border border-border bg-card p-1">/);
    expect(exploreSource).toContain("rounded-full border border-border bg-card p-1");
    expect(exploreSource).toContain("min-h-10 items-center gap-1.5 rounded-full px-4 text-sm font-semibold");
    expect(exploreSource).toContain('aria-pressed={tab === "destinations"}');
    expect(exploreSource).toContain('aria-pressed={tab === "experiences"}');
    expect(exploreSource).toContain("bg-primary text-white");
  });

  it("shows the postcard board instead of the StoryMap and the zone grid on Destinations", () => {
    expect(exploreSource).not.toContain("<StoryMap");
    expect(exploreSource).not.toContain("ZONE_ORDER");
    expect(exploreSource).toContain("<ExplorePostcardBoard activities={displayActivities}");
  });

  it("starts the search row 24px under the line without shrinking its 48px fields", () => {
    expect(filterSource).toContain('"md:flex-row md:items-end md:gap-8 md:*:-mt-3.5"');
    expect(filterSource).toContain('"sm:flex-row sm:items-end sm:gap-8 sm:*:-mt-3.5"');
    expect(filterSource).toContain("flex flex-col gap-1 [&>*:first-child]:-mt-3.5 ${layout}");
    expect(filterSource).toContain("flex min-h-12 min-w-0 flex-1 items-center");
  });
});
