"use client";

import Link from "next/link";
import Image from "next/image";
import { useTranslation } from "react-i18next";
import { useMemo, useState } from "react";
import { ArrowRight, ChevronDown, Clock3, ImageOff, MapPin, Navigation, SlidersHorizontal, Star, X } from "lucide-react";
import { DEMO_STATES, getState } from "@/lib/demo-map/data";
import { getStateFlagSrc } from "@/lib/demo-map/state-flags";
import { activityToMapPlace } from "@/lib/demo-map/adapt";
import { useWishlist } from "@/components/providers/wishlist";
import { SaveToggleButton } from "@/components/customer/save-toggle-button";
import { useCustomerCapabilityGate } from "@/components/customer/use-customer-capability-gate";
import { CUSTOMER_CAPABILITY } from "@/lib/auth/customer-capabilities";
import { CategoryIcon } from "@/components/customer/category-icon";
import { CATEGORY_DETAILS } from "@/lib/customer/category-details";
import { getOutletShopHref } from "@/lib/customer/shop-navigation";
import { buildActivityPath } from "@/lib/customer/navigation-context";
import type { ComputedActivity } from "@/backend/core/types";
import type { DiscoveryQuery } from "@/lib/customer/discovery-query";
import type { StateCounts } from "./malaysia-state-map";
import { MyLawatanExploreMap } from "./mylawatan-explore-map";
import { MALAYSIA_DESTINATIONS } from "@/lib/customer/malaysia-destinations";
import { HIDDEN_GEM_SYMBOL } from "@/lib/i18n/invariant-tokens";
import { localizeMalaysiaDestination, localizeMalaysiaState } from "@/lib/i18n/malaysia-states";
import { ReferencePrice } from "@/components/shared/reference-price";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

function StateOptionContent({ stateId, label }: { stateId: string | null; label: string }) {
  const flagSrc = getStateFlagSrc(stateId);

  return (
    <span className="flex min-w-0 items-center gap-3">
      <Image
        src={flagSrc}
        alt=""
        aria-hidden="true"
        width={40}
        height={20}
        unoptimized
        className="h-5 w-10 shrink-0 rounded-[3px] border border-border/70 bg-white object-contain"
      />
      <span className="truncate">{label}</span>
    </span>
  );
}

// Display metadata for the 4 real categories — Hidden Gem is a collection
// filter backed by the listing flag and is rendered separately below.
const CATEGORY_META: Record<string, { label: string }> = {
  food: { label: "Food" },
  activity: { label: "Activity" },
  accommodation: { label: "Accommodation" },
  retail: { label: "Retail" },
};

type BadgeKey = "hidden_gem" | "family_friendly" | "couple_friendly";
const BADGE_OPTIONS: { key: BadgeKey; label: string }[] = [
  { key: "family_friendly", label: "Family Friendly" },
  { key: "couple_friendly", label: "Couple Friendly" },
];

type StoryMapActivity = ComputedActivity & {
  sponsorship: { placementId: string; label: "Sponsored" } | null;
};

function StateDetailPanel({
  selectedStateId,
  stateCounts,
  activities,
  onSelectState,
  onSelectPlace,
}: {
  selectedStateId: string | null;
  stateCounts: StateCounts;
  activities: StoryMapActivity[];
  onSelectState: (stateId: string | null) => void;
  onSelectPlace: (placeId: string) => void;
}) {
  const { t } = useTranslation("customer");
  const selectedState = selectedStateId ? getState(selectedStateId) : undefined;
  const selectedStateLabel = selectedState ? localizeMalaysiaState(selectedState.name, t) : undefined;
  const selectedDestination = selectedState ? MALAYSIA_DESTINATIONS.find((destination) => destination.state === selectedState.name) : undefined;
  const localizedDestination = selectedDestination ? localizeMalaysiaDestination(selectedDestination, t) : undefined;
  const placeCount = selectedStateId ? (stateCounts[selectedStateId] ?? []).reduce((total, bucket) => total + bucket.count, 0) : 0;
  const highlights = selectedStateId
    ? activities.filter((activity) => activityToMapPlace(activity).stateId === selectedStateId).slice(0, 3)
    : [];
  const totalPlaces = Object.values(stateCounts).reduce(
    (total, buckets) => total + buckets.reduce((subtotal, bucket) => subtotal + bucket.count, 0),
    0,
  );

  return (
    <aside aria-label={t("ui.map.selectedStateDetails")} className="flex min-h-[280px] flex-col justify-between rounded-[1.8rem] border border-border bg-card p-5 shadow-sm sm:p-6 lg:h-[620px] lg:min-h-0 lg:overflow-y-auto">
      <div>
        <div className="flex items-center justify-between gap-3">
          <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-primary">{t("ui.map.destinationDetail")}</p>
          <MapPin size={18} className="text-cta-orange" aria-hidden="true" />
        </div>
        <h2 className="mt-3 font-[family-name:var(--font-display)] text-2xl font-bold leading-tight text-foreground sm:text-3xl">
          {selectedStateId ? selectedStateLabel ?? t("ui.map.selectedState") : t("ui.map.selectStateToExplore")}
        </h2>

        {selectedState ? (
          <>
            {selectedDestination && localizedDestination && (
              <div data-destination-photo-card className="group relative mt-4 [perspective:1000px]">
                <div aria-hidden="true" className="absolute inset-2 translate-x-2 translate-y-2 rounded-2xl bg-accent/25 shadow-lg transition-transform duration-500 motion-safe:group-hover:translate-x-3 motion-safe:group-hover:translate-y-3 motion-reduce:transition-none" />
                <div className="relative h-36 overflow-hidden rounded-2xl border border-border bg-secondary shadow-[0_12px_24px_rgba(1,0,102,0.16)] transition-[transform,box-shadow] duration-500 transform-gpu motion-safe:group-hover:-translate-y-1 motion-safe:group-hover:rotate-[0.35deg] motion-safe:group-hover:shadow-[0_20px_34px_rgba(1,0,102,0.24)] motion-reduce:transform-none motion-reduce:transition-none sm:h-44">
                  <Image
                    src={selectedDestination.image}
                    alt={localizedDestination.attraction}
                    fill
                    sizes="(max-width: 1024px) 100vw, 280px"
                    className="object-cover transition-transform duration-700 motion-safe:group-hover:scale-[1.04] motion-reduce:transition-none"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-primary/75 via-primary/10 to-transparent" />
                  <div className="absolute inset-x-3 bottom-3">
                    <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-white/75">{localizedDestination.zone}</p>
                    <p className="mt-1 text-sm font-bold text-white">{localizedDestination.attraction}</p>
                  </div>
                </div>
              </div>
            )}
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              {localizedDestination?.tagline ?? (placeCount > 0 ? t("ui.map.placesReady", { count: placeCount }) : t("ui.map.noPublishedPlaces"))}
            </p>
            <div className="mt-5 grid grid-cols-2 gap-2">
              <div className="rounded-2xl bg-secondary px-3 py-3">
                <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-muted-foreground">{t("ui.labels.places")}</p>
                <p className="mt-1 text-xl font-bold text-primary">{placeCount}</p>
              </div>
              <div className="rounded-2xl bg-secondary px-3 py-3">
                <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-muted-foreground">{t("ui.map.categories")}</p>
                <p className="mt-1 text-xl font-bold text-primary">{(stateCounts[selectedState?.id ?? ""] ?? []).length}</p>
              </div>
            </div>
            {highlights.length > 0 && (
              <div className="mt-5">
                <p className="text-[10px] font-bold uppercase tracking-[0.15em] text-muted-foreground">{t("ui.map.placesToStart")}</p>
                <div className="mt-2 space-y-2">
                  {highlights.map((activity) => (
                    <button key={activity.id} type="button" onClick={() => onSelectPlace(activity.id)} className="flex w-full items-center justify-between gap-3 rounded-xl border border-border px-3 py-2 text-left transition hover:border-primary hover:bg-secondary">
                      <span className="flex min-w-0 flex-1 items-center gap-2.5">
                        {activity.image ? (
                          // eslint-disable-next-line @next/next/no-img-element -- catalogue product image
                          <img src={activity.image} alt="" loading="lazy" className="h-10 w-10 shrink-0 rounded-lg object-cover" />
                        ) : (
                          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-secondary text-muted-foreground">
                            <ImageOff size={16} strokeWidth={1.5} aria-hidden="true" />
                          </span>
                        )}
                        <span className="min-w-0 flex-1">
                          <span className="flex min-w-0 flex-wrap items-center gap-1.5 break-words text-sm font-bold text-foreground">
                            {activity.name}
                            {activity.sponsorship && <span className="shrink-0 rounded-full bg-amber-100 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-amber-900">{t("ui.labels.sponsored")}</span>}
                          </span>
                          {activity.categorySlug !== "accommodation" && activity.outlet.hours && <span className="mt-1 block truncate text-[10px] text-muted-foreground">{t("common:format.label", { text: t("ui.labels.operatingHours") })} {activity.outlet.hours}</span>}
                        </span>
                      </span>
                      <ArrowRight size={14} className="shrink-0 text-primary" aria-hidden="true" />
                    </button>
                  ))}
                </div>
              </div>
            )}
          </>
        ) : (
          <>
            <div className="mt-5 grid grid-cols-2 gap-2">
              <div className="rounded-2xl bg-secondary px-3 py-3">
                <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-muted-foreground">{t("ui.map.regions")}</p>
                <p className="mt-1 text-xl font-bold text-primary">16</p>
              </div>
              <div className="rounded-2xl bg-secondary px-3 py-3">
                <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-muted-foreground">{t("ui.labels.places")}</p>
                <p className="mt-1 text-xl font-bold text-primary">{totalPlaces}</p>
              </div>
            </div>
          </>
        )}

        <label htmlFor="explore-state-picker" className="mt-5 block">
          <span className="text-[10px] font-bold uppercase tracking-[0.15em] text-muted-foreground">{t("ui.map.chooseStateLabel")}</span>
          <Select value={selectedStateId ?? "all"} onValueChange={(value) => onSelectState(value === "all" ? null : value)}>
            <SelectTrigger
              id="explore-state-picker"
              aria-label={t("ui.map.chooseStateLabel")}
              className="mt-2 h-12 rounded-2xl border-border bg-background px-3 text-sm font-semibold shadow-sm hover:border-primary/50 focus-visible:border-primary focus-visible:ring-primary/20"
            >
              <SelectValue placeholder={t("ui.map.allStatesTerritories")} />
            </SelectTrigger>
            <SelectContent
              position="popper"
              align="start"
              sideOffset={8}
              className="max-h-[min(24rem,var(--radix-select-content-available-height))] rounded-2xl border-border bg-popover p-1.5 shadow-xl"
            >
              <SelectItem value="all" className="min-h-11 rounded-xl px-3 py-2 font-medium data-[highlighted]:bg-secondary data-[highlighted]:text-primary">
                <StateOptionContent stateId={null} label={t("ui.map.allStatesTerritories")} />
              </SelectItem>
              {DEMO_STATES.map((state) => (
                <SelectItem key={state.id} value={state.id} className="min-h-11 rounded-xl px-3 py-2 font-medium data-[highlighted]:bg-secondary data-[highlighted]:text-primary">
                  <StateOptionContent stateId={state.id} label={localizeMalaysiaState(state.name, t)} />
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </label>
      </div>

      <div className="mt-6 flex flex-wrap items-center gap-2 border-t border-border pt-4">
        {selectedState ? (
          <>
            <button type="button" onClick={() => document.getElementById("explore-experiences")?.scrollIntoView({ behavior: "smooth", block: "start" })} className="inline-flex flex-1 items-center justify-center gap-2 rounded-full bg-primary px-4 py-3 text-xs font-bold text-white transition hover:bg-primary/90">
              {t("ui.map.viewStatePlaces", { state: selectedStateLabel ?? selectedState.name })} <ArrowRight size={14} aria-hidden="true" />
            </button>
            <button type="button" onClick={() => onSelectState(null)} className="rounded-full border border-border px-4 py-3 text-xs font-bold text-muted-foreground transition hover:border-primary hover:text-primary">{t("ui.map.allStatesTerritories")}</button>
          </>
        ) : (
          <p className="text-xs font-semibold text-muted-foreground">{t("ui.map.previewHint")}</p>
        )}
      </div>
    </aside>
  );
}

export function StoryMap({
  activities,
  filters,
  onFilterChange,
  onSponsoredClick,
}: {
  activities: StoryMapActivity[];
  filters: DiscoveryQuery;
  onFilterChange: (patch: Partial<DiscoveryQuery>) => void;
  onSponsoredClick?: (activity: StoryMapActivity) => void;
}) {
  const { t } = useTranslation("customer");
  const gate = useCustomerCapabilityGate();
  const { savedIds, toggleSaved } = useWishlist();
  const [selectedPlaceId, setSelectedPlaceId] = useState<string | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const selectedStateId = DEMO_STATES.find((state) => state.name === filters.state)?.id ?? null;
  const activeFilterCount = filters.categories.length + filters.types.length + Number(filters.hiddenGemOnly) + Number(filters.familyFriendlyOnly) + Number(filters.coupleFriendlyOnly);
  const selectedActivity = activities.find((a) => a.id === selectedPlaceId) ?? null;
  const saved = selectedActivity ? savedIds.has(selectedActivity.id) : false;

  // The map and cards receive the same ordered Explore result set.
  const stateCounts = useMemo(() => {
    const byState: StateCounts = {};
    for (const activity of activities) {
      const place = activityToMapPlace(activity);
      const category = activity.categorySlug;
      const meta = category ? CATEGORY_META[category] : undefined;
      if (!category || !meta) continue;
      const bucket = (byState[place.stateId] ??= []);
      const existing = bucket.find((b) => b.category === category);
      if (existing) existing.count += 1;
      else bucket.push({ category, count: 1 });
    }
    return byState;
  }, [activities]);

  function selectState(stateId: string | null) {
    onFilterChange({ state: stateId ? getState(stateId)?.name ?? null : null });
    setSelectedPlaceId(null);
  }

  function toggleCategory(slug: string) {
    const selected = filters.categories.includes(slug);
    onFilterChange({
      categories: selected ? filters.categories.filter((category) => category !== slug) : [...filters.categories, slug],
      types: selected ? filters.types.filter((token) => !token.startsWith(`${slug}:`)) : filters.types,
    });
  }
  function toggleType(categorySlug: string, typeSlug: string, allTypeSlugs: string[]) {
    const token = `${categorySlug}:${typeSlug}`;
    const currentTypes = filters.types.filter((type) => type.startsWith(`${categorySlug}:`));
    const allTypesSelected = filters.categories.includes(categorySlug) && currentTypes.length === 0;
    const types = allTypesSelected
      ? [...filters.types, ...allTypeSlugs.filter((type) => type !== typeSlug).map((type) => `${categorySlug}:${type}`)]
      : filters.types.includes(token) ? filters.types.filter((type) => type !== token) : [...filters.types, token];
    const categoryTypes = types.filter((type) => type.startsWith(`${categorySlug}:`));
    onFilterChange({
      categories: categoryTypes.length === 0 ? filters.categories.filter((category) => category !== categorySlug) : filters.categories.includes(categorySlug) ? filters.categories : [...filters.categories, categorySlug],
      types: categoryTypes.length === allTypeSlugs.length ? types.filter((type) => !type.startsWith(`${categorySlug}:`)) : types,
    });
  }
  function isTypeChecked(categorySlug: string, typeSlug: string) {
    return filters.types.includes(`${categorySlug}:${typeSlug}`) || (filters.categories.includes(categorySlug) && !filters.types.some((type) => type.startsWith(`${categorySlug}:`)));
  }
  function toggleBadge(key: BadgeKey) {
    const filterKey = key === "hidden_gem" ? "hiddenGemOnly" : key === "family_friendly" ? "familyFriendlyOnly" : "coupleFriendlyOnly";
    onFilterChange({ [filterKey]: !filters[filterKey] });
  }
  function clearFilters() {
    onFilterChange({ categories: [], types: [], hiddenGemOnly: false, familyFriendlyOnly: false, coupleFriendlyOnly: false });
  }

  const categoryFilterPanel = (
    <aside
      id="explore-category-filter"
      className="mt-3 rounded-2xl border border-border/80 bg-card p-4 shadow-sm sm:p-5"
      aria-label={t("ui.map.moreFilters")}
    >
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.14em] text-primary">{t("ui.map.moreFilters")}</p>
          <h3 className="mt-1 text-base font-bold text-foreground">{t("ui.map.refineResults")}</h3>
        </div>
        <SlidersHorizontal size={18} className="text-primary" aria-hidden="true" />
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2 2xl:grid-cols-3">
        {Object.entries(CATEGORY_DETAILS).map(([slug, detail]) => {
          const allTypeSlugs = detail.types.map((t) => t.slug);
          return (
            <details key={slug} className="group rounded-xl border border-border/70 bg-background p-3">
              <summary className="flex min-h-8 cursor-pointer list-none items-center justify-between gap-3 text-sm font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 [&::-webkit-details-marker]:hidden">
                <span className="flex min-w-0 items-center gap-2"><CategoryIcon category={slug} size={16} strokeWidth={1.8} />{t(`categories.${slug}`)}</span>
                <ChevronDown size={16} aria-hidden="true" className="shrink-0 text-primary transition-transform group-open:rotate-180" />
              </summary>
              <div className="mt-3 flex flex-wrap gap-2">
                {detail.types.map((typeOption) => (
                  <button
                    key={typeOption.slug}
                    type="button"
                    aria-pressed={isTypeChecked(slug, typeOption.slug)}
                    onClick={() => toggleType(slug, typeOption.slug, allTypeSlugs)}
                    className={`inline-flex min-h-10 items-center rounded-full border px-3 py-2 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/20 ${isTypeChecked(slug, typeOption.slug) ? "border-primary bg-primary text-white" : "border-border bg-background text-muted-foreground hover:border-primary hover:text-primary"}`}
                  >
                    {t(`ui.map.types.${typeOption.slug}`)}
                  </button>
                ))}
              </div>
            </details>
          );
        })}

        <div className="rounded-xl border border-border/70 bg-background p-3">
          <p className="text-xs font-bold uppercase tracking-[0.1em] text-primary">{t("ui.outlet.goodToKnow")}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              aria-pressed={filters.hiddenGemOnly}
              onClick={() => toggleBadge("hidden_gem")}
              className={`inline-flex min-h-10 items-center gap-2 rounded-full border px-3 py-2 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/20 ${filters.hiddenGemOnly ? "border-primary bg-primary text-white" : "border-border bg-background text-muted-foreground hover:border-primary hover:text-primary"}`}
            >
              {HIDDEN_GEM_SYMBOL} {t("ui.labels.hiddenGem")}
              <span className={`text-[10px] ${filters.hiddenGemOnly ? "text-white/80" : "text-muted-foreground"}`}>{activities.filter((activity) => activity.outlet.badgeSlugs?.includes("hidden_gem")).length}</span>
            </button>
            {BADGE_OPTIONS.map((b) => {
              const selected = b.key === "family_friendly" ? filters.familyFriendlyOnly : filters.coupleFriendlyOnly;
              return (
                <button
                  key={b.key}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => toggleBadge(b.key)}
                  className={`inline-flex min-h-10 items-center rounded-full border px-3 py-2 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/20 ${selected ? "border-primary bg-primary text-white" : "border-border bg-background text-muted-foreground hover:border-primary hover:text-primary"}`}
                >
                  {t(`ui.map.badges.${b.key}`)}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {activeFilterCount > 0 && (
        <div className="mt-4 flex items-center justify-between gap-3 border-t border-border pt-3">
          <span className="text-xs text-muted-foreground">{t("ui.map.activeFilters", { count: activeFilterCount })}</span>
          <button type="button" onClick={clearFilters} className="rounded-full px-3 py-2 text-xs font-bold text-primary hover:bg-secondary focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/20">{t("ui.actions.clearFilters")}</button>
        </div>
      )}
    </aside>
  );

  return (
    <div className="overflow-x-hidden bg-background text-foreground">
      <section className="mx-auto max-w-7xl px-4 py-4 sm:px-6 lg:px-8 lg:py-6">
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1.65fr)_minmax(280px,0.75fr)] lg:items-stretch">
          <div className="relative min-w-0 lg:h-full lg:min-h-0">
            <MyLawatanExploreMap selectedStateId={selectedStateId} onSelectState={selectState} />

            {selectedActivity && (
              <div className="relative z-20 mx-auto mt-3 w-[calc(100%-1.5rem)] max-w-2xl lg:absolute lg:bottom-4 lg:left-1/2 lg:mt-0 lg:-translate-x-1/2">
            <article className="rounded-[1.5rem] border border-border bg-card p-4 shadow-[0_18px_40px_rgba(1,0,102,0.18)] sm:p-5">
              <div className="flex items-start gap-3">
                {selectedActivity.image ? (
                  // eslint-disable-next-line @next/next/no-img-element -- catalogue image, not an optimizable static asset
                  <img src={selectedActivity.image} alt="" className="h-16 w-16 shrink-0 rounded-2xl object-cover" />
                ) : (
                  <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-secondary text-muted-foreground">
                    <ImageOff size={22} strokeWidth={1.5} aria-hidden="true" />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full bg-secondary px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-primary">{selectedActivity.category}</span>
                    {selectedActivity.sponsorship && <span className="rounded-full bg-amber-100 px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-amber-900">{t("ui.labels.sponsored")}</span>}
                  </div>
                  <h2 className="mt-2 truncate font-[family-name:var(--font-display)] text-xl font-bold text-foreground">{selectedActivity.name}</h2>
                  <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground"><MapPin size={12} />{selectedActivity.outlet.city} · {localizeMalaysiaState(selectedActivity.outlet.state, t)}</p>
                </div>
                <SaveToggleButton appearance="icon" saved={saved} iconSize={17} aria-label={t(saved ? "ui.map.removeSavedPlace" : "ui.map.savePlace")} onClick={() => { if (!gate(CUSTOMER_CAPABILITY.ACCOUNT_MUTATION)) return; void toggleSaved(selectedActivity.id); }} className="p-2" />
                <button type="button" aria-label={t("ui.actions.cancel")} onClick={() => setSelectedPlaceId(null)} className="rounded-xl bg-secondary p-2 text-primary hover:bg-muted"><X size={17} /></button>
              </div>
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
                  {selectedActivity.categorySlug !== "accommodation" && selectedActivity.outlet.hours && <span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><span className="font-semibold text-foreground">{t("common:format.label", { text: t("ui.labels.operatingHours") })}</span> {selectedActivity.outlet.hours}</span>}
                  <div className="flex items-center gap-1 text-xs font-bold text-foreground"><Star size={13} fill="var(--accent)" stroke="none" /> {selectedActivity.rating} <span className="font-normal text-muted-foreground">{t("common:format.aside", { text: t("ui.reviews.count", { count: selectedActivity.reviews }) })}</span><ReferencePrice amountMYR={Number(selectedActivity.price)} className="ml-2 font-[family-name:var(--font-mono)] text-sm text-primary" /></div>
                <div className="flex items-center gap-2"><Link href={selectedActivity.categorySlug === "accommodation" ? getOutletShopHref(selectedActivity.outlet.id) : buildActivityPath(selectedActivity.id, undefined, selectedActivity.outlet.id)} onClick={() => onSponsoredClick?.(selectedActivity)} className="inline-flex items-center gap-1.5 rounded-full bg-primary px-4 py-2.5 text-xs font-bold text-white hover:bg-primary/90">{t("ui.map.viewDestination")} <ArrowRight size={13} /></Link><a href={`https://www.google.com/maps/search/?api=1&query=${selectedActivity.outlet.lat},${selectedActivity.outlet.lng}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-full border border-border px-4 py-2.5 text-xs font-bold text-primary hover:bg-secondary"><Navigation size={13} /> {t("ui.actions.getDirections")}</a></div>
              </div>
            </article>
            </div>
            )}
          </div>

          <StateDetailPanel
            selectedStateId={selectedStateId}
            stateCounts={stateCounts}
            activities={activities}
            onSelectState={selectState}
            onSelectPlace={setSelectedPlaceId}
          />

        </div>

        <section id="explore-experiences" className="mt-5 flex min-h-0 flex-col rounded-[1.5rem] border border-border bg-card p-3 shadow-[0_12px_28px_rgba(1,0,102,0.08)] sm:p-4 2xl:p-5">
            <div className="flex shrink-0 items-end justify-between gap-3">
              <div>
                <p className="text-[9px] font-bold uppercase tracking-[0.18em] text-primary 2xl:text-[10px]">{t("ui.map.exploreMalaysia")}</p>
                <h2 className="mt-0.5 font-[family-name:var(--font-display)] text-lg font-bold tracking-tight sm:text-xl 2xl:text-2xl">{selectedStateId ? getState(selectedStateId)?.name : t("ui.search.allMalaysia")}</h2>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {selectedStateId && <button type="button" onClick={() => selectState(null)} className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-1 text-[10px] font-bold text-muted-foreground transition hover:border-primary hover:text-primary"><X size={12} /> {t("ui.map.allStatesTerritories")}</button>}
                <span className="text-xs font-semibold text-muted-foreground">{t("ui.map.placesHere", { count: activities.length })}</span>
              </div>
            </div>

            <div className="mt-3 flex shrink-0 flex-wrap items-center gap-2 2xl:mt-4" aria-label={t("ui.map.experienceFilters")}>
              <button type="button" aria-pressed={activeFilterCount === 0} onClick={clearFilters} className={`inline-flex min-h-10 items-center justify-center rounded-full border px-4 py-2 text-xs font-bold transition-colors focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/20 ${activeFilterCount === 0 ? "border-primary bg-primary text-white" : "border-border bg-background text-muted-foreground hover:border-primary hover:text-primary"}`}>{t("ui.search.allMalaysia")}</button>
              {Object.entries(CATEGORY_META).map(([slug]) => (
                <button
                  key={slug}
                  type="button"
                  aria-pressed={filters.categories.includes(slug)}
                  onClick={() => toggleCategory(slug)}
                  className={`inline-flex min-h-10 items-center justify-center gap-2 rounded-full border px-4 py-2 text-xs font-bold transition-colors focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/20 ${filters.categories.includes(slug) ? "border-primary bg-primary text-white" : "border-border bg-background text-muted-foreground hover:border-primary hover:text-primary"}`}
                >
                  <CategoryIcon category={slug} size={14} strokeWidth={1.8} /> {t(`categories.${slug}`)}
                </button>
              ))}
              <button type="button" aria-pressed={filters.hiddenGemOnly} onClick={() => toggleBadge("hidden_gem")} className={`inline-flex min-h-10 items-center justify-center gap-2 rounded-full border px-4 py-2 text-xs font-bold transition-colors focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/20 ${filters.hiddenGemOnly ? "border-primary bg-primary text-white" : "border-border bg-background text-muted-foreground hover:border-primary hover:text-primary"}`}><CategoryIcon category="hidden_gem" size={14} strokeWidth={1.8} /> {t("ui.labels.hiddenGem")}</button>
              <button type="button" onClick={() => setFiltersOpen((open) => !open)} aria-expanded={filtersOpen} aria-controls="explore-category-filter" aria-label={activeFilterCount > 0 ? `${t("ui.map.moreFilters")} (${t("ui.map.activeFilters", { count: activeFilterCount })})` : t("ui.map.moreFilters")} className="inline-flex min-h-10 items-center justify-center gap-2 rounded-full border border-primary/20 bg-secondary/50 px-4 py-2 text-xs font-bold text-primary transition-colors hover:border-primary/40 hover:bg-secondary focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/20">
                <SlidersHorizontal size={14} aria-hidden="true" /> {t("ui.map.moreFilters")}
                {activeFilterCount > 0 && <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-[10px] text-white">{activeFilterCount}</span>}
                <ChevronDown size={14} aria-hidden="true" className={`transition-transform ${filtersOpen ? "rotate-180" : ""}`} />
              </button>
            </div>

            {filtersOpen && categoryFilterPanel}

            <div className="mt-4 min-h-0 2xl:mt-5">
              {activities.length === 0 ? (
                <div className="rounded-2xl border border-border bg-secondary/50 p-8 text-center text-sm text-muted-foreground">{t("ui.states.loadingError")}</div>
              ) : (
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  {activities.slice(0, 4).map((activity) => (
                    <button
                      key={activity.id}
                      type="button"
                      aria-label={t("ui.map.openPlace", { name: activity.name })}
                      aria-pressed={activity.id === selectedPlaceId}
                      onClick={() => setSelectedPlaceId(activity.id)}
                      className={`group flex h-full min-w-0 flex-col overflow-hidden rounded-2xl border bg-card text-left shadow-[0_5px_16px_rgba(1,0,102,0.05)] transition hover:-translate-y-0.5 hover:shadow-[0_12px_24px_rgba(1,0,102,0.12)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/20 motion-reduce:transform-none motion-reduce:transition-none ${activity.id === selectedPlaceId ? "border-cta-orange ring-2 ring-cta-orange/20" : "border-border hover:border-primary/40"}`}
                    >
                      <div className="relative aspect-[4/3] w-full overflow-hidden bg-secondary">
                        {activity.image ? (
                          // eslint-disable-next-line @next/next/no-img-element -- catalogue image, not an optimizable static asset
                          <img src={activity.image} alt="" loading="lazy" className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105 group-focus-visible:scale-105 motion-reduce:transform-none motion-reduce:transition-none" />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-muted-foreground">
                            <ImageOff size={28} strokeWidth={1.5} aria-hidden="true" />
                          </div>
                        )}
                        <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-gradient-to-t from-primary/95 via-primary/40 to-transparent opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-visible:opacity-100 motion-reduce:transition-none" />
                        {activity.sponsorship && <span className="absolute left-3 top-3 rounded-full bg-amber-400 px-2.5 py-1 text-[9px] font-black uppercase tracking-wide text-slate-950 shadow-sm">{t("ui.labels.sponsored")}</span>}
                        <div className="pointer-events-none absolute inset-x-3 bottom-3 space-y-1 text-left text-white opacity-0 transition-all duration-200 group-hover:translate-y-0 group-hover:opacity-100 group-focus-visible:translate-y-0 group-focus-visible:opacity-100 motion-reduce:transition-none">
                          <p className="flex items-start gap-1.5 text-xs font-semibold leading-snug">
                            <MapPin size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
                            <span>{activity.outlet.city} <span aria-hidden="true">·</span> {t(`categories.${activity.categorySlug ?? "activity"}`)}</span>
                          </p>
                          {activity.categorySlug !== "accommodation" && activity.outlet.hours && <p className="flex items-start gap-1.5 text-[11px] leading-snug text-white/85"><Clock3 size={12} className="mt-0.5 shrink-0" aria-hidden="true" /><span>{activity.outlet.hours}</span></p>}
                        </div>
                      </div>
                      <div className="flex min-h-20 w-full flex-1 flex-col justify-between gap-2 p-3 sm:p-3.5">
                        <p className="break-words whitespace-normal text-sm font-bold leading-snug text-foreground 2xl:text-base">{activity.name}</p>
                        <ReferencePrice amountMYR={Number(activity.price)} className="font-[family-name:var(--font-mono)] text-sm font-bold text-primary" />
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
        </section>
      </section>
    </div>
  );
}
