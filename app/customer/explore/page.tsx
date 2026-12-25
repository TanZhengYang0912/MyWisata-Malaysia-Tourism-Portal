import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { getCachedComputedActivities, getCachedDirectoryVendors, getCachedPublicPromotionCampaigns } from "@/lib/cache/catalogue-cache";
import { resolvePromotionCampaignImages } from "@/lib/promotion-campaigns/images";
import type { PromotionCampaignPublic } from "@/lib/promotion-campaigns/types";
import type { CustomerVendorCardVendor } from "@/components/customer/vendor-card";
import { getStatesWithPlaces } from "@/backend/domains/places";
import { ExploreClient } from "./explore-client";
import { BRAND_NAME } from "@/lib/i18n/invariant-tokens";

export const metadata: Metadata = {
  title: `Explore Malaysia — ${BRAND_NAME}`,
  description: "Discover destinations by state or filter experiences by category across Malaysia.",
};

function isTransientSupabaseError(error: unknown, responseStatus?: unknown): boolean {
  if (error instanceof TypeError && /fetch/i.test(error.message)) return true;
  if (!error || typeof error !== "object") return false;

  const details = error as { status?: unknown; code?: unknown; message?: unknown };
  const status = typeof responseStatus === "number" ? responseStatus : details.status;
  if (typeof status === "number" && (status === 408 || status === 429 || status >= 500)) return true;

  // PostgREST returns status 0 fetch failures as an error message and drops the
  // HTTP status from parsed non-JSON upstream responses such as Cloudflare 522.
  if (typeof details.code === "string" && details.code.trim()) return false;
  if (typeof details.message !== "string") return false;

  return /^(?:TypeError|FetchError):\s/i.test(details.message)
    || /<title\b[^>]*>[^<]*\b(?:408|429|5\d{2})\b/i.test(details.message);
}

async function loadWithTransientFallback<T>(load: () => Promise<T>, fallback: T) {
  try {
    return { value: await load(), unavailable: false };
  } catch (error) {
    if (!isTransientSupabaseError(error)) throw error;
    return { value: fallback, unavailable: true };
  }
}

type DirectoryVendorRow = {
  id: string;
  name: string;
  logo_url: string | null;
  cover_url: string | null;
  outlets: Array<{ id: string; name: string; city: string | null; state: string | null; status: string | null; review_status: string | null }> | null;
};

/** Active, approved outlets only, as the old Vendors page (`getVendors`) showed them. */
function toDirectoryVendor(row: DirectoryVendorRow): CustomerVendorCardVendor {
  return {
    id: row.id,
    name: row.name,
    logoUrl: row.logo_url,
    coverUrl: row.cover_url,
    outlets: (row.outlets ?? [])
      .filter((outlet) => (!outlet.status || outlet.status === "active") && (!outlet.review_status || outlet.review_status === "approved"))
      .map(({ id, name, city, state }) => ({ id, name, city, state })),
  };
}

export default async function ExplorePage() {
  const db = await createClient();
  const [activityLoad, stateLoad, campaignLoad, directoryVendors] = await Promise.all([
    loadWithTransientFallback(() => getCachedComputedActivities(), []),
    loadWithTransientFallback(() => getStatesWithPlaces(db), []),
    // A failed campaign read only blanks the events section; products and postcards still render.
    getCachedPublicPromotionCampaigns().then(
      (data) => ({ campaigns: resolvePromotionCampaignImages(Array.isArray(data) ? data as unknown as PromotionCampaignPublic[] : []), unavailable: false }),
      () => ({ campaigns: [] as PromotionCampaignPublic[], unavailable: true }),
    ),
    // Without vendors, search simply shows no Vendors section.
    getCachedDirectoryVendors().then(
      (rows) => ((rows ?? []) as unknown as DirectoryVendorRow[]).map(toDirectoryVendor),
      () => [] as CustomerVendorCardVendor[],
    ),
  ]);

  // States with at least one listed product; the board hides the rest (no new read).
  const listedStates = [...new Set(activityLoad.value.map((activity) => activity.outlet.state))];

  return (
    <ExploreClient
      initialActivities={activityLoad.value}
      statesWithPlaces={stateLoad.value}
      listedStates={listedStates}
      dataUnavailable={activityLoad.unavailable || stateLoad.unavailable}
      campaigns={campaignLoad.campaigns}
      campaignsUnavailable={campaignLoad.unavailable}
      directoryVendors={directoryVendors}
    />
  );
}
