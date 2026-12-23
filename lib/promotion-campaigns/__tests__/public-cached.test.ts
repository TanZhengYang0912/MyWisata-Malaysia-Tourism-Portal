import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ cached: vi.fn(), live: vi.fn() }));
vi.mock("@/lib/cache/catalogue-cache", () => ({ getCachedPublicPromotionCampaigns: mocks.cached }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.live }));

import { getCachedPublicPromotionCampaignsResult } from "@/lib/promotion-campaigns/public-cached";
import { resolvePromotionCampaignImages } from "@/lib/promotion-campaigns/images";
import type { PromotionCampaignPublic } from "@/lib/promotion-campaigns/types";

describe("getCachedPublicPromotionCampaignsResult", () => {
  beforeEach(() => vi.resetAllMocks());

  it("returns the shared cached list with resolved images, without a live read", async () => {
    const list = [{
      id: "event-1",
      vendors: [{ vendorId: "vendor-1", stalls: [{ products: [{ id: "item-1", imageUrl: "covers/batik.jpg" }] }] }],
    }] as unknown as PromotionCampaignPublic[];
    mocks.cached.mockResolvedValue(list);

    const result = await getCachedPublicPromotionCampaignsResult();

    expect(result).toEqual({ campaigns: resolvePromotionCampaignImages(list), error: false });
    expect(result.campaigns[0].vendors[0].stalls[0].products[0].imageUrl).not.toBe("covers/batik.jpg");
    expect(mocks.live).not.toHaveBeenCalled();
  });

  it("reports a failed read as an error with no events, so the page still opens", async () => {
    mocks.cached.mockRejectedValue(new Error("database down"));
    await expect(getCachedPublicPromotionCampaignsResult()).resolves.toEqual({ campaigns: [], error: true });
  });

  it("treats an empty answer as no events", async () => {
    mocks.cached.mockResolvedValue(null);
    await expect(getCachedPublicPromotionCampaignsResult()).resolves.toEqual({ campaigns: [], error: false });
  });
});
