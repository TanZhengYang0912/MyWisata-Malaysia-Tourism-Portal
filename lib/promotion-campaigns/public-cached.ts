import { getCachedPublicPromotionCampaigns } from "@/lib/cache/catalogue-cache";
import { resolvePromotionCampaignImages } from "@/lib/promotion-campaigns/images";
import type { PublicPromotionCampaignsResult } from "@/lib/promotion-campaigns/public";
import type { PromotionCampaignPublic } from "@/lib/promotion-campaigns/types";

/**
 * Every live event from the cache Home and Explore share: refreshed after 60 seconds, and cleared whenever an event
 * changes. Pages that take reservations need live stall and intake state, so they use getPublicPromotionCampaigns.
 * Kept apart from that file so the live event API does not load the whole catalogue cache.
 */
export async function getCachedPublicPromotionCampaignsResult(): Promise<PublicPromotionCampaignsResult> {
  try {
    const data = await getCachedPublicPromotionCampaigns();
    return { campaigns: resolvePromotionCampaignImages(Array.isArray(data) ? data as unknown as PromotionCampaignPublic[] : []), error: false };
  } catch {
    return { campaigns: [], error: true };
  }
}
