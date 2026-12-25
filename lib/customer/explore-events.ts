import type { CustomerVendorCardVendor } from "@/components/customer/vendor-card";
import { getState } from "@/lib/demo-map/data";
import { resolveEventLocationState } from "@/lib/promotion-campaigns/event-state-counts";
import { campaignRunsBetween } from "@/lib/promotion-campaigns/locations";
import type { PromotionCampaignPublic, PromotionCampaignPublicLocation } from "@/lib/promotion-campaigns/types";

/** Inclusive Malaysia calendar dates (YYYY-MM-DD); one day has `from === to`. */
export type DateRange = { from: string; to: string };
export type ExploreVendor = CustomerVendorCardVendor & { eventTitle: string | null };

const ALL_STATES = "All Malaysia";
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * One tap in the range calendar: the first tap picks a day, a second day spans the two, tapping an end again
 * drops it (the other end stays), and with both ends set another day moves the nearer end (a tie moves the start).
 */
export function nextDateRange(range: DateRange | null, day: string): DateRange | null {
  if (!range) return { from: day, to: day };
  const { from, to } = range;
  if (from === to) {
    if (day === from) return null;
    return day < from ? { from: day, to: from } : { from, to: day };
  }
  if (day === from) return { from: to, to };
  if (day === to) return { from, to: from };
  if (day < from) return { from: day, to };
  if (day > to) return { from, to: day };
  const days = (value: string) => Date.parse(`${value}T00:00:00Z`) / 86_400_000;
  return days(day) - days(from) <= days(to) - days(day) ? { from: day, to } : { from, to: day };
}

/** An event at one of its locations. */
export type EventStop = { campaign: PromotionCampaignPublic; location: PromotionCampaignPublicLocation };

function stopStateName(location: PromotionCampaignPublicLocation): string | undefined {
  const stateId = resolveEventLocationState(location);
  return stateId ? getState(stateId)?.name : undefined;
}

/** States (by name) of the stops that have not ended. */
export function campaignStateNames(campaign: PromotionCampaignPublic, today: string): Set<string> {
  const names = new Set<string>();
  for (const location of campaign.locations) {
    if (location.endsOn < today) continue;
    const name = stopStateName(location);
    if (name) names.add(name);
  }
  return names;
}

const matchesQuery = (campaign: PromotionCampaignPublic, needle: string) =>
  campaign.title.toLocaleLowerCase().includes(needle)
  || campaign.vendors.some((vendor) => vendor.vendorName.toLocaleLowerCase().includes(needle)
    || vendor.stalls.some((stall) => stall.products.some((product) => product.name.toLocaleLowerCase().includes(needle))));

/** Events with a stop that has not ended, narrowed by search (title, vendor or stall product), state and date range. */
export function filterExploreEvents(
  campaigns: PromotionCampaignPublic[],
  { today, q, state, range }: { today: string; q: string; state: string | null; range: DateRange | null },
): PromotionCampaignPublic[] {
  const needle = q.trim().toLocaleLowerCase();
  const firstStart = (campaign: PromotionCampaignPublic) => campaign.locations.map((location) => location.startsOn).sort()[0] ?? "";
  return campaigns
    .filter((campaign) => campaign.locations.some((location) => location.endsOn >= today))
    .filter((campaign) => !needle || matchesQuery(campaign, needle))
    .filter((campaign) => !state || state === ALL_STATES || campaignStateNames(campaign, today).has(state))
    .filter((campaign) => !range || campaignRunsBetween(campaign, range.from, range.to))
    .sort((a, b) => firstStart(a).localeCompare(firstStart(b)) || a.title.localeCompare(b.title));
}

/**
 * Every location that has not ended, narrowed by its own state and dates. Ordered by start date, which puts the running
 * ones first, then by title.
 */
export function listEventStops(
  campaigns: PromotionCampaignPublic[],
  { today, state, range }: { today: string; state?: string | null; range?: DateRange | null },
): EventStop[] {
  return campaigns
    .flatMap((campaign) => campaign.locations.map((location) => ({ campaign, location })))
    .filter(({ location }) => location.endsOn >= today
      && (!range || campaignRunsBetween({ locations: [location] }, range.from, range.to))
      && (!state || state === ALL_STATES || stopStateName(location) === state))
    .sort((a, b) => a.location.startsOn.localeCompare(b.location.startsOn) || a.campaign.title.localeCompare(b.campaign.title));
}

/**
 * Vendors whose name contains the search: every directory vendor plus event vendors not in the directory,
 * each with the first current event it sells at. Empty without a search.
 */
// ponytail: in-memory name match over the cached directory; move to a DB ilike search if vendors pass ~2,000.
export function matchExploreVendors(q: string, vendors: CustomerVendorCardVendor[], campaigns: PromotionCampaignPublic[], today: string): ExploreVendor[] {
  const needle = q.trim().toLocaleLowerCase();
  if (!needle) return [];
  const current = filterExploreEvents(campaigns, { today, q: "", state: null, range: null });
  const all = new Map(vendors.map((vendor) => [vendor.id, vendor]));
  for (const campaign of current) {
    for (const vendor of campaign.vendors) {
      if (!all.has(vendor.vendorId)) all.set(vendor.vendorId, { id: vendor.vendorId, name: vendor.vendorName, logoUrl: vendor.vendorLogoUrl, outlets: [] });
    }
  }
  return [...all.values()]
    .filter((vendor) => vendor.name.toLocaleLowerCase().includes(needle))
    .map((vendor) => ({ ...vendor, eventTitle: current.find((campaign) => campaign.vendors.some((entry) => entry.vendorId === vendor.id))?.title ?? null }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** The List's date range from the URL: malformed or past days are dropped, a missing end is one day, reversed ends swap. */
export function parseExploreDateRange(params: { from?: string | null; to?: string | null }, today: string): DateRange | null {
  const valid = (value?: string | null) => (value && ISO_DAY.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && value >= today ? value : null);
  const from = valid(params.from);
  if (!from) return null;
  const to = valid(params.to) ?? from;
  return from <= to ? { from, to } : { from: to, to: from };
}
