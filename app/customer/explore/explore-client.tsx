"use client";

import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { localizeMalaysiaState } from "@/lib/i18n/malaysia-states";
import { CalendarDays, LayoutList, Map, MapPin, X } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import * as catalogueDomain from "@/backend/domains/catalogue";
import { ActivityCard } from "@/components/customer/activity-card";
import { CardStatus } from "@/components/customer/card-frame";
import { toDiscoveryCatalogueCard } from "@/lib/customer/product-catalogue";
import { CustomerDiscoveryFilterPanel, DiscoveryToolbar } from "@/components/customer/discovery-filters";
import { Pagination } from "@/components/shared/pagination";
import { CustomerCardGrid, CustomerPageTitle, CustomerSectionHeader } from "@/components/customer/customer-page-shell";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ExplorePostcardBoard } from "@/components/customer/explore-postcard-board";
import type { ComputedActivity } from "@/backend/core/types";
import { parseDiscoveryQuery, serializeDiscoveryQuery, type DiscoveryQuery } from "@/lib/customer/discovery-query";
import { createClient } from "@/lib/supabase/client";
import { groupAccommodationByProperty, rankDiscoveryResults } from "@/lib/customer/discovery-ranking";
import type { DiscoveryResult, SponsoredPlacement } from "@/backend/core/types";
import { CATEGORY_DETAILS } from "@/lib/customer/category-details";
import { canonicalCategorySlug, type RealCategorySlug } from "@/lib/customer/discovery-categories";
import { EventCard } from "@/components/customer/event-card";
import { VendorCard, type CustomerVendorCardVendor } from "@/components/customer/vendor-card";
import { EventsMonthGrid, formatExploreRange, SEE_MORE_TEXT } from "@/app/customer/events/events-date-header";
import { filterExploreEvents, listEventStops, matchExploreVendors, nextDateRange, parseExploreDateRange, type DateRange } from "@/lib/customer/explore-events";
import { getMalaysiaDateInputValue } from "@/lib/datetime/date-input";
import { DEFAULT_LOCALE, isAppLocale } from "@/lib/i18n/locale";
import type { PromotionCampaignPublic } from "@/lib/promotion-campaigns/types";

type ExploreTab = "destinations" | "experiences";
type ExperienceSort = "recommended" | "name_asc" | "price_asc" | "rating_desc";
const EXPERIENCE_PAGE_SIZE = 8;
const EVENT_PAGE_SIZE = 6;
const VENDOR_RESULT_LIMIT = 12;

function buildExploreHref(filters: DiscoveryQuery, tab: ExploreTab, sort: ExperienceSort = "recommended", page = 1, range: DateRange | null = null) {
  const params = serializeDiscoveryQuery(filters);
  if (tab === "experiences") {
    params.set("tab", "experiences");
    // The List's date range (Map ignores dates).
    if (range) {
      params.set("from", range.from);
      params.set("to", range.to);
    }
    if (sort !== "recommended") params.set("sort", sort);
    else params.delete("sort");
    if (page > 1) params.set("page", String(page));
    else params.delete("page");
  } else {
    params.delete("tab");
    params.delete("sort");
    params.delete("page");
  }
  const query = params.toString();
  return query ? `/customer/explore?${query}` : "/customer/explore";
}

function readExperienceSort(value: string | null): ExperienceSort {
  return value === "name_asc" || value === "price_asc" || value === "rating_desc" ? value : "recommended";
}

function normalizeExperienceFilters(filters: DiscoveryQuery): DiscoveryQuery {
  const types = [...new Set(filters.types.flatMap((token) => {
    const separator = token.indexOf(":");
    if (separator < 1) return [];
    const category = canonicalCategorySlug(token.slice(0, separator));
    const type = token.slice(separator + 1);
    return category && CATEGORY_DETAILS[category].types.some((option) => option.slug === type)
      ? [`${category}:${type}`]
      : [];
  }))];
  const typeCategories = types.map((token) => token.slice(0, token.indexOf(":")));
  const categories = [...new Set([
    ...filters.categories.map(canonicalCategorySlug).filter((category): category is RealCategorySlug => category !== null),
    ...typeCategories,
  ])];
  return {
    ...filters,
    categories,
    types,
    priceMax: null,
    operatingDays: [],
    hoursMode: "during",
    timeAt: null,
    timeFrom: null,
    timeTo: null,
    overnight: false,
    freeOnly: false,
    bookableOnly: false,
  };
}

export function ExploreClient({
  initialActivities,
  statesWithPlaces = [],
  listedStates,
  dataUnavailable = false,
  campaigns = [],
  campaignsUnavailable = false,
  directoryVendors = [],
}: {
  initialActivities: ComputedActivity[];
  statesWithPlaces?: string[];
  listedStates?: string[];
  dataUnavailable?: boolean;
  campaigns?: PromotionCampaignPublic[];
  campaignsUnavailable?: boolean;
  directoryVendors?: CustomerVendorCardVendor[];
}) {
  const { t, i18n } = useTranslation("customer");
  const locale = isAppLocale(i18n?.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const [today] = useState(() => getMalaysiaDateInputValue());
  // The clock is read after mount so server and client markup agree (as on the Events page).
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    const timer = window.setTimeout(() => setNow(new Date()), 0);
    return () => window.clearTimeout(timer);
  }, []);
  const router = useRouter();
  const searchParams = useSearchParams();
  const db = useMemo(() => (
    process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
      ? createClient()
      : null
  ), []);
  const impressedPlacementIds = useRef(new Set<string>());
  const [tab, setTab] = useState<ExploreTab>(() => searchParams.get("tab") === "experiences" ? "experiences" : "destinations");
  const [filters, setFilters] = useState<DiscoveryQuery>(() => {
    const parsed = parseDiscoveryQuery(new URLSearchParams(searchParams.toString()));
    return searchParams.get("tab") === "experiences" ? normalizeExperienceFilters(parsed) : parsed;
  });
  const [sort, setSort] = useState<ExperienceSort>(() => readExperienceSort(searchParams.get("sort")));
  const [dateRange, setDateRange] = useState<DateRange | null>(() => (
    searchParams.get("tab") === "experiences" ? parseExploreDateRange({ from: searchParams.get("from"), to: searchParams.get("to") }, today) : null
  ));
  const activeSort = tab === "experiences" ? sort : "recommended";
  const [debouncedQuery, setDebouncedQuery] = useState(filters.q);
  // The cached candidates arrive in popularity order; the default view is ⭐ first, then name.
  const orderedInitialActivities = useMemo(() => catalogueDomain.sortExploreActivities({ sort: "recommended" }, initialActivities), [initialActivities]);
  const [activities, setActivities] = useState<DiscoveryResult[]>(() => orderedInitialActivities.map((activity) => ({ ...activity, sponsorship: null })));
  const [experienceFiltersOpen, setExperienceFiltersOpen] = useState(false);
  const initialCandidatesExpireAt = useRef<number | null>(null);
  const displayActivities = useMemo(() => groupAccommodationByProperty(activities), [activities]);
  const rawPageParam = searchParams.get("page");
  const parsedPage = rawPageParam === null ? 1 : Number(rawPageParam);
  const requestedPage = Number.isSafeInteger(parsedPage) && parsedPage > 0 ? parsedPage : 1;
  const totalExperiencePages = Math.max(1, Math.ceil(displayActivities.length / EXPERIENCE_PAGE_SIZE));
  const currentExperiencePage = Math.min(requestedPage, totalExperiencePages);
  const visibleActivities = displayActivities.slice(
    (currentExperiencePage - 1) * EXPERIENCE_PAGE_SIZE,
    currentExperiencePage * EXPERIENCE_PAGE_SIZE,
  );

  useEffect(() => {
    if (tab !== "experiences") return;
    const canonicalHref = buildExploreHref(filters, "experiences", activeSort, currentExperiencePage, dateRange);
    const canonicalQuery = canonicalHref.split("?")[1] ?? "";
    if (searchParams.toString() === canonicalQuery) return;
    router.replace(canonicalHref);
  }, [activeSort, currentExperiencePage, dateRange, filters, router, searchParams, tab]);

  useEffect(() => {
    const html = document.documentElement;
    const body = document.body;
    const previousOverflowX = html.style.overflowX;
    const previousBodyOverflowX = body.style.overflowX;
    html.style.overflowX = "clip";
    body.style.overflowX = "clip";
    return () => {
      html.style.overflowX = previousOverflowX;
      body.style.overflowX = previousBodyOverflowX;
    };
  }, []);

  useEffect(() => {
    const timeout = globalThis.setTimeout(() => setDebouncedQuery(filters.q), 250);
    return () => globalThis.clearTimeout(timeout);
  }, [filters.q]);

  const searchQuery = useMemo(() => ({
    q: debouncedQuery.trim(),
    state: filters.state,
    categories: filters.categories,
    types: filters.types,
    priceMax: filters.priceMax,
    operatingDays: filters.operatingDays,
    hoursMode: filters.hoursMode,
    timeAt: filters.timeAt,
    timeFrom: filters.timeFrom,
    timeTo: filters.timeTo,
    overnight: filters.overnight,
    openNow: filters.openNow,
    freeOnly: filters.freeOnly,
    bookableOnly: filters.bookableOnly,
    hiddenGemOnly: filters.hiddenGemOnly,
    familyFriendlyOnly: filters.familyFriendlyOnly,
    coupleFriendlyOnly: filters.coupleFriendlyOnly,
    sort: activeSort,
  }), [
    debouncedQuery,
    filters.state,
    filters.categories,
    filters.types,
    filters.priceMax,
    filters.operatingDays,
    filters.hoursMode,
    filters.timeAt,
    filters.timeFrom,
    filters.timeTo,
    filters.overnight,
    filters.openNow,
    filters.freeOnly,
    filters.bookableOnly,
    filters.hiddenGemOnly,
    filters.familyFriendlyOnly,
    filters.coupleFriendlyOnly,
    activeSort,
  ]);
  const hasSearchCriteria = Boolean(
    searchQuery.q ||
    (searchQuery.state && searchQuery.state !== "All Malaysia") ||
    searchQuery.categories.length ||
    searchQuery.types.length ||
    searchQuery.priceMax !== null ||
    searchQuery.operatingDays.length ||
    searchQuery.hoursMode !== "during" ||
    searchQuery.timeAt ||
    searchQuery.timeFrom ||
    searchQuery.timeTo ||
    searchQuery.overnight ||
    searchQuery.openNow ||
    searchQuery.freeOnly ||
    searchQuery.bookableOnly ||
    searchQuery.hiddenGemOnly ||
    searchQuery.familyFriendlyOnly ||
    searchQuery.coupleFriendlyOnly ||
    activeSort !== "recommended",
  );
  const hasOutletCandidateFilter = Boolean(
    searchQuery.q || searchQuery.state || searchQuery.openNow ||
    searchQuery.hiddenGemOnly || searchQuery.familyFriendlyOnly || searchQuery.coupleFriendlyOnly ||
    searchQuery.types.some((type) => type.startsWith("accommodation:")),
  );

  useEffect(() => {
    if (initialCandidatesExpireAt.current === null) {
      initialCandidatesExpireAt.current = Date.now() + 60_000;
    }
    let cancelled = false;
    const requestedAt = new Date().toISOString();
    const placementsRequest = db
      ? db
        .rpc("list_active_sponsored_discovery_placements")
      : Promise.resolve({ data: [], error: null });
    const activitiesRequest = hasSearchCriteria
      ? !hasOutletCandidateFilter && Date.now() < initialCandidatesExpireAt.current && typeof catalogueDomain.filterExploreActivities === "function"
        ? Promise.resolve().then(() => catalogueDomain.filterExploreActivities(searchQuery, initialActivities))
        : catalogueDomain.searchExploreActivities(searchQuery)
      : Promise.resolve(orderedInitialActivities);
    Promise.all([
      activitiesRequest,
      placementsRequest,
    ]).then(([nextActivities, placementsResult]) => {
      if (cancelled) return;
      const placements = placementsResult.error ? [] : ((placementsResult.data ?? []) as Array<{
        id: string;
        product_id: string;
        state: string | null;
        category_slug: string | null;
        starts_at: string;
        ends_at: string;
        priority: number;
        status: SponsoredPlacement["status"];
      }>).map((placement): SponsoredPlacement => ({
        id: placement.id,
        productId: placement.product_id,
        state: placement.state,
        categorySlug: placement.category_slug,
        startsAt: placement.starts_at,
        endsAt: placement.ends_at,
        priority: placement.priority,
        status: placement.status,
      }));
      setActivities(rankDiscoveryResults({
        activities: nextActivities,
        placements,
        filters: searchQuery,
        now: requestedAt,
      }));
    }).catch(() => {
      if (!cancelled) setActivities([]);
    });
    return () => { cancelled = true; };
  }, [db, hasOutletCandidateFilter, hasSearchCriteria, initialActivities, orderedInitialActivities, searchQuery]);

  const recordSponsoredEvent = useCallback((activity: DiscoveryResult, eventType: "impression" | "click") => {
    if (!activity.sponsorship) return;
    void fetch(`/api/sponsored-placements/${activity.sponsorship.placementId}/events`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ eventType, productId: activity.id }),
      keepalive: true,
    });
  }, []);

  useEffect(() => {
    for (const activity of activities) {
      const placementId = activity.sponsorship?.placementId;
      if (!placementId || impressedPlacementIds.current.has(placementId)) continue;
      impressedPlacementIds.current.add(placementId);
      recordSponsoredEvent(activity, "impression");
    }
  }, [activities, recordSponsoredEvent]);

  const hasActiveFilters = Boolean(
    dateRange || filters.q.trim() || filters.state || filters.categories.length || filters.types.length || filters.priceMax !== null || filters.operatingDays.length || filters.hoursMode !== "during" || filters.timeAt || filters.timeFrom || filters.timeTo || filters.overnight || filters.openNow ||
    filters.freeOnly || filters.bookableOnly || filters.hiddenGemOnly || filters.familyFriendlyOnly || filters.coupleFriendlyOnly,
  );

  // One removable chip per applied experience facet; the Filters count is the chip count.
  const experienceChips: { key: string; label: string; icon?: "state" | "date"; remove: Partial<DiscoveryQuery> }[] = [
    ...(dateRange ? [{ key: "date", label: formatExploreRange(dateRange, locale), icon: "date" as const, remove: {} }] : []),
    ...(filters.state && filters.state !== "All Malaysia" ? [{ key: "state", label: localizeMalaysiaState(filters.state, t), icon: "state" as const, remove: { state: null } }] : []),
    ...filters.categories.map((category) => ({
      key: `category-${category}`,
      label: t(`categories.${category}`),
      remove: { categories: filters.categories.filter((item) => item !== category), types: filters.types.filter((item) => !item.startsWith(`${category}:`)) },
    })),
    ...filters.types.map((token) => ({ key: `type-${token}`, label: t(`ui.map.types.${token.split(":")[1]}`), remove: { types: filters.types.filter((item) => item !== token) } })),
    ...(filters.openNow ? [{ key: "openNow", label: t("ui.labels.openNow"), remove: { openNow: false } }] : []),
    ...(["hiddenGemOnly", "familyFriendlyOnly", "coupleFriendlyOnly"] as const)
      .filter((key) => filters[key])
      .map((key) => ({ key, label: t(`ui.discovery.${key}`), remove: { [key]: false } })),
  ];
  const updateFilters = (patch: Partial<DiscoveryQuery>) => {
    const merged = { ...filters, ...patch };
    const next = tab === "experiences" ? normalizeExperienceFilters(merged) : merged;
    setFilters(next);
    router.replace(buildExploreHref(next, tab, activeSort, 1, dateRange));
  };

  const changeDateRange = (next: DateRange | null) => {
    setDateRange(next);
    router.replace(buildExploreHref(filters, "experiences", activeSort, 1, next));
  };

  // One entry per location of the events matching the search, each narrowed by its own state and dates; the calendar
  // counts ignore search and state, like the Events page.
  const eventStops = useMemo(
    () => listEventStops(filterExploreEvents(campaigns, { today, q: filters.q, state: null, range: null }), { today, state: filters.state, range: dateRange }),
    [campaigns, dateRange, filters.q, filters.state, today],
  );
  // ponytail: per-day counts recompute on render; cache by day if events grow past ~100.
  // Event page lives in state, not the URL (the List URL already owns ?page= for products). It belongs to the filters
  // it was picked under, so new filters start at page 1, and it is clamped so a shrunk list never shows an empty page.
  const eventFilterKey = `${filters.q}|${filters.state ?? ""}|${dateRange?.from ?? ""}|${dateRange?.to ?? ""}`;
  const [eventPageState, setEventPageState] = useState({ key: eventFilterKey, page: 1 });
  const totalEventPages = Math.max(1, Math.ceil(eventStops.length / EVENT_PAGE_SIZE));
  const currentEventPage = Math.min(eventPageState.key === eventFilterKey ? eventPageState.page : 1, totalEventPages);
  const pagedEvents = eventStops.slice((currentEventPage - 1) * EVENT_PAGE_SIZE, currentEventPage * EVENT_PAGE_SIZE);
  const countEventsOn = (day: string) => filterExploreEvents(campaigns, { today, q: "", state: null, range: { from: day, to: day } }).length;
  // ponytail: vendor results capped at 12, add Pagination if users search broad terms.
  const vendorResults = useMemo(
    () => matchExploreVendors(filters.q, directoryVendors, campaigns, today).slice(0, VENDOR_RESULT_LIMIT),
    [campaigns, directoryVendors, filters.q, today],
  );
  const eventDay = dateRange && dateRange.from === dateRange.to ? dateRange.from : null;

  const changeTab = (nextTab: ExploreTab) => {
    // Destinations has no filter controls, so filters set on Experiences must not silently shape the postcard board.
    const nextFilters = nextTab === "experiences" ? normalizeExperienceFilters(filters) : parseDiscoveryQuery(new URLSearchParams());
    setTab(nextTab);
    setFilters(nextFilters);
    // Map ignores dates (D4), so leaving the List drops the range.
    const nextRange = nextTab === "experiences" ? dateRange : null;
    setDateRange(nextRange);
    router.replace(buildExploreHref(nextFilters, nextTab, nextTab === "experiences" ? sort : "recommended", 1, nextRange));
  };

  // A postcard's "See in list": the List filtered to that state (Map keeps no other filters).
  const showStateInList = (state: string) => {
    const nextFilters = normalizeExperienceFilters({ ...parseDiscoveryQuery(new URLSearchParams()), state });
    setTab("experiences");
    setFilters(nextFilters);
    router.replace(buildExploreHref(nextFilters, "experiences", sort));
  };

  const changeExperienceSort = (nextSort: ExperienceSort) => {
    setSort(nextSort);
    router.replace(buildExploreHref(filters, "experiences", nextSort, 1, dateRange));
  };

  const changeExperiencePage = (page: number) => {
    const nextPage = Math.min(Math.max(page, 1), totalExperiencePages);
    router.replace(buildExploreHref(filters, "experiences", activeSort, nextPage, dateRange));
  };

  const clearFilters = () => {
    const next: DiscoveryQuery = { q: "", state: null, categories: [], types: [], priceMax: null, operatingDays: [], hoursMode: "during", timeAt: null, timeFrom: null, timeTo: null, overnight: false, openNow: false, freeOnly: false, bookableOnly: false, hiddenGemOnly: false, familyFriendlyOnly: false, coupleFriendlyOnly: false };
    setFilters(next);
    setSort("recommended");
    setDateRange(null);
    router.replace(buildExploreHref(next, tab, "recommended"));
  };

  return (
    <div className={`min-h-screen overflow-x-clip bg-background${tab === "destinations" ? " lg:h-[calc(100svh-var(--customer-header-h,4.3125rem)-2rem)] lg:min-h-0 lg:flex lg:flex-col [@media(min-width:1024px)_and_(max-height:599.98px)]:h-auto" : ""}`}>
      {dataUnavailable && (
        <p role="status" className="mx-auto w-full max-w-7xl shrink-0 px-4 py-3 text-sm text-muted-foreground sm:px-6">
          {t("ui.states.loadingError")}
        </p>
      )}
      {/* Header: the standard page title; switching tabs keeps it in place. */}
      <div className="shrink-0">
        <CustomerPageTitle
          eyebrow={t("ui.explore.eyebrow")}
          title={t("ui.explore.title")}
          actions={
            <div className="inline-flex shrink-0 rounded-full border border-border bg-card p-1">
              <button
                type="button"
                aria-pressed={tab === "destinations"}
                onClick={() => changeTab("destinations")}
                className={`inline-flex min-h-10 items-center gap-1.5 rounded-full px-4 text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 ${
                  tab === "destinations"
                    ? "bg-primary text-white"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Map size={15} aria-hidden="true" />
                {t("ui.promotionCampaigns.views.map")}
              </button>
              <button
                type="button"
                aria-pressed={tab === "experiences"}
                onClick={() => changeTab("experiences")}
                className={`inline-flex min-h-10 items-center gap-1.5 rounded-full px-4 text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 ${
                  tab === "experiences"
                    ? "bg-primary text-white"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <LayoutList size={15} aria-hidden="true" />
                {t("ui.promotionCampaigns.views.list")}
              </button>
            </div>
          }
        />
      </div>

      {/* Destinations tab */}
      {tab === "destinations" && (
        <ExplorePostcardBoard activities={displayActivities} listedStates={listedStates} campaigns={campaigns} statesWithPlaces={statesWithPlaces} onShowList={showStateInList} />
      )}

      {/* Experiences tab */}
      {tab === "experiences" && (
        <Dialog open={experienceFiltersOpen} onOpenChange={setExperienceFiltersOpen}>
          <div className="mx-auto max-w-7xl px-4 pb-12 sm:px-6">
            <section className="min-w-0">
              <DiscoveryToolbar
                className={experienceChips.length > 0 ? "mb-4" : "mb-12"}
                testIds={{ bar: "experience-toolbar", filters: "experience-filter-trigger" }}
                query={filters.q}
                onQueryChange={(q) => updateFilters({ q })}
                filterCount={experienceChips.length}
                sort={sort}
                defaultSort="recommended"
                onSortChange={(value) => changeExperienceSort(readExperienceSort(value))}
                sortOptions={[
                  { value: "recommended", label: t("ui.explore.sortRecommended") },
                  { value: "name_asc", label: t("ui.explore.sortNameAsc") },
                  { value: "price_asc", label: t("ui.explore.sortPriceAsc") },
                  { value: "rating_desc", label: t("ui.explore.sortRatingDesc") },
                ]}
              />
              {experienceChips.length > 0 && (
                <div data-testid="experience-active-filters" className="mb-12 flex flex-wrap items-center gap-2.5">
                  {experienceChips.map((chip) => (
                    <button
                      key={chip.key}
                      type="button"
                      aria-label={t("ui.discovery.removeFilter", { label: chip.label })}
                      onClick={() => (chip.key === "date" ? changeDateRange(null) : updateFilters(chip.remove))}
                      className="inline-flex h-[34px] items-center gap-2 rounded-full border-[1.5px] border-primary pl-3 pr-2.5 text-[13px] font-bold text-primary transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                    >
                      {chip.icon === "state" && <MapPin size={15} aria-hidden="true" />}
                      {chip.icon === "date" && <CalendarDays size={15} aria-hidden="true" />}
                      {chip.label}
                      <X size={15} aria-hidden="true" />
                    </button>
                  ))}
                  <button type="button" onClick={clearFilters} className="px-0.5 py-1.5 text-[13px] font-bold text-primary underline underline-offset-4 hover:text-primary/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40">
                    {t("ui.actions.clearFilters")}
                  </button>
                </div>
              )}
              <section aria-labelledby="explore-events-heading" className="mb-12">
                <CustomerSectionHeader
                  id="explore-events-heading"
                  title={dateRange ? formatExploreRange(dateRange, locale) : t("ui.promotionCampaigns.allEvents")}
                  action={campaignsUnavailable ? undefined : <span className="text-sm font-semibold text-muted-foreground">{t("ui.promotionCampaigns.locationCount", { count: eventStops.length })}</span>}
                />
                {campaignsUnavailable ? (
                  <div role="alert" className="rounded-2xl border border-destructive/25 bg-destructive/5 p-5">
                    <p className="font-semibold text-foreground">{t("ui.promotionCampaigns.loadError")}</p>
                  </div>
                ) : eventStops.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-border p-10 text-center text-sm font-semibold text-foreground">
                    {t(dateRange ? (eventDay ? "ui.promotionCampaigns.dateEmpty" : "ui.explore.rangeEmpty") : "ui.explore.noEvents")}
                  </div>
                ) : (
                  <>
                    {/* Another day: no clock, so a running location never says Open now for a day that is not today. */}
                    <CustomerCardGrid className="grid-cols-1 gap-x-4 gap-y-6 lg:gap-x-6 lg:grid-cols-2">
                      {pagedEvents.map(({ campaign, location }) => <EventCard key={location.id} campaign={campaign} location={location} now={eventDay && eventDay !== today ? null : now} showHours={eventDay !== null} />)}
                    </CustomerCardGrid>
                    {eventStops.length > EVENT_PAGE_SIZE && (
                      <Pagination
                        ariaLabel={t("ui.pagination.eventPages")}
                        currentPage={currentEventPage}
                        onPageChange={(page) => setEventPageState({ key: eventFilterKey, page: Math.min(Math.max(page, 1), totalEventPages) })}
                        pageSize={EVENT_PAGE_SIZE}
                        totalItems={eventStops.length}
                        totalPages={totalEventPages}
                      />
                    )}
                  </>
                )}
              </section>
              {vendorResults.length > 0 && (
                <section aria-labelledby="explore-vendors-heading" className="mb-12">
                  <CustomerSectionHeader id="explore-vendors-heading" title={t("navigation.search")} />
                  <CustomerCardGrid className="grid-cols-2 gap-x-3.5 gap-y-6 lg:grid-cols-3 lg:gap-x-6 lg:gap-y-7 xl:grid-cols-4">
                    {vendorResults.map((vendor, index) => (
                      <VendorCard
                        key={vendor.id}
                        vendor={vendor}
                        index={index}
                        info={vendor.eventTitle ? <CardStatus tone="open">{t("ui.explore.atEvent", { event: vendor.eventTitle })}</CardStatus> : undefined}
                      />
                    ))}
                  </CustomerCardGrid>
                </section>
              )}
              <CustomerSectionHeader id="explore-products-heading" title={t("ui.explore.moreAroundMalaysia")} />
              {displayActivities.length === 0 ? (
                dataUnavailable ? null : (
                  <div className="rounded-2xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
                    <p className="font-semibold text-foreground">{t("ui.explore.noExperiences")}</p>
                    {hasActiveFilters && <p className="mt-2">{t("ui.explore.emptyExperienceFilters")}</p>}
                    {hasActiveFilters && <button type="button" onClick={clearFilters} className="mt-4 rounded-full border border-primary px-4 py-2 text-xs font-bold text-primary hover:bg-secondary">{t("ui.actions.clearFilters")}</button>}
                  </div>
                )
              ) : (
                <CustomerCardGrid className="grid-cols-2 gap-x-3.5 gap-y-6 lg:grid-cols-3 lg:gap-x-6 lg:gap-y-7 xl:grid-cols-4">
                  {visibleActivities.map((a) => (
                    a.property
                      ? <ActivityCard key={a.id} activity={a} returnTo={buildExploreHref(filters, tab, activeSort, currentExperiencePage, dateRange)} onSponsoredClick={a.sponsorship ? () => recordSponsoredEvent(a, "click") : undefined} />
                      : <ActivityCard key={a.id} listing={toDiscoveryCatalogueCard(a)} returnTo={buildExploreHref(filters, tab, activeSort, currentExperiencePage, dateRange)} onSponsoredClick={a.sponsorship ? () => recordSponsoredEvent(a, "click") : undefined} />
                  ))}
                </CustomerCardGrid>
              )}
              {displayActivities.length > 0 && (
                <Pagination
                  ariaLabel={t("ui.pagination.experiencePages")}
                  currentPage={currentExperiencePage}
                  onPageChange={changeExperiencePage}
                  pageSize={EXPERIENCE_PAGE_SIZE}
                  totalItems={displayActivities.length}
                  totalPages={totalExperiencePages}
                />
              )}
            </section>
          </div>
          <DialogContent
            id="experience-filter-dialog"
            data-testid="experience-filter-dialog"
            aria-labelledby="experience-filter-title"
            aria-describedby="experience-filter-description"
            className="fixed inset-y-0 right-0 left-auto top-0 z-50 flex h-dvh max-h-dvh w-full max-w-[430px] translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden rounded-none border-y-0 border-r-0 p-0 shadow-xl duration-200 data-[state=open]:slide-in-from-right data-[state=closed]:slide-out-to-right sm:max-w-[430px]"
          >
            <DialogHeader className="shrink-0 border-b border-border px-5 py-5 pr-14">
              <DialogTitle id="experience-filter-title" className="text-primary">{t("ui.explore.filterDrawerTitle")}</DialogTitle>
              <DialogDescription id="experience-filter-description" className="text-sm text-muted-foreground">
                {t("ui.explore.filterDrawerDescription")}
              </DialogDescription>
            </DialogHeader>
            <div className="min-h-0 flex-1 overflow-y-auto p-5">
                <section aria-labelledby="explore-date-filter-heading" className="mb-6 border-b border-border pb-5">
                  <div className="mb-2 flex items-center justify-between gap-3">
                    <h3 id="explore-date-filter-heading" className="text-sm font-bold text-foreground">{t("ui.explore.dateFilter")}</h3>
                    {dateRange && <button type="button" onClick={() => changeDateRange(null)} className={SEE_MORE_TEXT}>{t("ui.explore.allDates")}</button>}
                  </div>
                  <EventsMonthGrid
                    today={today}
                    locale={locale}
                    countOn={countEventsOn}
                    isSelected={(day) => day === dateRange?.from || day === dateRange?.to}
                    isInRange={(day) => Boolean(dateRange && day > dateRange.from && day < dateRange.to)}
                    onPick={(day) => changeDateRange(nextDateRange(dateRange, day))}
                    initialMonth={`${(dateRange?.from ?? today).slice(0, 7)}-01`}
                    autoFocusSelected={false}
                  />
                </section>
                <CustomerDiscoveryFilterPanel
                  layout="sidebar"
                  mode="experiences"
                  value={filters}
                  hasActiveFilters={hasActiveFilters}
                  onChange={updateFilters}
                  onClear={clearFilters}
                  category={null}
                  onCategoryChange={() => undefined}
                />
            </div>
            <div className="flex shrink-0 items-center gap-4 border-t border-border bg-background px-5 py-4">
              <button type="button" onClick={clearFilters} className="px-0.5 py-1.5 text-[13px] font-bold text-primary underline underline-offset-4 hover:text-primary/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40">
                {t("ui.actions.clearFilters")}
              </button>
              <Button type="button" className="h-11 flex-1 rounded-xl font-bold" onClick={() => setExperienceFiltersOpen(false)}>
                {t("ui.explore.showResultsCount", { count: displayActivities.length + eventStops.length })}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
