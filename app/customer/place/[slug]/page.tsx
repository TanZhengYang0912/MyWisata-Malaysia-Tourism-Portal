// One component, all three levels (state / region / poi) — the same argument
// validated in the /dev/place-model prototype: a single self-referencing
// `places` table means the unified layout survives, only the sections shown
// differ by level. See docs/plans/2026-08-12-2152-penang-place-model-and-data-reset.md §5.
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Clock, Compass, Mountain, Route } from "lucide-react";
import {
  getPlaceBySlug,
  getPlaceChildren,
  getPlaceAncestors,
  getRegionsWithPois,
  getPlaceProducts,
  getPlaceProductsForPlaces,
  getNearbyOutlets,
} from "@/backend/domains/places";
import { PlaceBreadcrumb } from "@/components/customer/place-breadcrumb";
import { PlaceCard } from "@/components/customer/place-card";
import { PlaceList } from "@/components/customer/place-list";
import { keepBookablePlaces } from "@/lib/customer/place-list";
import { PlaceActivitySection } from "@/components/customer/place-activity-section";
import { PlaceEventsSection } from "@/components/customer/place-events-section";
import { buttonVariants } from "@/components/ui/button";
import { selectPlaceEvents, type PlaceEvent } from "@/lib/customer/promotion-campaigns";
import { getCachedPublicPromotionCampaignsResult } from "@/lib/promotion-campaigns/public-cached";
import { PlaceCommunitySection } from "@/components/customer/place-community-section";
import { LocalizedContent } from "@/components/customer/localized-content";
import { NearbyOutlets } from "@/components/customer/nearby-outlets";
import type { Place } from "@/backend/core/types";
import { getPlaceHeroFocusX, getPlaceHeroImage } from "@/lib/customer/place-hero-image";
import { MALAYSIA_DESTINATIONS } from "@/lib/customer/malaysia-destinations";
import { PlaceAreaHero } from "./place-area-hero";
import { getMalaysiaStateTranslationKey, localizeMalaysiaDestination } from "@/lib/i18n/malaysia-states";
import { getRequestLocale, getServerTranslation } from "@/lib/i18n/server";
import { createServiceClient } from "@/lib/supabase/service";
import { readCachedPublicTranslationsFromSources } from "@/lib/content-translations/server";
import type { PublicTranslationResult } from "@/lib/content-translations/contract";
import { BRAND_NAME } from "@/lib/i18n/invariant-tokens";
import { CustomerCardGrid, CustomerSectionHeader, CustomerStack } from "@/components/customer/customer-page-shell";

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ slug: string }>;
}

/** A state centre is arbitrary, so the radius widens as the level gets coarser. */
function nearbyRadiusKm(level: Place["level"]): number {
  if (level === "poi") return 8;
  if (level === "region") return 15;
  return 80;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const place = await getPlaceBySlug(slug);
  const { t } = await getServerTranslation("customer");
  if (!place) return { title: t("ui.place.notFound") };
  const stateKey = getMalaysiaStateTranslationKey(place.state);
  const stateLabel = stateKey ? t(stateKey) : place.state;
  const heroImage = getPlaceHeroImage(place);
  return {
    title: t("ui.place.metaTitle", { name: place.name }),
    description: place.intro ?? place.tagline ?? t("ui.place.metaDescription", { name: place.name, state: stateLabel }),
    openGraph: {
      title: `${place.name} | ${BRAND_NAME}`,
      description: place.intro ?? undefined,
      images: heroImage ? [{ url: heroImage }] : undefined,
    },
  };
}

export default async function PlacePage({ params }: Props) {
  const { slug } = await params;
  const place = await getPlaceBySlug(slug);
  if (!place) notFound();
  const { t } = await getServerTranslation("customer");
  const stateKey = getMalaysiaStateTranslationKey(place.state);
  const stateLabel = stateKey ? t(stateKey) : place.state;
  const heroImage = getPlaceHeroImage(place);

  const [locale, trail, children, regionGroups, products, nearby, publicCampaigns] = await Promise.all([
    getRequestLocale().catch(() => "en" as const),
    getPlaceAncestors(slug),
    getPlaceChildren(place.id),
    place.level === "state" ? getRegionsWithPois(place.slug) : Promise.resolve([]),
    place.level === "poi" ? getPlaceProducts(place.id) : Promise.resolve([]),
    getNearbyOutlets({ lat: place.lat, lng: place.lng }, nearbyRadiusKm(place.level)),
    // Events are the priority content on every place page: listed on a POI, shown on state and region cards. This is
    // the 60-second cached list Home shares (every live public event, about ten today); if it fails, events are left out.
    getCachedPublicPromotionCampaignsResult(),
  ]);
  const requestTime = new Date();
  const campaigns = publicCampaigns.error ? [] : publicCampaigns.campaigns;
  const placeEvents = place.level === "poi" ? selectPlaceEvents(campaigns, place, requestTime) : [];

  let initialPlaceTranslations = new Map<string, PublicTranslationResult>();
  try {
    initialPlaceTranslations = await readCachedPublicTranslationsFromSources(createServiceClient(), locale, [
      {
        entityType: "place",
        entityId: place.id,
        // Place names are proper nouns, often Malay (Bukit Nanas), and show as
        // written in every locale; only the descriptive fields are translated.
        fields: [
          { field: "tagline", sourceText: place.tagline },
          { field: "intro", sourceText: place.intro },
        ],
      },
    ]);
  } catch {
    // Keep place page rendering when translation cache read is unavailable.
  }
  const initialTaglineTranslation = initialPlaceTranslations.get(`place:${place.id}:tagline`);
  const initialIntroTranslation = initialPlaceTranslations.get(`place:${place.id}:intro`);

  // Load all visible POI product counts together instead of rescanning the
  // entire catalogue once per PlaceCard.
  const poisShown = place.level === "state" ? regionGroups.flatMap((group) => group.pois) : place.level === "region" ? children : [];
  const productsByPlace = await getPlaceProductsForPlaces(poisShown.map((poi) => poi.id));
  const productCounts = new Map(poisShown.map((poi) => [poi.id, productsByPlace.get(poi.id)?.length ?? 0] as const));
  // Each listed POI's events, by the POI page's own rule: the nearest goes on its card photo with the count.
  const eventsByPoi: Record<string, { nearest: PlaceEvent; count: number }> = {};
  for (const poi of poisShown) {
    const poiEvents = selectPlaceEvents(campaigns, poi, requestTime);
    if (poiEvents.length) eventsByPoi[poi.id] = { nearest: poiEvents[0], count: poiEvents.length };
  }
  // Rule A: state and region pages list places with a bookable product or an event.
  // Computed per request, so a place reappears once a product is linked or an event is nearby.
  const productCountsById = Object.fromEntries(productCounts);
  const bookablePois = place.level === "poi" ? [] : keepBookablePlaces(poisShown, productCountsById, new Set(Object.keys(eventsByPoi)));
  const bookablePoiIds = new Set(bookablePois.map((poi) => poi.id));
  const bookableChildren = place.level === "region" ? bookablePois : [];
  // Only regions that still have a listed place, so a stale ?area= id is ignored.
  const listedRegions = regionGroups.filter(({ pois }) => pois.some((poi) => bookablePoiIds.has(poi.id)))
    .map(({ region }) => ({ id: region.id, name: region.name }));

  // Flattened for PlaceList — region is a filter now, not a grouping axis.
  const regionByPoi: Record<string, string> = {};
  for (const { region, pois } of regionGroups) {
    for (const poi of pois) regionByPoi[poi.id] = region.id;
  }

  // State and region hero copy (plan B2, B3). The curated destination intro is
  // localized through the state translation keys and used when the database has no intro.
  const stateDestination = place.level === "state" ? MALAYSIA_DESTINATIONS.find((entry) => entry.state === place.state) : undefined;
  const destination = stateDestination ? localizeMalaysiaDestination(stateDestination, t) : undefined;
  const heroKicker = place.level === "state"
    ? [t("ui.place.levels.state"), destination?.zone].filter(Boolean).join(" · ")
    : `${t("ui.place.levels.region")} · ${stateLabel}`;
  const heroIntro = place.intro
    ? <LocalizedContent entityType="place" entityId={place.id} field="intro" sourceText={place.intro} initialLocale={locale} initialResult={initialIntroTranslation} pollPending />
    : destination?.intro ?? null;

  const directionsHref = `https://www.google.com/maps/dir/?api=1&destination=${place.lat},${place.lng}`;

  // The operating vendor's outlet IS this place — "Kek Lok Si Temple — Main
  // Entrance · 0.0 km" under Nearby businesses on Kek Lok Si Temple's own page
  // is a tautology, not a recommendation. Plan D2.
  const nearbyBusinesses = place.managedByVendorId
    ? nearby.filter((entry) => entry.outlet.vendorId !== place.managedByVendorId)
    : nearby;

  return (
    <div className="mx-auto max-w-7xl px-4 pt-6 pb-12 sm:px-6">
      <PlaceBreadcrumb trail={trail} />

      {place.level === "poi" ? (
        <PlaceAreaHero
          title={place.name}
          intro={place.tagline
            ? <LocalizedContent entityType="place" entityId={place.id} field="tagline" sourceText={place.tagline} initialLocale={locale} initialResult={initialTaglineTranslation} pollPending />
            : place.intro ? <LocalizedContent entityType="place" entityId={place.id} field="intro" sourceText={place.intro} initialLocale={locale} initialResult={initialIntroTranslation} pollPending /> : null}
          image={heroImage}
          imageAlt={place.name}
          focusX={getPlaceHeroFocusX(place)}
          actions={<a href={directionsHref} target="_blank" rel="noopener noreferrer" className={buttonVariants({ variant: "onDark" })}>{t("ui.actions.getDirections")}</a>}
        />
      ) : (
        <PlaceAreaHero
          kicker={heroKicker}
          title={place.name}
          intro={heroIntro}
          image={heroImage}
          imageAlt={place.name}
          focusX={getPlaceHeroFocusX(place)}
        />
      )}

      <CustomerStack gap="section" className="mt-12">
      {/* State: places to visit, flat, filterable by region + bookability. */}
      {place.level === "state" && bookablePois.length > 0 && (
        <PlaceList
          pois={bookablePois}
          productCounts={productCountsById}
          events={eventsByPoi}
          regions={listedRegions}
          regionByPoi={regionByPoi}
        />
      )}

      {/* Region: places to visit, flat. */}
      {place.level === "region" && bookableChildren.length > 0 && (
        <section>
          <CustomerSectionHeader title={t("ui.place.placesToVisit", { count: bookableChildren.length })} />
          <CustomerCardGrid className="grid-cols-1 items-start gap-x-4 gap-y-6 lg:gap-x-6 lg:grid-cols-2">
            {bookableChildren.map((child) => (
              <PlaceCard key={child.id} place={child} productCount={productCounts.get(child.id) ?? 0} events={eventsByPoi[child.id]} />
            ))}
          </CustomerCardGrid>
        </section>
      )}

      {place.level !== "poi" && bookablePois.length === 0 && (
        <section className="rounded-2xl border border-dashed border-border p-8 text-center">
          <p className="text-sm text-muted-foreground">{t("ui.place.noBookablePlaces")}</p>
        </section>
      )}

      {/* POI: events first (the platform's priority), then what can be booked here. */}
      {place.level === "poi" && <PlaceEventsSection events={placeEvents} placeName={place.name} />}
      {place.level === "poi" && products.length > 0 && <PlaceActivitySection products={products} returnTo={`/customer/place/${slug}`} />}

      {/* POI: know-before-you-go detail. */}
      {place.detail && (
        <section className="rounded-2xl border border-border bg-card p-4 shadow-sm sm:p-6">
          <h2 className="text-sm font-bold uppercase tracking-wide text-muted-foreground">{t("ui.place.knowBefore")}</h2>
          <dl className="mt-4 grid gap-4 sm:grid-cols-2">
            {place.detail.difficulty && (
              <div className="flex gap-2">
                <Mountain size={15} className="mt-0.5 shrink-0 text-primary" />
                <div>
                  <dt className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">{t("ui.place.difficulty")}</dt>
                  <dd className="text-sm text-foreground">{place.detail.difficulty}</dd>
                </div>
              </div>
            )}
            {place.detail.duration && (
              <div className="flex gap-2">
                <Clock size={15} className="mt-0.5 shrink-0 text-primary" />
                <div>
                  <dt className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">{t("ui.place.duration")}</dt>
                  <dd className="text-sm text-foreground">{place.detail.duration}</dd>
                </div>
              </div>
            )}
            {place.detail.bestTime && (
              <div className="flex gap-2">
                <Compass size={15} className="mt-0.5 shrink-0 text-primary" />
                <div>
                  <dt className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">{t("ui.place.bestTime")}</dt>
                  <dd className="text-sm text-foreground">{place.detail.bestTime}</dd>
                </div>
              </div>
            )}
            {place.detail.gettingThere && (
              <div className="flex gap-2">
                <Route size={15} className="mt-0.5 shrink-0 text-primary" />
                <div>
                  <dt className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">{t("ui.place.gettingThere")}</dt>
                  <dd className="text-sm text-foreground">{place.detail.gettingThere}</dd>
                </div>
              </div>
            )}
          </dl>
        </section>
      )}

      <PlaceCommunitySection placeId={place.id} />

      <NearbyOutlets outlets={nearbyBusinesses} maxRadiusKm={nearbyRadiusKm(place.level)} />
      </CustomerStack>
    </div>
  );
}
