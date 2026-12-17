import { describe, expect, it } from "vitest";
import { fillHomeEventSlots, homeCardFromRow, homeCardTitle, type HomeEventCard } from "@/lib/customer/home-event-cards";
import type { PromotionCampaignPublic } from "@/lib/promotion-campaigns/types";

const event = (id: string) => ({ id, title: `Event ${id}` }) as PromotionCampaignPublic;
const featured = ["a", "b", "c", "d", "e"].map(event);
const card = (slot: number, campaignId: string, extra: Partial<HomeEventCard> = {}): HomeEventCard => ({
  slot, campaignId, titles: { en: null, ms: null, "zh-CN": null }, imagePath: null, imageUrl: null, locationId: null, showStalls: true, ...extra,
});
const ids = (filled: ReturnType<typeof fillHomeEventSlots>) => filled.map(({ campaign, card: picked }) => `${campaign.id}${picked ? "*" : ""}`);

describe("fillHomeEventSlots", () => {
  it("keeps today's first four with no picks", () => {
    expect(ids(fillHomeEventSlots(featured, []))).toEqual(["a", "b", "c", "d"]);
  });

  it("puts a pick in its slot and auto-fills the rest in order without repeats", () => {
    expect(ids(fillHomeEventSlots(featured, [card(2, "d")]))).toEqual(["a", "d*", "b", "c"]);
    expect(ids(fillHomeEventSlots(featured, [card(1, "e"), card(4, "a")]))).toEqual(["e*", "b", "c", "a*"]);
  });

  it("treats a pick that is no longer eligible as an empty slot", () => {
    expect(ids(fillHomeEventSlots(featured, [card(1, "gone")]))).toEqual(["a", "b", "c", "d"]);
  });

  it("returns fewer tiles when fewer events are eligible", () => {
    const filled = fillHomeEventSlots(featured.slice(0, 2), [card(3, "b")]);
    expect(ids(filled)).toEqual(["a", "b*"]);
    expect(filled.map((entry) => entry.slot)).toEqual([1, 3]);
    expect(fillHomeEventSlots([], [card(1, "a")])).toEqual([]);
  });
});

describe("homeCardTitle", () => {
  it("uses the locale's title, then the EN custom title, then nothing", () => {
    const titled = card(1, "a", { titles: { en: "Night Market", ms: "Pasar Malam", "zh-CN": null } });
    expect(homeCardTitle(titled, "ms")).toBe("Pasar Malam");
    expect(homeCardTitle(titled, "zh-CN")).toBe("Night Market");
    expect(homeCardTitle(card(1, "a"), "en")).toBeNull();
    expect(homeCardTitle(null, "en")).toBeNull();
  });
});

describe("homeCardFromRow", () => {
  it("maps a row and builds the public photo URL", () => {
    const mapped = homeCardFromRow({
      slot: 2, campaign_id: "a", title_en: "T", title_ms: null, title_zh: "标", image_path: "home-cards/x.webp", location_id: null, show_stalls: false,
    });
    expect(mapped).toMatchObject({ slot: 2, campaignId: "a", titles: { en: "T", ms: null, "zh-CN": "标" }, imagePath: "home-cards/x.webp", showStalls: false });
    expect(mapped.imageUrl).toMatch(/\/storage\/v1\/object\/public\/event-posters\/home-cards\/x\.webp$/);
  });
});
