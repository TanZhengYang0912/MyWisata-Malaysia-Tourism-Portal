import {
  getCachedComputedActivities,
  getCachedPublicPromotionCampaigns,
  getCachedFeaturedEventPromotions,
  getCachedHomeEventCards,
  getCachedSponsoredPlacements,
} from "@/lib/cache/catalogue-cache";
import type { SponsoredPlacement } from "@/backend/core/types";
import { CustomerHomeClient } from "./customer-home-client";
import { selectFeaturedPublicCampaigns } from "@/lib/customer/promotion-campaigns";
import { fillHomeEventSlots, homeCardFromRow, type HomeEventCardRow } from "@/lib/customer/home-event-cards";
import { log } from "@/lib/log";
import { resolvePromotionCampaignImages } from "@/lib/promotion-campaigns/images";
import type { PromotionCampaignPublic } from "@/lib/promotion-campaigns/types";
import { getMalaysiaDateInputValue } from "@/lib/datetime/date-input";
import { selectHomeDiscoverySections } from "@/lib/customer/discovery-ranking";
import { countEventsByStateName, resolveEventLocationState } from "@/lib/promotion-campaigns/event-state-counts";
import { getState } from "@/lib/demo-map/data";

export default async function CustomerHomePage() {
  const requestedAt = new Date().toISOString();
  // Each read waits only for the result it needs. Public reads are shared by
  // every visitor and cached for up to 60 s; a failed read degrades its section.
  // Cached for 60 s — same data for all visitors, no user-specific filtering
  const activitiesPromise = getCachedComputedActivities().catch(() => []);
  const campaignsPromise = getCachedPublicPromotionCampaigns().then(
    (data) => ({ campaigns: resolvePromotionCampaignImages(Array.isArray(data) ? data as unknown as PromotionCampaignPublic[] : []), error: false }),
    () => ({ campaigns: [] as PromotionCampaignPublic[], error: true }),
  );
  // Admin Home picks: a failed read only means every hero slot auto-fills.
  const homeCardsPromise = getCachedHomeEventCards().then(
    (rows) => ((rows ?? []) as HomeEventCardRow[]).map(homeCardFromRow),
    (error: unknown) => { log("warn", "[home] home event cards unavailable", { error: error instanceof Error ? error.message : String(error) }); return []; },
  );
  const [activities, { campaigns: publicCampaigns, error: campaignUnavailable }, placementRows, homeCards, eventPromotions] = await Promise.all([
    activitiesPromise,
    campaignsPromise,
    getCachedSponsoredPlacements().catch(() => null),
    homeCardsPromise,
    getCachedFeaturedEventPromotions().catch((error: unknown) => { log("warn", "[home] shop event promotions unavailable", { error: error instanceof Error ? error.message : String(error) }); return []; }),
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

  // Home has no For You section (approved B2 Home, 2026-12-17), so it reads no recommendation feed.
  const { highlightItems } = selectHomeDiscoverySections(activities, [], placements, requestedAt);

  const heroEvents = fillHomeEventSlots(selectFeaturedPublicCampaigns(publicCampaigns), homeCards);
  const today = getMalaysiaDateInputValue();
  // A state shows on Home only when it has something to open: a listed product or experience there, or a
  // public event stop there that has not ended. Both lists are already loaded above, so this costs no read.
  const destinationStates = Array.from(new Set([
    ...activities.map((activity) => activity.outlet.state),
    ...publicCampaigns.flatMap((campaign) => campaign.locations
      .filter((location) => location.endsOn >= today)
      .map((location) => { const stateId = resolveEventLocationState(location); return stateId ? getState(stateId)?.name : undefined; })),
  ].filter((state): state is string => Boolean(state))));

  const stateEventCounts = countEventsByStateName(publicCampaigns, today);

  return <CustomerHomeClient stateEventCounts={stateEventCounts} destinationStates={destinationStates} highlightItems={highlightItems} eventPromotions={eventPromotions} campaigns={heroEvents} campaignUnavailable={campaignUnavailable} />;
}
