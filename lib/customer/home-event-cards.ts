import type { AppLocale } from "@/lib/i18n/locale";
import type { PromotionCampaignPublic } from "@/lib/promotion-campaigns/types";

export const HOME_EVENT_SLOTS = 4;

/** An admin's pick for one Home hero slot (public.home_event_cards), with its optional overrides. */
export type HomeEventCard = {
  slot: number;
  campaignId: string;
  titles: Record<AppLocale, string | null>;
  imagePath: string | null;
  imageUrl: string | null;
  locationId: string | null;
  showStalls: boolean;
};

export type HomeEventCardRow = {
  slot: number;
  campaign_id: string;
  title_en: string | null;
  title_ms: string | null;
  title_zh: string | null;
  image_path: string | null;
  location_id: string | null;
  show_stalls: boolean;
};

export type FilledHomeSlot<C> = { slot: number; campaign: C; card: HomeEventCard | null };
export type FilledHomeEvent = FilledHomeSlot<PromotionCampaignPublic>;

/** Public URL of an event-posters object, built like vendorImageUrl (lib/storage/vendor-image.ts). */
export function eventPosterUrl(path: string | null): string | null {
  if (!path) return null;
  return `${process.env.NEXT_PUBLIC_SUPABASE_URL ?? ""}/storage/v1/object/public/event-posters/${path}`;
}

export function homeCardFromRow(row: HomeEventCardRow): HomeEventCard {
  return {
    slot: row.slot,
    campaignId: row.campaign_id,
    titles: { en: row.title_en, ms: row.title_ms, "zh-CN": row.title_zh },
    imagePath: row.image_path,
    imageUrl: eventPosterUrl(row.image_path),
    locationId: row.location_id,
    showStalls: row.show_stalls,
  };
}

/**
 * Home hero slots: a pick keeps its slot while its event is still in `featured` (the Home-eligible list in
 * today's order); every other slot takes the next featured event that is not picked. Fewer eligible events
 * give fewer slots, as before picks existed. Home passes the public events; the admin dialog passes its candidates.
 */
export function fillHomeEventSlots<C extends { id: string }>(
  featured: readonly C[],
  cards: readonly HomeEventCard[],
  slots = HOME_EVENT_SLOTS,
): FilledHomeSlot<C>[] {
  const byId = new Map(featured.map((campaign) => [campaign.id, campaign]));
  const picked = new Map(cards.filter((card) => byId.has(card.campaignId)).map((card) => [card.slot, card]));
  const pickedIds = new Set([...picked.values()].map((card) => card.campaignId));
  const auto = featured.filter((campaign) => !pickedIds.has(campaign.id));
  const filled: FilledHomeSlot<C>[] = [];
  for (let slot = 1; slot <= slots; slot += 1) {
    const card = picked.get(slot);
    if (card) filled.push({ slot, campaign: byId.get(card.campaignId)!, card });
    else if (auto.length) filled.push({ slot, campaign: auto.shift()!, card: null });
  }
  return filled;
}

/** The admin's title for this locale, else their EN title, else null (the event's own translated title is used). */
export function homeCardTitle(card: HomeEventCard | null, locale: AppLocale): string | null {
  return card?.titles[locale] ?? card?.titles.en ?? null;
}
