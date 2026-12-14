"use client";

import { useTranslation } from "react-i18next";
import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/components/providers/auth";
import { Bookmark, Compass, Search, X } from "lucide-react";
import type { ComputedActivity } from "@/backend/core/types";
import { ActivityCard } from "@/components/customer/activity-card";
import { CardCarousel } from "@/components/customer/card-carousel";
import { ProductCard } from "@/components/customer/product-card";
import { toDiscoveryCatalogueCard } from "@/lib/customer/product-catalogue";
import { CustomerPageHeader, CustomerPageShell } from "@/components/customer/customer-page-shell";
import { SavedDestinationCard } from "@/components/customer/saved-destination-card";
import { useSavedDestinations } from "@/components/providers/saved-destinations";
import { useWishlist } from "@/components/providers/wishlist";
import { groupAccommodationByProperty } from "@/lib/customer/discovery-ranking";
import { MALAYSIA_DESTINATIONS } from "@/lib/customer/malaysia-destinations";

type SavedDestinationRow = { state: string; savedAt: string };
type SavedTab = "all" | "places" | "experiences";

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
  const { savedStates, hydrated: placesHydrated, denied: placesDenied } = useSavedDestinations();
  const { savedIds, hydrated: productsHydrated, savedOutletIds, outletHydrated, denied, outletDenied, revision } = useWishlist();
  const router = useRouter();
  const [refreshingCards, startRefresh] = useTransition();
  const attemptedRefresh = useRef("");
  const owned = !authLoading && currentUser?.id === ownerId;
  const needsOwnerSnapshot = !authLoading && Boolean(currentUser) && !owned;
  useEffect(() => { attemptedRefresh.current = ""; }, [currentUser?.id, ownerId]);

  const [tab, setTab] = useState<SavedTab>("all");
  const [searchQuery, setSearchQuery] = useState("");

  // Server snapshots remain useful after an initial read failure, but never
  // after denial or for a different authenticated owner.
  const hotels = groupAccommodationByProperty(hotelRooms).filter((hotel) => !outletDenied && (!outletHydrated || savedOutletIds.has(hotel.outlet.id)));
  const initialStates = new Set(destinations.map((destination) => destination.state));
  const effectiveSavedStates = placesDenied ? new Set<string>() : placesHydrated ? savedStates : initialStates;
  const initialProductIds = new Set(activities.map((activity) => activity.id));
  const effectiveSavedIds = denied ? new Set<string>() : productsHydrated ? savedIds : initialProductIds;
  const savedProducts = activities.filter((activity) => effectiveSavedIds.has(activity.id));
  const destinationRows = placesHydrated
    ? [...savedStates].map((state) => ({ state, savedAt: "" }))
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
      <CustomerPageHeader icon={<Bookmark size={15} fill="currentColor" aria-hidden="true" />}
        eyebrow={tCustomer("ui.wishlist.shortlist")}
        title={tCustomer("ui.wishlist.title")}
        className="mb-5 gap-4 border-b-0 pb-0 sm:flex-row sm:items-end sm:justify-between"
        actions={totalSaved > 0 ? (
          <div className="relative w-full sm:w-64 md:w-72">
            <Search size={15} aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <input
              type="search"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder={tCustomer("ui.wishlist.searchPlaceholder")}
              aria-label={tCustomer("ui.wishlist.searchAria")}
              className="h-10 w-full rounded-full border border-transparent bg-secondary/70 pl-9.5 pr-8 text-sm text-foreground placeholder:text-muted-foreground transition-colors hover:bg-secondary focus:border-primary/35 focus:bg-background focus:outline-none focus:ring-2 focus:ring-primary/15 [&::-webkit-search-cancel-button]:hidden"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                aria-label={tCustomer("ui.wishlist.clearSearch")}
                className="absolute right-2 top-1/2 inline-flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground transition hover:bg-background/80 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/25"
              >
                <X size={13} aria-hidden="true" />
              </button>
            )}
          </div>
        ) : undefined}
      />

      <div className="border-b border-border/70">
        <div className="-mb-px flex items-center gap-6 overflow-x-auto" role="tablist" aria-label={tCustomer("ui.wishlist.savedContent")}>
          {tabs.map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(item.id)}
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
      </div>

      {!hasVisibleContent ? (
        <div className="mt-8">
          {hasSearchQuery && totalSaved > 0 ? (
            <EmptySearchState onClear={() => setSearchQuery("")} />
          ) : (
            <EmptySavedState tab={tab} />
          )}
        </div>
      ) : (
        <div className="mt-8 space-y-12">
          {showPlaces && filteredPlaces.length > 0 && (
            <section aria-labelledby="saved-places-heading" className="scroll-mt-24">
              <div className="mb-5 flex items-baseline justify-between gap-4">
                <h2 id="saved-places-heading" className="font-[family-name:var(--font-display)] text-2xl font-bold text-foreground">
                  {tCustomer("ui.wishlist.savedPlaces")}
                </h2>
                <span className="text-xs font-medium text-muted-foreground">
                  {tCustomer("ui.wishlist.placeCount", { count: filteredPlaces.length })}
                </span>
              </div>
              <CardCarousel key={normalizedQuery} label={tCustomer("ui.wishlist.savedPlaces")}>
                {filteredPlaces.map(({ record, destination }) => (
                  <SavedDestinationCard key={record.state} destination={destination} />
                ))}
              </CardCarousel>
            </section>
          )}

          {showExperiences && filteredHotels.length > 0 && (
            <section aria-labelledby="saved-hotels-heading" className="scroll-mt-24">
              <div className="mb-5 flex items-baseline justify-between gap-4">
                <h2 id="saved-hotels-heading" className="font-[family-name:var(--font-display)] text-2xl font-bold text-foreground">
                  {tCustomer("ui.wishlist.savedHotels")}
                </h2>
                <span className="text-xs font-medium text-muted-foreground">
                  {tCustomer("ui.wishlist.experienceCount", { count: filteredHotels.length })}
                </span>
              </div>
              <CardCarousel
                key={normalizedQuery}
                label={tCustomer("ui.wishlist.savedHotels")}
                itemCount={filteredHotels.length}
                itemKey={(index) => filteredHotels[index].outlet.id}
                renderItem={(index) => {
                  const hotel = filteredHotels[index];
                  return <ActivityCard key={hotel.outlet.id} activity={hotel} returnTo="/customer/saved" />;
                }}
              />
            </section>
          )}

          {showExperiences && filteredProducts.length > 0 && (
            <section aria-labelledby="saved-experiences-heading" className="scroll-mt-24">
              <div className="mb-5 flex items-baseline justify-between gap-4">
                <h2 id="saved-experiences-heading" className="font-[family-name:var(--font-display)] text-2xl font-bold text-foreground">
                  {tCustomer("ui.wishlist.savedExperiences")}
                </h2>
                <span className="text-xs font-medium text-muted-foreground">
                  {tCustomer("ui.wishlist.experienceCount", { count: filteredProducts.length })}
                </span>
              </div>
              <CardCarousel
                key={normalizedQuery}
                label={tCustomer("ui.wishlist.savedExperiences")}
                itemCount={filteredProducts.length}
                itemKey={(index) => filteredProducts[index].id}
                renderItem={(index) => {
                  const activity = filteredProducts[index];
                  return <ProductCard key={activity.id} listing={toDiscoveryCatalogueCard(activity, { labels: false })} returnTo="/customer/wishlist" />;
                }}
              />
            </section>
          )}
        </div>
      )}
    </CustomerPageShell>
  );
}
