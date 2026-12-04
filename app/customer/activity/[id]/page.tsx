// P4 — Member 4: Open Graph tags for the activity page (Step 3).
// This page had no metadata export before — the whole thing was a Client
// Component (see activity-detail-client.tsx), and generateMetadata() can only
// be exported from a Server Component. Split into this thin server wrapper +
// the pre-existing client component so shared links preview properly
// (WhatsApp, etc.) without touching how the page fetches its own data.
//
// Now also fetches the activity + booking slots server-side (SSR) and passes
// them as props, so the page has real content on first paint instead of a
// client-only "Loading…" flash, and is crawlable/shareable.

import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getOutletShopHref } from "@/lib/customer/shop-navigation";
import { getBookingSlots, getComputedActivity, getOutletChoices, getProductReviews, getOutletActivities, getVendorActivities } from "@/backend/domains/catalogue";
import { buildActivityMetadata } from "@/lib/affiliate/activity-metadata";
import { getCachedDiscoveryActivityData } from "@/lib/cache/catalogue-cache";
import { getRequestLocale } from "@/lib/i18n/server";
import { createServiceClient } from "@/lib/supabase/service";
import { resolvePublicContentTranslations } from "@/lib/content-translations/server";
import type { PublicTranslationResult } from "@/lib/content-translations/contract";
import { sourceHash } from "@/lib/recommendations/content-localization";
import { ActivityDetailClient } from "./activity-detail-client";

interface Props {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ outletId?: string; source?: string; returnTo?: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  return buildActivityMetadata(id, `/customer/products/${encodeURIComponent(id)}`);
}

export default async function ActivityDetailPage({ params, searchParams }: Props) {
  const { id } = await params;
  const sp = await searchParams;
  const requestedOutletId = sp?.outletId;
  const db = await createClient();
  const activity = await getComputedActivity(id, undefined, db, requestedOutletId);
  // Rooms are booked only from their hotel page; old links to a room land there instead.
  if (activity?.categorySlug === "accommodation") redirect(getOutletShopHref(requestedOutletId ?? activity.outletId));
  const [slots, reviews, outletChoices, catalogue] = activity
    ? await Promise.all([
        activity.requiresBooking ? getBookingSlots(activity.id, db) : Promise.resolve([]),
        // The client pre-selects activity.outletId (the outlet toComputed()
        // picked), so the SSR preview must be scoped to that same outlet —
        // otherwise the first paint shows all-outlets reviews under a
        // single-outlet header.
        getProductReviews(activity.id, db, { outletId: activity.outletId }),
        getOutletChoices(activity, db),
        // Related products come from the shared 60 s public catalogue, not a fresh full-catalogue read.
        getCachedDiscoveryActivityData(),
      ])
    : [[], [], [], undefined];
  const selectedOutletId = requestedOutletId && outletChoices.some((choice) => choice.outletId === requestedOutletId)
    ? requestedOutletId
    : activity?.outletId;
  const returnToParam = sp?.returnTo ?? "";
  const isVendorSource = sp?.source === "vendor" || returnToParam.includes("/customer/vendor");
  const vendorId = activity?.outlet.vendorId;
  const relatedProducts = (
    isVendorSource && vendorId
      ? await getVendorActivities(vendorId, activity!.id, db, catalogue ?? undefined)
      : selectedOutletId && activity
        ? await getOutletActivities(selectedOutletId, activity.id, db, catalogue ?? undefined)
        : []
  ).filter((related) => related.categorySlug !== "accommodation");
  const relatedScope: "vendor" | "outlet" = isVendorSource && vendorId ? "vendor" : "outlet";
  const locale = await getRequestLocale();
  let initialProductTranslations: PublicTranslationResult[] = [];
  if (activity) {
    try {
      const translations = await resolvePublicContentTranslations(
        createServiceClient(),
        locale,
        [{ entityType: "product", entityId: activity.id, fields: ["name", "description"] }],
        async () => false,
        { enqueue: false, missingJobIsPending: true },
      );
      initialProductTranslations = translations.map((translation) => {
        const sourceText = translation.field === "name" ? activity.name : activity.description;
        if (translation.sourceHash === sourceHash(sourceText)) return translation;
        return { ...translation, translatedText: null, pending: false, status: "unavailable" };
      });
    } catch {
      // The catalogue remains available when the translation cache is not.
    }
  }

  return (
    <ActivityDetailClient
      key={`${activity?.id ?? id}:${selectedOutletId ?? ""}`}
      initialActivity={activity}
      initialSlots={slots}
      initialReviews={reviews}
      outletChoices={outletChoices}
      relatedProducts={relatedProducts}
      relatedScope={relatedScope}
      initialContentLocale={locale}
      initialProductTranslations={initialProductTranslations}
    />
  );
}
