import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { getServerTranslation } from "@/lib/i18n/server";
import { getTripHubPage, legacyCustomerTrips } from "@/backend/domains/trips";
import { getClaimsUserId } from "@/lib/auth/claims-user";
import { TripHubClient } from "./trip-hub-client";
import { redirect } from "next/navigation";
import { BRAND_NAME } from "@/lib/i18n/invariant-tokens";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getServerTranslation("customer");
  return {
    title: `${t("ui.trip.title")} — ${BRAND_NAME}`,
    description: t("ui.trip.description"),
  };
}

export default async function TripPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string | string[] }>;
}) {
  const db = await createClient();
  // Sign-in redirect only; getTrips still checks the owner with getUser().
  const userId = await getClaimsUserId(db);

  if (!userId) {
    redirect("/login?next=/customer/trip");
  }

  const [initialPage, legacyTrips, resolvedSearchParams] = await Promise.all([
    getTripHubPage(db, { page: 1, query: "", status: "all", from: "", to: "", sort: "newest" }),
    legacyCustomerTrips(userId),
    searchParams ?? Promise.resolve({} as { error?: string | string[] }),
  ]);
  const initialError = typeof resolvedSearchParams.error === "string" ? resolvedSearchParams.error : undefined;

  return (
    <TripHubClient
      initialPage={initialPage}
      hasLegacyTrips={legacyTrips.length > 0}
      initialError={initialError}
    />
  );
}
