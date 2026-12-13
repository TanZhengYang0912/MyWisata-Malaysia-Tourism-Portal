import { z } from "zod";
import { requireStaffPermission } from "@/lib/staff-permissions/server";
import { apiFail, apiOk, parseBody } from "@/lib/validation/schemas";
import { campaignCreateSchema } from "@/lib/promotion-campaigns/validation";
import { scheduleEntityTranslation } from "@/lib/content-translations/worker";

const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
});

const CAMPAIGN_COLUMNS = "id,slug,title,summary,description,poster_url,operating_hours,status,starts_at,ends_at,created_by,approved_by,approved_at,rejection_note,created_at,updated_at,locations:promotion_campaign_locations(id,name,address,lat,lng,starts_on,ends_on,opens_at,closes_at,status,updated_at,max_stalls,applications_open,applications_close_at,approvals_close_at,setup_starts_at,registrations:promotion_campaign_vendors!promotion_campaign_vendors_location_fkey(status))";

function databaseFailure(error: { message?: string; code?: string } | null, fallback: string) {
  const message = (error?.message ?? "").toLowerCase();
  if (error?.code === "23505" || message.includes("promotion_campaigns_slug_key")) {
    return apiFail("SLUG_EXISTS", "That campaign address is already in use", 409);
  }
  if (message.includes("not_authorized") || message.includes("permission_denied")) {
    return apiFail("FORBIDDEN", "You do not have permission to manage promotion campaigns", 403);
  }
  if (message.includes("not_found")) return apiFail("NOT_FOUND", "Campaign was not found", 404);
  if (message.includes("stale") || message.includes("changed")) {
    return apiFail("CONFLICT", "This campaign changed. Refresh it and try again.", 409);
  }
  if (message.includes("slug_exists")) return apiFail("SLUG_EXISTS", "That campaign address is already in use", 409);
  return apiFail("CAMPAIGN_UNAVAILABLE", fallback, 503);
}

export async function GET(request?: Request) {
  const auth = await requireStaffPermission("admin.promotion_campaign.manage");
  if (auth.response) return auth.response;

  const rawParams = request ? Object.fromEntries(new URL(request.url).searchParams) : {};
  const parsed = listQuerySchema.safeParse(rawParams);
  if (!parsed.success) return apiFail("VALIDATION_FAILED", "Invalid campaign pagination filters", 422, parsed.error.flatten());
  const { page, pageSize } = parsed.data;

  const { data: campaigns, count, error } = await auth.db
    .from("promotion_campaigns")
    .select(CAMPAIGN_COLUMNS, { count: "exact" })
    .order("created_at", { ascending: false })
    .range((page - 1) * pageSize, page * pageSize - 1);
  if (error) return databaseFailure(error, "Unable to load promotion campaigns");

  return apiOk({ campaigns: campaigns ?? [], total: count ?? (campaigns ?? []).length, page, pageSize });
}

export async function POST(request: Request) {
  const auth = await requireStaffPermission("admin.promotion_campaign.manage");
  if (auth.response) return auth.response;

  const parsed = await parseBody(request, campaignCreateSchema);
  if (!parsed.ok) return parsed.response;

  const { data, error } = await auth.db.rpc("save_promotion_campaign_draft", {
    p_campaign_id: null,
    p_expected_updated_at: null,
    p_title: parsed.data.title,
    p_slug: parsed.data.slug,
    p_summary: parsed.data.summary,
    p_description: parsed.data.description,
    p_starts_at: parsed.data.startsAt,
    p_ends_at: parsed.data.endsAt,
    p_poster_url: parsed.data.posterUrl,
    p_operating_hours: parsed.data.operatingHours,
  });
  if (error) return databaseFailure(error, "Unable to save the campaign draft");
  const campaignId = typeof (data as { id?: unknown } | null)?.id === "string"
    ? (data as { id: string }).id
    : null;
  if (campaignId) {
    scheduleEntityTranslation("promotion_campaign", campaignId, ["title", "summary", "description"]);
  }
  return apiOk(data, { status: 201 });
}
