import type { PromotionCampaignPublic, PromotionCampaignPublicLocation } from "@/lib/promotion-campaigns/types";
import { getEventLocationPhase, getTodaySessions } from "@/lib/promotion-campaigns/locations";
import { haversineKm } from "@/backend/core/helpers";

/**
 * Selects from the database's already-eligible public projection without
 * trusting a stale visibility label. Live campaigns (soonest-ending first)
 * come before upcoming ones (soonest-starting first) — same ordering the
 * single-campaign selector below has always used, just not truncated to one.
 */
export function selectFeaturedPublicCampaigns(
  campaigns: readonly PromotionCampaignPublic[],
  now: Date = new Date(),
): PromotionCampaignPublic[] {
  const visible = campaigns.filter((campaign) => {
    const startsAt = Date.parse(campaign.startsAt);
    const endsAt = Date.parse(campaign.endsAt);
    return Number.isFinite(startsAt)
      && Number.isFinite(endsAt)
      && startsAt < endsAt
      && endsAt > now.getTime()
      && campaign.vendors.length > 0;
  });
  const live = visible
    .filter((campaign) => Date.parse(campaign.startsAt) <= now.getTime())
    .sort((left, right) => Date.parse(left.endsAt) - Date.parse(right.endsAt));
  const upcoming = visible
    .filter((campaign) => Date.parse(campaign.startsAt) > now.getTime())
    .sort((left, right) => Date.parse(left.startsAt) - Date.parse(right.startsAt));
  // Events with a session today lead the Home hero, so a started event between two stops does not show "Coming soon"
  // ahead of one that is open; each group keeps the order above. A session that closed earlier today no longer counts.
  const ordered = [...live, ...upcoming];
  const hasSessionToday = (campaign: PromotionCampaignPublic) => {
    const kind = getTodaySessions(campaign.locations, now).kind;
    return kind === "open" || kind === "later";
  };
  return [...ordered.filter(hasSessionToday), ...ordered.filter((campaign) => !hasSessionToday(campaign))];
}

/** Single-campaign convenience wrapper — same ordering, just the first result. */
export function selectFeaturedPublicCampaign(
  campaigns: readonly PromotionCampaignPublic[],
  now: Date = new Date(),
): PromotionCampaignPublic | null {
  return selectFeaturedPublicCampaigns(campaigns, now)[0] ?? null;
}

/** One event stop to show on a place page, with how it relates to the place. */
export type PlaceEvent = { campaign: PromotionCampaignPublic; location: PromotionCampaignPublicLocation; distanceKm: number | null; atPlace: boolean };

/**
 * Event stops at a place (linked by placeId) or within `radiusKm` of it, one per event, best stop first.
 * Order: linked to the place, then a session today (the Home rule), then nearest. Ended stops are left out.
 */
export function selectPlaceEvents(
  campaigns: PromotionCampaignPublic[],
  place: { id: string; lat: number | null; lng: number | null },
  now: Date,
  radiusKm = 5,
): PlaceEvent[] {
  const hasSessionToday = (location: PromotionCampaignPublicLocation) => {
    const kind = getTodaySessions([location], now).kind;
    return kind === "open" || kind === "later";
  };
  const rank = (entry: PlaceEvent): [number, number, number] =>
    [entry.atPlace ? 0 : 1, hasSessionToday(entry.location) ? 0 : 1, entry.distanceKm ?? 0];
  const better = (left: PlaceEvent, right: PlaceEvent) => {
    const [a, b] = [rank(left), rank(right)];
    return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
  };

  const entries: PlaceEvent[] = [];
  for (const campaign of campaigns) {
    const stops = campaign.locations.flatMap((location): PlaceEvent[] => {
      if (getEventLocationPhase(location, now) === "ended") return [];
      const atPlace = location.placeId === place.id;
      const distanceKm = place.lat !== null && place.lng !== null && location.lat !== null && location.lng !== null
        ? haversineKm({ lat: place.lat, lng: place.lng }, { lat: location.lat, lng: location.lng })
        : null;
      if (!atPlace && (distanceKm === null || distanceKm > radiusKm)) return [];
      return [{ campaign, location, distanceKm, atPlace }];
    });
    if (stops.length) entries.push(stops.sort(better)[0]);
  }
  return entries.sort(better);
}
