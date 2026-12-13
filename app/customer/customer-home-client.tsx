"use client";

import { Sparkles } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ComputedActivity, DiscoveryPropertySummary, DiscoveryResult } from "@/backend/core/types";
import { ActivityCard } from "@/components/customer/activity-card";
import { ProductCard } from "@/components/customer/product-card";
import { toDiscoveryCatalogueCard } from "@/lib/customer/product-catalogue";
import { SaveToggleButton } from "@/components/customer/save-toggle-button";
import { useCustomerCapabilityGate } from "@/components/customer/use-customer-capability-gate";
import { useSavedDestinations } from "@/components/providers/saved-destinations";
import { destinationHref, MALAYSIA_DESTINATIONS } from "@/lib/customer/malaysia-destinations";
import { placeImageUrl } from "@/lib/storage/place-image";
import { localizeMalaysiaDestination, localizeMalaysiaState } from "@/lib/i18n/malaysia-states";
import { CUSTOMER_CAPABILITY } from "@/lib/auth/customer-capabilities";
import { useCallback, useRef } from "react";
import { useAuth } from "@/components/providers/auth";
import { PromotionCampaignSpotlight } from "@/components/customer/promotion-campaign-spotlight";
import type { PromotionCampaignPublic } from "@/lib/promotion-campaigns/types";
import { HomeEventHero } from "@/components/customer/home-event-hero";
import { SeeMoreLink } from "@/components/customer/see-more-link";
import { CustomerSectionHeader } from "@/components/customer/customer-page-shell";
import { CardCarousel } from "@/components/customer/card-carousel";
import { CardFrame } from "@/components/customer/card-frame";
import { HOME_HIGHLIGHT_LIMIT } from "@/lib/customer/discovery-ranking";

// Featured Highlights is hidden for now at the client's request (2026-11-16); the shelf, its data and its
// sponsored analytics stay intact. Set to true to show it again. Hidden, it records no sponsored impressions.
export const SHOW_FEATURED_HIGHLIGHTS = false;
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

export function CustomerHomeClient({
  highlightItems,
  forYouItems,
  campaigns,
  campaignUnavailable = false,
  destinationStates,
  titleFontClassName = "",
}: {
  highlightItems: (DiscoveryResult & { property?: DiscoveryPropertySummary })[];
  forYouItems: (ComputedActivity & { property?: DiscoveryPropertySummary })[];
  campaigns?: PromotionCampaignPublic[];
  campaignUnavailable?: boolean;
  /** States with a listed product or experience, or a current event stop; left out, every state shows. */
  destinationStates?: string[];
  titleFontClassName?: string;
}) {
  const { t } = useTranslation("customer");
  const { currentUser } = useAuth();
  const gate = useCustomerCapabilityGate();
  const { savedStates, toggleSaved } = useSavedDestinations();
  const isGuest = !currentUser;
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
  const homeDestinations = selectHomeDestinations(destinationStates);
  const hasEventHero = Boolean(campaigns && campaigns.length > 0);
  // The page has one h1: the hero's event title, or this heading when there is no hero.
  const StatesHeading = hasEventHero ? "h2" : "h1";

  return (
    <div className={`${titleFontClassName} bg-background min-h-screen text-foreground pb-20`}>
      {/* The client asked for events first (2026-12-12): the event hero leads, the states follow. */}
      {campaigns && campaigns.length > 0 ? (
        <HomeEventHero campaigns={campaigns} />
      ) : (
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <PromotionCampaignSpotlight campaign={null} campaigns={[]} unavailable={campaignUnavailable} />
        </div>
      )}

      <section aria-labelledby="home-states-heading" className="mx-auto max-w-7xl px-4 pb-4 pt-9 sm:px-6 sm:pt-[52px] lg:px-8">
        <CustomerSectionHeader as={StatesHeading} id="home-states-heading" title={t("ui.home.exploreByState")} action={<SeeMoreLink href="/customer/explore" />} />
        <CardCarousel label={t("ui.home.exploreByState")}>
          {homeDestinations.map((destination) => {
            const isSaved = savedStates.has(destination.state);
            const stateLabel = localizeMalaysiaState(destination.state, t);
            const saveLabel = t(isSaved ? "ui.map.savedToAtlas" : "ui.map.saveToAtlas");
            return (
              <CardFrame
                key={destination.state}
                href={destinationHref(destination.state)}
                imageUrl={destination.image}
                imageAlt=""
                actions={
                  <SaveToggleButton
                    appearance="icon"
                    saved={isSaved}
                    aria-label={saveLabel}
                    title={saveLabel}
                    onClick={() => {
                      if (!gate(CUSTOMER_CAPABILITY.ACCOUNT_MUTATION)) return;
                      void toggleSaved(destination.state);
                    }}
                    className="flex h-8 w-8 items-center justify-center"
                  />
                }
                meta={localizeMalaysiaDestination(destination, t).zone}
                title={stateLabel}
              />
            );
          })}
        </CardCarousel>
      </section>

      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        {SHOW_FEATURED_HIGHLIGHTS && highlightItems.length > 0 && (
          <section aria-labelledby="featured-highlights-heading" className="mt-12">
            <CustomerSectionHeader id="featured-highlights-heading" title={t("ui.home.featuredHighlights")} action={<SeeMoreLink href="/customer/explore" />} />
            <CardCarousel label={t("ui.home.featuredHighlights")} onPageView={recordHighlightImpressions}>
              {featuredHighlights.map((activity) => (
                activity.property
                  ? <ActivityCard key={activity.id} activity={activity} onSponsoredClick={activity.sponsorship ? () => recordSponsoredEvent(activity, "click") : undefined} />
                  : <ProductCard key={activity.id} listing={toDiscoveryCatalogueCard(activity)} returnTo="/customer" source="home" onSponsoredClick={activity.sponsorship ? () => recordSponsoredEvent(activity, "click") : undefined} />
              ))}
            </CardCarousel>
          </section>
        )}

        {!isGuest && forYouItems.length > 0 && (
          <section aria-labelledby="for-you-heading" className="mt-12 rounded-[28px] border border-border/70 bg-secondary/35 p-4 sm:p-6 lg:p-7">
            <CustomerSectionHeader id="for-you-heading" icon={<Sparkles size={19} className="text-primary" aria-hidden="true" />} title={t("ui.home.forYou")} action={<SeeMoreLink href="/customer/for-you" />} />
            <div className="grid grid-cols-2 gap-3 sm:gap-5 lg:grid-cols-4">
              {forYouItems.map((activity) => (
                activity.property
                  ? <ActivityCard key={activity.id} activity={activity} />
                  : <ProductCard key={activity.id} listing={toDiscoveryCatalogueCard(activity, { labels: false })} returnTo="/customer" />
              ))}
            </div>
          </section>
        )}
      </div>

    </div>
  );
}
