import { requireStaffPermission } from "@/lib/staff-permissions/server";
import { processRefundsAfterArchive } from "@/lib/events/cancellations";
import { EVENT_CANCELLED_REASON, EVENT_PAUSED_REASON, EVENT_RESUMED_REASON, loadOpenEventRegistrations, notifyEventRegistrationOutcome } from "@/lib/vendor-notifications/event-registration";
import { createServiceClient } from "@/lib/supabase/service";
import { apiFail, apiOk, parseBody } from "@/lib/validation/schemas";
import { campaignAdminPatchSchema } from "@/lib/promotion-campaigns/validation";
import { databaseUuidSchema } from "@/lib/validation/schemas";
import { scheduleEntityTranslation } from "@/lib/content-translations/worker";
import { revalidatePublicCatalogue } from "@/lib/cache/revalidate-catalogue";

function databaseFailure(error: { message?: string; code?: string } | null) {
  const message = (error?.message ?? "").toLowerCase();
  if (message.includes("locations_outside_event")) return apiFail("LOCATIONS_OUTSIDE_EVENT", "Keep every active location within the event dates", 409);
  if (message.includes("no_active_location")) return apiFail("NO_ACTIVE_LOCATION", "Add an active location that has not ended before publishing or resuming", 409);
  if (error?.code === "23505" || message.includes("promotion_campaigns_slug_key")) {
    return apiFail("SLUG_EXISTS", "That campaign address is already in use", 409);
  }
  if (message.includes("not_authorized") || message.includes("permission_denied")) {
    return apiFail("FORBIDDEN", "You do not have permission to manage promotion campaigns", 403);
  }
  if (message.includes("not_found")) return apiFail("NOT_FOUND", "Campaign was not found", 404);
  if (message.includes("slug_locked")) return apiFail("SLUG_LOCKED", "A published event's address cannot be changed", 409);
  if (message.includes("stale") || message.includes("changed")) return apiFail("CONFLICT", "This campaign changed. Refresh it and try again.", 409);
  if (message.includes("poster_required")) {
    return apiFail("POSTER_REQUIRED", "Upload an event poster before submitting or approving this campaign", 409);
  }
  if (message.includes("location_required")) {
    return apiFail("LOCATION_REQUIRED", "Add at least one location before publishing this event", 409);
  }
  return apiFail("CAMPAIGN_UNAVAILABLE", "Unable to update this campaign", 503);
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const auth = await requireStaffPermission("admin.promotion_campaign.manage");
  if (auth.response) return auth.response;

  const { id } = await context.params;
  const idResult = databaseUuidSchema.safeParse(id);
  if (!idResult.success) return apiFail("INVALID_ID", "Campaign id is invalid", 422);

  const parsed = await parseBody(request, campaignAdminPatchSchema);
  if (!parsed.ok) return parsed.response;

  const isArchive = parsed.data.action === "archive";
  const service = createServiceClient();
  const stalls = isArchive ? await loadOpenEventRegistrations(service, { campaignId: idResult.data }).catch(() => []) : [];

  let result;
  if (parsed.data.action === "save_draft") {
    result = await auth.db.rpc("save_promotion_campaign_draft", {
        p_campaign_id: id,
        p_expected_updated_at: parsed.data.campaign.expectedUpdatedAt,
        p_title: parsed.data.campaign.title,
        p_slug: parsed.data.campaign.slug,
        p_summary: parsed.data.campaign.summary,
        p_description: parsed.data.campaign.description,
        p_starts_at: parsed.data.campaign.startsAt,
        p_ends_at: parsed.data.campaign.endsAt,
        p_poster_url: parsed.data.campaign.posterUrl,
        p_operating_hours: parsed.data.campaign.operatingHours,
      });
  } else {
    result = await auth.db.rpc("transition_promotion_campaign", {
        p_campaign_id: id,
        p_action: parsed.data.action,
        p_expected_updated_at: parsed.data.expectedUpdatedAt,
        p_note: parsed.data.note ?? null,
      });
  }

  const { data, error } = result;
  if (error) return databaseFailure(error);
  revalidatePublicCatalogue({ promotions: true });
  // Archiving cancels the event's reservations in SQL; refund the automatic ones now.
  if (isArchive) {
    await processRefundsAfterArchive();
    await notifyEventRegistrationOutcome(service, stalls, "cancelled", EVENT_CANCELLED_REASON);
  } else {
    scheduleEntityTranslation("promotion_campaign", id, ["title", "summary", "description"]);
    if (parsed.data.action === "pause" || parsed.data.action === "resume") {
      const isPause = parsed.data.action === "pause";
      const taking = await loadOpenEventRegistrations(service, { campaignId: idResult.data }).catch((loadError) => {
        // The event is already paused or resumed; only the notice is lost.
        console.error("[promotion-campaigns] stalls to notify could not be loaded", loadError);
        return [];
      });
      await notifyEventRegistrationOutcome(service, taking, isPause ? "event_paused" : "event_resumed", isPause ? EVENT_PAUSED_REASON : EVENT_RESUMED_REASON,
        (data as { updated_at?: string } | null)?.updated_at);
    }
  }
  return apiOk(data);
}
