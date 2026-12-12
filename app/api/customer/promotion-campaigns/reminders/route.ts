import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { getClaimsUserId } from "@/lib/auth/claims-user";
import { getMalaysiaDateInputValue } from "@/lib/datetime/date-input";
import { apiFail, apiOk, parseBody } from "@/lib/validation/schemas";

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, "Invalid UUID");
/** locationId omitted or null = remind before every location of the event that has not started. */
const reminderSchema = z.object({ campaignId: uuid, locationId: uuid.nullable().optional() }).strict();

async function getUser() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  return { supabase, user };
}

/** GET ?campaignId= : the caller's reminders for one event. */
export async function GET(request: Request) {
  const campaignId = uuid.safeParse(new URL(request.url).searchParams.get("campaignId"));
  if (!campaignId.success) return apiFail("INVALID_CAMPAIGN", "Campaign id is invalid", 422);
  const supabase = await createClient();
  const userId = await getClaimsUserId(supabase);
  if (!userId) return apiFail("UNAUTHORIZED", "Sign in required", 401);

  const { data, error } = await supabase
    .from("promotion_campaign_reminders")
    .select("location_id")
    .eq("user_id", userId)
    .eq("campaign_id", campaignId.data);
  if (error) return apiFail("DB_ERROR", "Reminders could not be loaded", 500);
  const rows = data ?? [];
  return apiOk({
    campaignId: campaignId.data,
    all: rows.some((row) => row.location_id === null),
    locationIds: rows.flatMap((row) => (row.location_id ? [row.location_id] : [])),
  });
}

export async function POST(request: Request) {
  const { supabase, user } = await getUser();
  if (!user) return apiFail("UNAUTHORIZED", "Sign in required", 401);
  const parsed = await parseBody(request, reminderSchema);
  if (!parsed.ok) return parsed.response;
  const { campaignId, locationId = null } = parsed.data;

  // Customers cannot read campaign rows directly; check publication with the service role, read-only.
  const service = createServiceClient();
  const { data: campaign } = await service.from("promotion_campaigns").select("status,ends_at").eq("id", campaignId).maybeSingle();
  if (!campaign || campaign.status !== "approved" || Date.parse(campaign.ends_at) <= Date.now()) {
    return apiFail("NOT_FOUND", "This event is not available", 404);
  }
  if (locationId) {
    const { data: location } = await service.from("promotion_campaign_locations")
      .select("status,starts_on").eq("id", locationId).eq("campaign_id", campaignId).maybeSingle();
    if (!location || location.status !== "active") return apiFail("NOT_FOUND", "This location is not available", 404);
    if (location.starts_on <= getMalaysiaDateInputValue()) return apiFail("ALREADY_STARTED", "This location has already started", 409);
  }

  const { error } = await supabase.from("promotion_campaign_reminders")
    .insert({ user_id: user.id, campaign_id: campaignId, location_id: locationId });
  // A repeated tap is not an error: the unique index already holds the same reminder.
  if (error && error.code !== "23505") return apiFail("DB_ERROR", "Reminder could not be saved", 500);
  return apiOk({ campaignId, locationId, reminded: true }, { status: 201 });
}

export async function DELETE(request: Request) {
  const { supabase, user } = await getUser();
  if (!user) return apiFail("UNAUTHORIZED", "Sign in required", 401);
  const parsed = await parseBody(request, reminderSchema);
  if (!parsed.ok) return parsed.response;
  const { campaignId, locationId = null } = parsed.data;

  const query = supabase.from("promotion_campaign_reminders").delete().eq("user_id", user.id).eq("campaign_id", campaignId);
  const { error } = await (locationId ? query.eq("location_id", locationId) : query.is("location_id", null));
  if (error) return apiFail("DB_ERROR", "Reminder could not be removed", 500);
  return apiOk({ campaignId, locationId, reminded: false });
}
