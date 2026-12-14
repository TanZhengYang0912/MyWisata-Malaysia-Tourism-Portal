import { createClient } from "@/lib/supabase/server";
import { getClaimsUserId } from "@/lib/auth/claims-user";
import { getRecommendedFeed } from "@/backend/domains/recommend";
import {
  getCachedComputedActivities,
  getCachedPublicPromotionCampaigns,
  getCachedSponsoredPlacements,
} from "@/lib/cache/catalogue-cache";
import type { SponsoredPlacement } from "@/backend/core/types";
import { CustomerHomeClient } from "./customer-home-client";
import { selectFeaturedPublicCampaigns } from "@/lib/customer/promotion-campaigns";
import { resolvePromotionCampaignImages } from "@/lib/promotion-campaigns/images";
import type { PromotionCampaignPublic } from "@/lib/promotion-campaigns/types";
import { getMalaysiaDateInputValue } from "@/lib/datetime/date-input";
import { selectHomeDiscoverySections } from "@/lib/customer/discovery-ranking";
import { resolveEventLocationState } from "@/lib/promotion-campaigns/event-state-counts";
import { getState } from "@/lib/demo-map/data";
import { Instrument_Serif } from "next/font/google";

const discoverTitleFont = Instrument_Serif({
  variable: "--font-discover-title",
  subsets: ["latin"],
  weight: "400",
  style: "italic",
  display: "swap",
});

export default async function CustomerHomePage() {
  const db = await createClient();
  const requestedAt = new Date().toISOString();
  // Each read waits only for the result it needs. Public reads are shared by
  // every visitor and cached for up to 60 s; a failed read degrades its section.
  // The proxy already verified the session; the feed only needs the id.
  const userIdPromise = getClaimsUserId(db).catch(() => null);
  // Cached for 60 s — same data for all visitors, no user-specific filtering
  const activitiesPromise = getCachedComputedActivities().catch(() => []);
  const campaignsPromise = getCachedPublicPromotionCampaigns().then(
    (data) => ({ campaigns: resolvePromotionCampaignImages(Array.isArray(data) ? data as unknown as PromotionCampaignPublic[] : []), error: false }),
    () => ({ campaigns: [] as PromotionCampaignPublic[], error: true }),
  );
  const [activities, { campaigns: publicCampaigns, error: campaignUnavailable }, placementRows, feed] = await Promise.all([
    activitiesPromise,
    campaignsPromise,
    getCachedSponsoredPlacements().catch(() => null),
    Promise.all([userIdPromise, activitiesPromise]).then(([userId, candidates]) => getRecommendedFeed(userId, { limit: 8, candidates }, db).catch(() => [])),
  ]);
  const placements = ((placementRows ?? []) as Array<{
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

  const recommended = feed.map((item) => item.activity);
  const { highlightItems, forYouItems } = selectHomeDiscoverySections(activities, recommended, placements, requestedAt);

  const featuredCampaigns = selectFeaturedPublicCampaigns(publicCampaigns);
  const today = getMalaysiaDateInputValue();
  // A state shows on Home only when it has something to open: a listed product or experience there, or a
  // public event stop there that has not ended. Both lists are already loaded above, so this costs no read.
  const destinationStates = Array.from(new Set([
    ...activities.map((activity) => activity.outlet.state),
    ...publicCampaigns.flatMap((campaign) => campaign.locations
      .filter((location) => location.endsOn >= today)
      .map((location) => { const stateId = resolveEventLocationState(location); return stateId ? getState(stateId)?.name : undefined; })),
  ].filter((state): state is string => Boolean(state))));

  return <CustomerHomeClient destinationStates={destinationStates} titleFontClassName={discoverTitleFont.variable} highlightItems={highlightItems} forYouItems={forYouItems} campaigns={featuredCampaigns} campaignUnavailable={campaignUnavailable} />;
}
