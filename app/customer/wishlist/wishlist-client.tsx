"use client";

import { useTranslation } from "react-i18next";
import Link from "next/link";
import { useEffect, useRef, useState, useTransition, type RefObject } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/components/providers/auth";
import { Bookmark, Compass, Search, X } from "lucide-react";
import type { ComputedActivity } from "@/backend/core/types";
import { ActivityCard } from "@/components/customer/activity-card";
import { ProductCard } from "@/components/customer/product-card";
import { toDiscoveryCatalogueCard } from "@/lib/customer/product-catalogue";
import { CustomerPageHeader, CustomerPageShell } from "@/components/customer/customer-page-shell";
import { SavedDestinationCard } from "@/components/customer/saved-destination-card";
import { Pagination } from "@/components/shared/pagination";
import { useSavedDestinations } from "@/components/providers/saved-destinations";
import { useWishlist } from "@/components/providers/wishlist";
import { groupAccommodationByProperty } from "@/lib/customer/discovery-ranking";
import { MALAYSIA_DESTINATIONS } from "@/lib/customer/malaysia-destinations";

type SavedDestinationRow = { state: string; savedAt: string };
type SavedTab = "all" | "places" | "experiences";

const PLACES_PAGE_SIZE = 6;
const HOTELS_PAGE_SIZE = 12;
const EXPERIENCES_PAGE_SIZE = 12;

function matchesSearch(fields: Array<string | null | undefined>, query: string): boolean {
  if (!query) return true;
  return fields.some((field) => field?.toLowerCase().includes(query));
}

function EmptySavedState({ tab }: { tab: SavedTab }) {
  const { t } = useTranslation("customer");
  const copy = tab === "places"
    ? { title: t("ui.wishlist.noPlaces"), description: t("ui.wishlist.savePlaces") }
    : tab === "experiences"
      ? { title: t("ui.wishlist.noExperiences"), description: t("ui.wishlist.saveExperiences") }
      : { title: t("ui.wishlist.empty"), description: t("ui.wishlist.saveBoth") };

  return (
    <div className="rounded-2xl border border-dashed border-border bg-card/50 px-6 py-14 text-center">
      <Bookmark size={24} className="mx-auto text-primary" />
      <h2 className="mt-4 font-[family-name:var(--font-display)] text-xl font-bold text-foreground">{copy.title}</h2>
      <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-muted-foreground">{copy.description}</p>
      <Link href="/customer" className="mt-5 inline-flex items-center gap-2 rounded-full bg-primary px-4 py-2.5 text-sm font-bold text-white transition hover:bg-primary/90">
        <Compass size={15} /> {t("ui.wishlist.explore")}
      </Link>
    </div>
  );
}

function EmptySearchState({ onClear }: { onClear: () => void }) {
  const { t } = useTranslation("customer");

  return (
    <div className="rounded-2xl border border-dashed border-border bg-card/50 px-6 py-14 text-center">
      <Search size={22} aria-hidden="true" className="mx-auto text-muted-foreground" />
      <p className="mt-3 text-sm font-medium text-foreground">{t("ui.wishlist.noSearchMatches")}</p>
      <button
        type="button"
        onClick={onClear}
        className="mt-4 inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-4 py-2 text-xs font-semibold text-foreground transition hover:border-primary hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/25"
      >
        {t("ui.wishlist.clearSearch")}
      </button>
    </div>
  );
}

export function SavedHubClient({ ownerId, activities, destinations, hotelRooms = [] }: { ownerId: string; activities: ComputedActivity[]; destinations: SavedDestinationRow[]; hotelRooms?: ComputedActivity[] }) {
  const { t: tCustomer } = useTranslation("customer");
  const { currentUser, loading: authLoading } = useAuth();
  const { savedStates, savedAt, hydrated: placesHydrated, denied: placesDenied } = useSavedDestinations();
  const { savedIds, hydrated: productsHydrated, savedOutletIds, outletHydrated, denied, outletDenied, revision } = useWishlist();
  const router = useRouter();
  const [refreshingCards, startRefresh] = useTransition();
  const attemptedRefresh = useRef("");
  const placesSectionRef = useRef<HTMLElement>(null);
  const hotelsSectionRef = useRef<HTMLElement>(null);
  const experiencesSectionRef = useRef<HTMLElement>(null);
  const owned = !authLoading && currentUser?.id === ownerId;
  const needsOwnerSnapshot = !authLoading && Boolean(currentUser) && !owned;
  useEffect(() => { attemptedRefresh.current = ""; }, [currentUser?.id, ownerId]);

  const [tab, setTab] = useState<SavedTab>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [placesPage, setPlacesPage] = useState(1);
  const [hotelsPage, setHotelsPage] = useState(1);
  const [experiencesPage, setExperiencesPage] = useState(1);

  // Server snapshots remain useful after an initial read failure, but never
  // after denial or for a different authenticated owner.
  const hotels = groupAccommodationByProperty(hotelRooms).filter((hotel) => !outletDenied && (!outletHydrated || savedOutletIds.has(hotel.outlet.id)));
  const initialStates = new Set(destinations.map((destination) => destination.state));
  const effectiveSavedStates = placesDenied ? new Set<string>() : placesHydrated ? savedStates : initialStates;
  const initialProductIds = new Set(activities.map((activity) => activity.id));
  const effectiveSavedIds = denied ? new Set<string>() : productsHydrated ? savedIds : initialProductIds;
  const savedProducts = activities.filter((activity) => effectiveSavedIds.has(activity.id));
  const destinationRows = placesHydrated
    ? [...savedStates].map((state) => ({ state, savedAt: savedAt.get(state) ?? "" }))
    : destinations;
  const savedPlaces = destinationRows
    .filter((destination) => effectiveSavedStates.has(destination.state))
    .map((record) => ({
      record,
      destination: MALAYSIA_DESTINATIONS.find((item) => item.state === record.state),
    }))
    .filter((item): item is { record: SavedDestinationRow; destination: (typeof MALAYSIA_DESTINATIONS)[number] } => Boolean(item.destination));

  const totalSaved = savedPlaces.length + hotels.length + savedProducts.length;
  const normalizedQuery = searchQuery.trim().toLowerCase();
  const hasSearchQuery = normalizedQuery.length > 0;

  const filteredPlaces = hasSearchQuery
    ? savedPlaces.filter(({ destination }) => matchesSearch([destination.state, destination.zone, destination.attraction], normalizedQuery))
    : savedPlaces;
  const filteredHotels = hasSearchQuery
    ? hotels.filter((hotel) => matchesSearch([hotel.outlet?.name, hotel.outlet?.vendorName, hotel.outlet?.city, hotel.outlet?.state, hotel.name, hotel.category], normalizedQuery))
    : hotels;
  const filteredProducts = hasSearchQuery
    ? savedProducts.filter((activity) => matchesSearch([activity.name, activity.category, activity.outlet?.vendorName, activity.outlet?.name, activity.outlet?.city, activity.outlet?.state], normalizedQuery))
    : savedProducts;

  const filteredTotal = filteredPlaces.length + filteredHotels.length + filteredProducts.length;
  const tabs: Array<{ id: SavedTab; label: string; count: number }> = [
    { id: "all", label: tCustomer("ui.wishlist.allSaved"), count: filteredTotal },
    { id: "places", label: tCustomer("ui.wishlist.placesTab"), count: filteredPlaces.length },
    { id: "experiences", label: tCustomer("ui.wishlist.savedExperiences"), count: filteredHotels.length + filteredProducts.length },
  ];

  const showPlaces = tab === "all" || tab === "places";
  const showExperiences = tab === "all" || tab === "experiences";
  const hasVisibleContent = (showPlaces && filteredPlaces.length > 0) || (showExperiences && (filteredHotels.length > 0 || filteredProducts.length > 0));

  const placesTotalPages = Math.max(1, Math.ceil(filteredPlaces.length / PLACES_PAGE_SIZE));
  const safePlacesPage = Math.min(placesPage, placesTotalPages);
  const pagedPlaces = filteredPlaces.slice((safePlacesPage - 1) * PLACES_PAGE_SIZE, safePlacesPage * PLACES_PAGE_SIZE);

  const hotelsTotalPages = Math.max(1, Math.ceil(filteredHotels.length / HOTELS_PAGE_SIZE));
  const safeHotelsPage = Math.min(hotelsPage, hotelsTotalPages);
  const pagedHotels = filteredHotels.slice((safeHotelsPage - 1) * HOTELS_PAGE_SIZE, safeHotelsPage * HOTELS_PAGE_SIZE);

  const experiencesTotalPages = Math.max(1, Math.ceil(filteredProducts.length / EXPERIENCES_PAGE_SIZE));
  const safeExperiencesPage = Math.min(experiencesPage, experiencesTotalPages);
  const pagedProducts = filteredProducts.slice((safeExperiencesPage - 1) * EXPERIENCES_PAGE_SIZE, safeExperiencesPage * EXPERIENCES_PAGE_SIZE);

  function resetPages() {
    setPlacesPage(1);
    setHotelsPage(1);
    setExperiencesPage(1);
  }

  function handleTabChange(nextTab: SavedTab) {
    setTab(nextTab);
    resetPages();
  }

  function handleSearchChange(nextQuery: string) {
    setSearchQuery(nextQuery);
    resetPages();
  }

  function scrollSectionIntoView(ref: RefObject<HTMLElement | null>) {
    const element = ref.current;
    if (element && typeof element.scrollIntoView === "function") {
      element.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  const availableOutlets = new Set(hotelRooms.map((room) => room.outlet.id));
  const missingCards = owned ? [
    ...(!denied && productsHydrated ? [...savedIds].filter((id) => !initialProductIds.has(id)).map((id) => `product:${id}`) : []),
    ...(!outletDenied && outletHydrated ? [...savedOutletIds].filter((id) => !availableOutlets.has(id)).map((id) => `outlet:${id}`) : []),
  ].sort().join("|") : "";
  useEffect(() => {
    if ((!missingCards && !needsOwnerSnapshot) || refreshingCards) return;
    const signature = needsOwnerSnapshot
      ? `owner:${currentUser?.id}:server:${ownerId}`
      : `${ownerId}:${revision}:${missingCards}`;
    if (attemptedRefresh.current === signature) return;
    let timer: number | null = null;
    const schedule = () => {
      if (timer !== null) window.clearTimeout(timer);
      if (document.visibilityState !== "visible" || attemptedRefresh.current === signature) return;
      timer = window.setTimeout(() => {
        if (document.visibilityState !== "visible") return;
        attemptedRefresh.current = signature;
        // RSC merges preserve this page's tab and scroll; never reload Profile.
        startRefresh(() => router.refresh());
      }, 250);
    };
    schedule();
    document.addEventListener("visibilitychange", schedule);
    window.addEventListener("focus", schedule);
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", schedule);
      window.removeEventListener("focus", schedule);
    };
  }, [currentUser?.id, missingCards, needsOwnerSnapshot, ownerId, refreshingCards, revision, router]);

  if (!owned) return null;

  return (
    <CustomerPageShell wide>
      <CustomerPageHeader icon={<Bookmark size={15} fill="currentColor" aria-hidden="true" />} eyebrow={tCustomer("ui.wishlist.shortlist")} title={tCustomer("ui.wishlist.title")} />

      <div className="flex flex-col gap-3 border-b border-border sm:flex-row sm:items-end sm:justify-between">
        <div className="-mb-px flex items-center gap-6 overflow-x-auto" role="tablist" aria-label={tCustomer("ui.wishlist.savedContent")}>
          {tabs.map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => handleTabChange(item.id)}
                className={`relative shrink-0 cursor-pointer whitespace-nowrap border-b-2 pb-3 pt-1 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/25 ${
                  active
                    ? "border-primary font-semibold text-primary"
                    : "border-transparent font-medium text-muted-foreground hover:text-foreground"
                }`}
              >
                {item.label}
                <span className={`ml-1.5 text-xs tabular-nums ${active ? "text-primary/70" : "text-muted-foreground/70"}`}>
                  {item.count}
                </span>
              </button>
            );
          })}
        </div>

        {totalSaved > 0 && (
          <div className="relative mb-2.5 w-full sm:w-64 md:w-72">
            <Search size={15} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <input
              type="search"
              value={searchQuery}
              onChange={(event) => handleSearchChange(event.target.value)}
              placeholder={tCustomer("ui.wishlist.searchPlaceholder")}
              aria-label={tCustomer("ui.wishlist.searchAria")}
              className="h-9 w-full rounded-lg border border-border bg-background pl-9 pr-8 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15 [&::-webkit-search-cancel-button]:hidden"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => handleSearchChange("")}
                aria-label={tCustomer("ui.wishlist.clearSearch")}
                className="absolute right-2 top-1/2 inline-flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground transition hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/25"
              >
                <X size={13} aria-hidden="true" />
              </button>
            )}
          </div>
        )}
      </div>

      {!hasVisibleContent ? (
        <div className="mt-8">
          {hasSearchQuery && totalSaved > 0 ? (
            <EmptySearchState onClear={() => handleSearchChange("")} />
          ) : (
            <EmptySavedState tab={tab} />
          )}
        </div>
      ) : (
        <div className="mt-8 space-y-12">
          {showPlaces && filteredPlaces.length > 0 && (
            <section ref={placesSectionRef} aria-labelledby="saved-places-heading" className="scroll-mt-24">
              <div className="mb-5 flex items-baseline justify-between gap-4">
                <h2 id="saved-places-heading" className="font-[family-name:var(--font-display)] text-2xl font-bold text-foreground">
                  {tCustomer("ui.wishlist.savedPlaces")}
                </h2>
                <span className="text-xs font-medium text-muted-foreground">
                  {tCustomer("ui.wishlist.placeCount", { count: filteredPlaces.length })}
                </span>
              </div>
              <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
                {pagedPlaces.map(({ record, destination }) => (
                  <SavedDestinationCard key={record.state} destination={destination} savedAt={savedAt.get(record.state) ?? record.savedAt} />
                ))}
              </div>
              {placesTotalPages > 1 && (
                <Pagination
                  currentPage={safePlacesPage}
                  totalPages={placesTotalPages}
                  totalItems={filteredPlaces.length}
                  pageSize={PLACES_PAGE_SIZE}
                  ariaLabel={tCustomer("ui.wishlist.placesPages")}
                  onPageChange={(page) => {
                    setPlacesPage(page);
                    scrollSectionIntoView(placesSectionRef);
                  }}
                />
              )}
            </section>
          )}

          {showExperiences && filteredHotels.length > 0 && (
            <section ref={hotelsSectionRef} aria-labelledby="saved-hotels-heading" className="scroll-mt-24">
              <div className="mb-5 flex items-baseline justify-between gap-4">
                <h2 id="saved-hotels-heading" className="font-[family-name:var(--font-display)] text-2xl font-bold text-foreground">
                  {tCustomer("ui.wishlist.savedHotels")}
                </h2>
                <span className="text-xs font-medium text-muted-foreground">
                  {tCustomer("ui.wishlist.experienceCount", { count: filteredHotels.length })}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-4 sm:gap-5 md:grid-cols-3 lg:grid-cols-4">
                {pagedHotels.map((hotel) => (
                  <ActivityCard key={hotel.outlet.id} activity={hotel} returnTo="/customer/saved" />
                ))}
              </div>
              {hotelsTotalPages > 1 && (
                <Pagination
                  currentPage={safeHotelsPage}
                  totalPages={hotelsTotalPages}
                  totalItems={filteredHotels.length}
                  pageSize={HOTELS_PAGE_SIZE}
                  ariaLabel={tCustomer("ui.wishlist.hotelsPages")}
                  onPageChange={(page) => {
                    setHotelsPage(page);
                    scrollSectionIntoView(hotelsSectionRef);
                  }}
                />
              )}
            </section>
          )}

          {showExperiences && filteredProducts.length > 0 && (
            <section ref={experiencesSectionRef} aria-labelledby="saved-experiences-heading" className="scroll-mt-24">
              <div className="mb-5 flex items-baseline justify-between gap-4">
                <h2 id="saved-experiences-heading" className="font-[family-name:var(--font-display)] text-2xl font-bold text-foreground">
                  {tCustomer("ui.wishlist.savedExperiences")}
                </h2>
                <span className="text-xs font-medium text-muted-foreground">
                  {tCustomer("ui.wishlist.experienceCount", { count: filteredProducts.length })}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-4 sm:gap-5 md:grid-cols-3 lg:grid-cols-4">
                {pagedProducts.map((activity) => (
                  <ProductCard key={activity.id} listing={toDiscoveryCatalogueCard(activity, { labels: false })} returnTo="/customer/wishlist" />
                ))}
              </div>
              {experiencesTotalPages > 1 && (
                <Pagination
                  currentPage={safeExperiencesPage}
                  totalPages={experiencesTotalPages}
                  totalItems={filteredProducts.length}
                  pageSize={EXPERIENCES_PAGE_SIZE}
                  ariaLabel={tCustomer("ui.wishlist.itemsPages")}
                  onPageChange={(page) => {
                    setExperiencesPage(page);
                    scrollSectionIntoView(experiencesSectionRef);
                  }}
                />
              )}
            </section>
          )}
        </div>
      )}
    </CustomerPageShell>
  );
}
