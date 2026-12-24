import type {
  PromotionCampaignPublic,
  PromotionCampaignPublicLocation,
  PromotionCampaignPublicProduct,
} from "@/lib/promotion-campaigns/types";

/** The vendor's stall at one location of an event; `products` is empty when the stall lists nothing. */
export type VendorEventStop = {
  location: PromotionCampaignPublicLocation;
  stallNumber: string;
  registrationId: string;
  products: PromotionCampaignPublicProduct[];
};

export type VendorEvent = { id: string; slug: string; title: string; posterUrl: string | null; stops: VendorEventStop[] };

const byStartThenName = (a: VendorEventStop, b: VendorEventStop) =>
  a.location.startsOn.localeCompare(b.location.startsOn) || a.location.name.localeCompare(b.location.name);

/**
 * Events the vendor has a stall at, with only the locations that have not ended, soonest first.
 * `today` is the Malaysia calendar date (YYYY-MM-DD).
 */
export function vendorEvents(campaigns: PromotionCampaignPublic[], vendorId: string, today: string): VendorEvent[] {
  return campaigns.flatMap((campaign) => {
    const stalls = campaign.vendors.find((entry) => entry.vendorId === vendorId)?.stalls ?? [];
    const stops = stalls.flatMap(({ locationId, stallNumber, registrationId, products }) => {
      const location = campaign.locations.find((entry) => entry.id === locationId);
      return location && location.endsOn >= today ? [{ location, stallNumber, registrationId, products }] : [];
    }).sort(byStartThenName);
    return stops.length ? [{ id: campaign.id, slug: campaign.slug, title: campaign.title, posterUrl: campaign.posterUrl, stops }] : [];
  }).sort((a, b) => byStartThenName(a.stops[0], b.stops[0]));
}

/** The soonest event location the vendor is taking part in, or null when there is none. */
export function nextVendorEvent(campaigns: PromotionCampaignPublic[], vendorId: string, today: string) {
  let next: { campaignSlug: string; campaignTitle: string; location: PromotionCampaignPublicLocation } | null = null;
  for (const campaign of campaigns) {
    const vendor = campaign.vendors.find((entry) => entry.vendorId === vendorId);
    for (const stall of vendor?.stalls ?? []) {
      const location = campaign.locations.find((entry) => entry.id === stall.locationId);
      if (!location || location.endsOn < today) continue;
      if (!next || location.startsOn < next.location.startsOn) {
        next = { campaignSlug: campaign.slug, campaignTitle: campaign.title, location };
      }
    }
  }
  return next;
}
