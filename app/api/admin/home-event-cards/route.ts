import { z } from "zod";
import { requireStaffPermission } from "@/lib/staff-permissions/server";
import { createServiceClient } from "@/lib/supabase/service";
import { apiFail, apiOk, databaseUuidSchema, parseBody } from "@/lib/validation/schemas";
import { revalidatePublicCatalogue } from "@/lib/cache/revalidate-catalogue";
import { log } from "@/lib/log";
import { homeCardFromRow, HOME_EVENT_SLOTS, type HomeEventCardRow } from "@/lib/customer/home-event-cards";
import { selectFeaturedPublicCampaigns } from "@/lib/customer/promotion-campaigns";
import type { PromotionCampaignPublic } from "@/lib/promotion-campaigns/types";

const PERMISSION = "admin.promotion_campaign.manage";
const BUCKET = "event-posters";
const CARD_COLUMNS = "slot,campaign_id,title_en,title_ms,title_zh,image_path,location_id,show_stalls,updated_at,campaign:promotion_campaigns(title)";
const HOME_CARD_PATH = /^home-cards\/[A-Za-z0-9._-]+$/;

const title = z.string().trim().max(120).nullable().transform((value) => value || null);
const saveSchema = z.object({
  cards: z.array(z.object({
    slot: z.number().int().min(1).max(HOME_EVENT_SLOTS),
    campaignId: databaseUuidSchema,
    titles: z.object({ en: title, ms: title, "zh-CN": title }),
    imagePath: z.string().regex(HOME_CARD_PATH).nullable(),
    locationId: databaseUuidSchema.nullable(),
    showStalls: z.boolean(),
  })).max(HOME_EVENT_SLOTS)
    .refine((cards) => new Set(cards.map((card) => card.slot)).size === cards.length, "Each slot can hold one event")
    .refine((cards) => new Set(cards.map((card) => card.campaignId)).size === cards.length, "An event can fill one slot"),
  // Echoed exactly as GET returned it (database precision), so the stale check compares like with like.
  expectedUpdatedAt: z.string().max(64).nullable(),
  // Photos uploaded in the dialog and then replaced before Save; deleted when no slot uses them.
  discardedImagePaths: z.array(z.string().regex(HOME_CARD_PATH)).max(8).default([]),
});

type CardRow = HomeEventCardRow & { updated_at: string; campaign: { title: string } | { title: string }[] | null };

export async function GET(request: Request) {
  const auth = await requireStaffPermission(PERMISSION);
  if (auth.response) return auth.response;

  // The table has no client policies; the permission check above is the gate.
  const service = createServiceClient();
  const { data, error } = await service.from("home_event_cards").select(CARD_COLUMNS).order("slot");
  if (error) return apiFail("HOME_CARDS_UNAVAILABLE", "Unable to load Home cards", 503);
  const rows = (data ?? []) as unknown as CardRow[];
  const cards = rows.map((row) => {
    const campaign = Array.isArray(row.campaign) ? row.campaign[0] : row.campaign;
    return { ...homeCardFromRow(row), campaignTitle: campaign?.title ?? "" };
  });
  const updatedAt = rows.reduce<string | null>((latest, row) => (latest === null || row.updated_at > latest ? row.updated_at : latest), null);

  if (new URL(request.url).searchParams.get("candidates") !== "1") return apiOk({ cards, updatedAt });

  const { data: campaigns, error: campaignsError } = await service.rpc("get_public_promotion_campaigns", { p_slug: null });
  if (campaignsError) return apiFail("HOME_CARDS_UNAVAILABLE", "Unable to load events for Home", 503);
  const candidates = selectFeaturedPublicCampaigns(Array.isArray(campaigns) ? campaigns as unknown as PromotionCampaignPublic[] : [])
    .map((campaign) => ({
      id: campaign.id,
      title: campaign.title,
      posterUrl: campaign.posterUrl,
      locations: campaign.locations.map(({ id, name, startsOn, endsOn }) => ({ id, name, startsOn, endsOn })),
    }));
  return apiOk({ cards, updatedAt, candidates });
}

export async function PUT(request: Request) {
  const auth = await requireStaffPermission(PERMISSION);
  if (auth.response) return auth.response;

  const parsed = await parseBody(request, saveSchema);
  if (!parsed.ok) return parsed.response;
  const { cards, expectedUpdatedAt, discardedImagePaths } = parsed.data;

  const { data, error } = await auth.db.rpc("save_home_event_cards", {
    p_cards: cards.map((card) => ({
      slot: card.slot,
      campaign_id: card.campaignId,
      title_en: card.titles.en,
      title_ms: card.titles.ms,
      title_zh: card.titles["zh-CN"],
      image_path: card.imagePath,
      location_id: card.locationId,
      show_stalls: card.showStalls,
    })),
    p_expected_updated_at: expectedUpdatedAt,
  });
  if (error) {
    const message = (error.message ?? "").toLowerCase();
    if (message.includes("not_authorized")) return apiFail("FORBIDDEN", "You do not have permission to manage Home cards", 403);
    if (message.includes("stale")) return apiFail("CONFLICT", "Home cards changed. Refresh them and try again.", 409);
    if (message.includes("invalid_") || error.code === "23503" || error.code === "23505" || error.code === "22P02") {
      return apiFail("VALIDATION_FAILED", "These Home cards are not valid", 422);
    }
    return apiFail("HOME_CARDS_UNAVAILABLE", "Unable to save Home cards", 503);
  }

  const result = data as { changed: boolean; updatedAt: string | null; removedImagePaths: string[] };
  if (result.changed) {
    const used = new Set(cards.map((card) => card.imagePath).filter(Boolean));
    const unused = [...new Set([...(result.removedImagePaths ?? []), ...discardedImagePaths])].filter((path) => !used.has(path));
    if (unused.length) {
      // The save already happened; a failed delete only leaves an orphan photo, so it is logged, not returned.
      const { error: removeError } = await createServiceClient().storage.from(BUCKET).remove(unused);
      if (removeError) log("warn", "[home-event-cards] photo cleanup failed", { paths: unused, error: removeError.message });
    }
    revalidatePublicCatalogue({ promotions: true });
  }
  return apiOk({ changed: result.changed, updatedAt: result.updatedAt });
}
