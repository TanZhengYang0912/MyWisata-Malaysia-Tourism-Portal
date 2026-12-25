"use client";

import Image from "next/image";
import Link from "next/link";
import { CalendarDays } from "lucide-react";
import { useCallback, useRef } from "react";
import { useTranslation } from "react-i18next";
import type { DiscoveryPropertySummary, DiscoveryResult } from "@/backend/core/types";
import { ActivityCard } from "@/components/customer/activity-card";
import { ProductCard } from "@/components/customer/product-card";
import { toDiscoveryCatalogueCard } from "@/lib/customer/product-catalogue";
import { destinationHref, MALAYSIA_DESTINATIONS } from "@/lib/customer/malaysia-destinations";
import { placeImageUrl } from "@/lib/storage/place-image";
import { isOptimizableImageUrl, storageImageLoader } from "@/lib/storage/optimizable-image";
import { localizeMalaysiaState } from "@/lib/i18n/malaysia-states";
import { PromotionCampaignSpotlight } from "@/components/customer/promotion-campaign-spotlight";
import type { FilledHomeEvent } from "@/lib/customer/home-event-cards";
import { HomeEventHero } from "@/components/customer/home-event-hero";
import { SeeMoreLink } from "@/components/customer/see-more-link";
import { CustomerSectionHeader } from "@/components/customer/customer-page-shell";
import { CardCarousel } from "@/components/customer/card-carousel";
import { PhotoLabel } from "@/components/customer/photo-rating-badge";
import { HOME_HIGHLIGHT_LIMIT } from "@/lib/customer/discovery-ranking";
import { SponsoredPartnerRail } from "@/components/customer/sponsored-partner-rail";
import type { FeaturedEventPromotion } from "@/lib/customer/event-promotions";
import { HomeOrderAhead } from "./home-order-ahead";
import { HomeVendorBand } from "./home-vendor-band";
import { useHomeReveal } from "./use-home-reveal";

// The Featured Highlights shelf was hidden at the client's request (2026-11-16). The user brought it back as
// "More around Malaysia" in the approved B2 Home (2026-12-17); set to false to hide it again. Hidden, it records
// no sponsored impressions.
export const SHOW_FEATURED_HIGHLIGHTS = true;
const FEATURED_DESTINATION_STATES = ["Kuala Lumpur", "Penang", "Sabah", "Melaka"];
const FEATURED_DESTINATIONS = FEATURED_DESTINATION_STATES.flatMap((state) =>
  MALAYSIA_DESTINATIONS.filter((destination) => destination.state === state),
);
// Home's landscape photos live in the place-images bucket next to the state postcards.
const homeImage = (slug: string) => placeImageUrl(`malaysia/${slug}-home.webp`) ?? "";
export const HOME_DESTINATION_IMAGE_OVERRIDES: Record<string, string> = {
  "Kuala Lumpur": homeImage("kuala-lumpur"),
  Penang: homeImage("penang"),
  Sabah: homeImage("sabah"),
  Melaka: homeImage("melaka"),
  Johor: homeImage("johor"),
  Sarawak: homeImage("sarawak"),
  Kedah: homeImage("kedah"),
  Pahang: homeImage("pahang"),
  Terengganu: homeImage("terengganu"),
  Selangor: homeImage("selangor"),
  Perak: homeImage("perak"),
  "Negeri Sembilan": homeImage("negeri-sembilan"),
  Kelantan: homeImage("kelantan"),
  Perlis: homeImage("perlis"),
  Putrajaya: homeImage("putrajaya"),
  Labuan: homeImage("labuan"),
};
const toHomeDestination = (destination: (typeof MALAYSIA_DESTINATIONS)[number]) => ({
  ...destination,
  image: HOME_DESTINATION_IMAGE_OVERRIDES[destination.state] ?? destination.image,
});
const HOME_DESTINATIONS = [
  ...FEATURED_DESTINATIONS.map(toHomeDestination),
  ...MALAYSIA_DESTINATIONS
    .filter((destination) => !FEATURED_DESTINATION_STATES.includes(destination.state))
    .map(toHomeDestination),
];

/** States with something to open (see page.tsx); hidden states come back once they have data. None at all keeps every state, so the row is never empty. */
export function selectHomeDestinations(destinationStates?: readonly string[]) {
  if (!destinationStates) return HOME_DESTINATIONS;
  const visible = HOME_DESTINATIONS.filter((destination) => destinationStates.includes(destination.state));
  return visible.length ? visible : HOME_DESTINATIONS;
}

// Approved B2 Home (docs/plans/2026-12-16-2317-b2-home-landing.md): generous section spacing and larger section titles.
const SECTION_CLASS = "py-[72px] min-[961px]:py-36";
const WRAP_CLASS = "mx-auto max-w-7xl px-4 sm:px-6 lg:px-8";
const SECTION_HEADER_CLASS = "[&_:is(h1,h2)]:text-[32px] [&_:is(h1,h2)]:leading-[1.05] [&_:is(h1,h2)]:tracking-[-0.02em] min-[961px]:[&_:is(h1,h2)]:text-[48px]";

// Paid products already show among the highlights below, so this row carries shop events only.
const NO_ADVERTISEMENTS: DiscoveryResult[] = [];

export function CustomerHomeClient({
  highlightItems,
  campaigns,
  campaignUnavailable = false,
  destinationStates,
  stateEventCounts,
  eventPromotions = [],
}: {
  highlightItems: (DiscoveryResult & { property?: DiscoveryPropertySummary })[];
  /** The Home hero's events, slots already filled (admin picks first, then today's order). */
  campaigns?: FilledHomeEvent[];
  campaignUnavailable?: boolean;
  /** States with a listed product or experience, or a current event stop; left out, every state shows. */
  destinationStates?: string[];
  /** Current events per English state name; left out, no state shows a count. */
  stateEventCounts?: Record<string, number>;
  /** Events shops paid to promote. */
  eventPromotions?: FeaturedEventPromotion[];
}) {
  const { t } = useTranslation("customer");
  const revealRef = useHomeReveal();
  // Same Sponsored analytics as Explore: one impression per placement, a click on navigation.
  const impressedPlacementIds = useRef(new Set<string>());
  const recordSponsoredEvent = useCallback((activity: DiscoveryResult, eventType: "impression" | "click") => {
    if (!activity.sponsorship) return;
    void fetch(`/api/sponsored-placements/${activity.sponsorship.placementId}/events`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ eventType, productId: activity.id }),
      keepalive: true,
    });
  }, []);
  const featuredHighlights = highlightItems.slice(0, HOME_HIGHLIGHT_LIMIT);
  // Impressions only for the highlight page the carousel settled on.
  const recordHighlightImpressions = (first: number, perPage: number) => {
    for (const activity of featuredHighlights.slice(first, first + perPage)) {
      const placementId = activity.sponsorship?.placementId;
      if (!placementId || impressedPlacementIds.current.has(placementId)) continue;
      impressedPlacementIds.current.add(placementId);
      recordSponsoredEvent(activity, "impression");
    }
  };
  // States with events come first (most events first); Array.prototype.sort is stable, so ties keep the featured order.
  const eventCount = (state: string) => stateEventCounts?.[state] ?? 0;
  const homeDestinations = [...selectHomeDestinations(destinationStates)].sort((a, b) => eventCount(b.state) - eventCount(a.state));
  const hasEventHero = Boolean(campaigns && campaigns.length > 0);
  // The page has one h1: the hero's hidden "Places to go", or this heading when there is no hero.
  const StatesHeading = hasEventHero ? "h2" : "h1";

  return (
    <div ref={revealRef} data-home-reveal="" className="bg-background min-h-screen text-foreground">
      {/* The client asked for events first (2026-12-12): the event hero leads, the states follow. */}
      {campaigns && campaigns.length > 0 ? (
        <HomeEventHero campaigns={campaigns} />
      ) : (
        <div className={WRAP_CLASS}>
          <PromotionCampaignSpotlight campaign={null} campaigns={[]} unavailable={campaignUnavailable} />
        </div>
      )}

      <section data-reveal-section="" aria-labelledby="home-states-heading" className={SECTION_CLASS}>
        <div className={WRAP_CLASS}>
          <div data-reveal="">
            <CustomerSectionHeader as={StatesHeading} id="home-states-heading" title={t("ui.home.exploreByState")} action={<SeeMoreLink href="/customer/explore" />} className={SECTION_HEADER_CLASS} />
          </div>
          <CardCarousel label={t("ui.home.exploreByState")} photoAspect={0.75}>
            {homeDestinations.map((destination) => {
              const stateLabel = localizeMalaysiaState(destination.state, t);
              const count = eventCount(destination.state);
              const src = destination.image;
              return (
                <Link
                  key={destination.state}
                  data-reveal=""
                  href={destinationHref(destination.state)}
                  aria-label={count > 0 ? t("ui.home.stateCardLabel", { state: stateLabel, count }) : undefined}
                  className="group/state relative isolate block aspect-[3/4] overflow-hidden rounded-[14px] bg-secondary text-white focus-visible:outline-[3px] focus-visible:outline-offset-[3px] focus-visible:outline-primary sm:rounded-[22px]"
                >
                  {src && <Image src={src} alt="" fill sizes="(min-width: 1280px) 300px, (min-width: 1024px) 25vw, 50vw" unoptimized={!isOptimizableImageUrl(src)} loader={storageImageLoader(src)} className="object-cover transition-transform duration-[600ms] ease-[cubic-bezier(.2,.8,.2,1)] motion-reduce:transition-none [@media(hover:hover)_and_(pointer:fine)]:group-hover/state:scale-[1.06] motion-reduce:group-hover/state:scale-100" />}
                  <span aria-hidden="true" className="absolute inset-0 bg-[linear-gradient(0deg,rgba(5,4,54,.8),transparent_46%)]" />
                  {count > 0 && (
                    <span className="absolute left-3 top-3 z-10">
                      <PhotoLabel icon={<CalendarDays size={11} className="text-accent" aria-hidden="true" />}>{t("ui.explore.postcard.eventCount", { count })}</PhotoLabel>
                    </span>
                  )}
                  <h3 className="absolute bottom-3 left-3 z-10 m-0 font-[family-name:var(--font-display)] text-[18px] font-semibold sm:bottom-4 sm:left-[18px] sm:text-2xl">{stateLabel}</h3>
                </Link>
              );
            })}
          </CardCarousel>
        </div>
      </section>

      {eventPromotions.length > 0 && <SponsoredPartnerRail advertisements={NO_ADVERTISEMENTS} eventPromotions={eventPromotions} title={t("ui.eventPromotions.rail.title")} sectionClassName={SECTION_CLASS} wrapClassName={`${WRAP_CLASS} ${SECTION_HEADER_CLASS}`} />}

      <HomeOrderAhead />

      {SHOW_FEATURED_HIGHLIGHTS && highlightItems.length > 0 && (
        <section data-reveal-section="" aria-labelledby="featured-highlights-heading" className={SECTION_CLASS}>
          <div className={WRAP_CLASS}>
            <div data-reveal="">
              <CustomerSectionHeader id="featured-highlights-heading" title={t("ui.explore.moreAroundMalaysia")} action={<SeeMoreLink href="/customer/explore" />} className={SECTION_HEADER_CLASS} />
            </div>
            <CardCarousel label={t("ui.explore.moreAroundMalaysia")} onPageView={recordHighlightImpressions}>
              {featuredHighlights.map((activity) => (
                <div key={activity.id} data-reveal="" className="flex h-full [&>*]:min-w-0 [&>*]:flex-1">
                  {activity.property
                    ? <ActivityCard activity={activity} onSponsoredClick={activity.sponsorship ? () => recordSponsoredEvent(activity, "click") : undefined} />
                    : <ProductCard listing={toDiscoveryCatalogueCard(activity)} returnTo="/customer" source="home" onSponsoredClick={activity.sponsorship ? () => recordSponsoredEvent(activity, "click") : undefined} />}
                </div>
              ))}
            </CardCarousel>
          </div>
        </section>
      )}

      <HomeVendorBand sectionClassName={SECTION_CLASS} wrapClassName={WRAP_CLASS} />
    </div>
  );
}
