import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveActiveStaffLink } from "@/lib/events/event-staff";
import { createServiceClient } from "@/lib/supabase/service";
import { createClient } from "@/lib/supabase/server";
import { apiFail, apiOk, parseBody } from "@/lib/validation/schemas";

export const dynamic = "force-dynamic";

const schema = z.object({
  token: z.string().trim().min(1).max(200),
  displayName: z.string().trim().min(1).max(80),
}).strict();

/**
 * Join one stall's staff through its link. Idempotent and atomic with audit.
 * A new member is pending until the owner approves; a removed member stays out
 * until the owner restores them (the link alone never re-admits).
 */
export async function POST(request: Request) {
  const auth = await createClient();
  const { data: { user } } = await auth.auth.getUser();
  if (!user) return apiFail("UNAUTHORIZED", "Sign in required", 401);
  if (!user.email_confirmed_at) return apiFail("EMAIL_UNVERIFIED", "Verify your email first", 403);
  const parsed = await parseBody(request, schema);
  if (!parsed.ok) return parsed.response;

  const db = createServiceClient() as SupabaseClient;
  const { link, error: linkError } = await resolveActiveStaffLink(db, parsed.data.token);
  if (linkError) return apiFail("DB_ERROR", "Unable to load this link", 500);
  if (!link) return apiFail("LINK_INVALID", "This link is invalid or has expired", 404);

  const { data, error } = await db.rpc("event_staff_join_member", {
    p_vendor_id: link.vendorId,
    p_campaign_id: link.campaignId,
    p_location_id: link.locationId,
    p_user_id: user.id,
    p_display_name: parsed.data.displayName,
    p_link_id: link.linkId,
  });
  if (error) return apiFail("DB_ERROR", "Unable to join", 500);

  const outcome = (data as { outcome?: string } | null)?.outcome;
  if (outcome === "removed") return apiFail("MEMBER_REMOVED", "You were removed from this event's staff", 403);
  if (outcome !== "active" && outcome !== "pending") return apiFail("DB_ERROR", "Unable to join", 500);
  return apiOk({
    vendorId: link.vendorId,
    vendorName: link.vendorName,
    campaignId: link.campaignId,
    locationId: link.locationId,
    status: outcome,
  });
}
