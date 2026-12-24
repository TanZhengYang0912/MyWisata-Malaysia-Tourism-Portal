import { describe, expect, it } from "vitest";
import type { PromotionCampaignPublic, PromotionCampaignPublicLocation } from "@/lib/promotion-campaigns/types";
import { nextVendorEvent, vendorEvents } from "@/lib/promotion-campaigns/vendor-events";

const location = (id: string, startsOn: string, endsOn: string): PromotionCampaignPublicLocation => ({
  id, name: `Location ${id}`, address: null, lat: null, lng: null, startsOn, endsOn, opensAt: "10:00", closesAt: "18:00",
});

const product = (id: string, price = 10) => ({ id, name: `Item ${id}`, kind: "product" as const, price, imageUrl: null });

const campaign: PromotionCampaignPublic = {
  id: "c1", slug: "fair", title: "Fair", summary: "", description: "", posterUrl: null, operatingHours: null,
  startsAt: "2026-10-01T00:00:00Z", endsAt: "2026-12-31T00:00:00Z", visibility: "live",
  locations: [location("ended", "2026-09-01", "2026-09-29"), location("late", "2026-11-10", "2026-11-12"), location("soon", "2026-10-05", "2026-10-06")],
  vendors: [
    {
      vendorId: "v1", vendorName: "Vendor", vendorLogoUrl: null, vendorKind: "event",
      stalls: [
        { registrationId: "r-late", locationId: "late", stallNumber: "B2", stallDescription: "", stallPosterUrl: "", products: [product("a"), product("b", 0)] },
        { registrationId: "r-ended", locationId: "ended", stallNumber: "A0", stallDescription: "", stallPosterUrl: "", products: [product("old")] },
        { registrationId: "r-soon", locationId: "soon", stallNumber: "A1", stallDescription: "", stallPosterUrl: "", products: [product("c")] },
      ],
    },
    { vendorId: "v2", vendorName: "Other", vendorLogoUrl: null, vendorKind: "shop", stalls: [] },
  ],
};

describe("next vendor event", () => {
  it("finds the soonest upcoming location, or none for a vendor without one", () => {
    expect(nextVendorEvent([campaign], "v1", "2026-09-30")?.location.id).toBe("soon");
    expect(nextVendorEvent([campaign], "v2", "2026-09-30")).toBeNull();
    expect(nextVendorEvent([campaign], "missing", "2026-09-30")).toBeNull();
  });
});

describe("vendor events", () => {
  const stall = (registrationId: string, locationId: string, products: ReturnType<typeof product>[] = []) => ({ registrationId, locationId, stallNumber: registrationId, stallDescription: "", stallPosterUrl: "", products });
  const event = (id: string, locations: PromotionCampaignPublicLocation[], stalls: ReturnType<typeof stall>[]): PromotionCampaignPublic => ({
    ...campaign, id, slug: id, title: `Event ${id}`, posterUrl: `https://img.test/${id}.jpg`, locations, vendors: [{ ...campaign.vendors[0], stalls }],
  });

  it("keeps the event with its stops in date order, and drops the ended location", () => {
    const [fair] = vendorEvents([campaign], "v1", "2026-09-30");
    expect(fair).toMatchObject({ id: "c1", slug: "fair", title: "Fair", posterUrl: null });
    expect(fair.stops.map((stop) => [stop.location.id, stop.stallNumber, stop.registrationId, stop.products.map((item) => item.id)])).toEqual([
      ["soon", "A1", "r-soon", ["c"]],
      ["late", "B2", "r-late", ["a", "b"]],
    ]);
  });

  it("keeps a location on its last day and drops an event left without one", () => {
    expect(vendorEvents([campaign], "v1", "2026-11-12")[0].stops.map((stop) => stop.location.id)).toEqual(["late"]);
    expect(vendorEvents([campaign], "v1", "2026-11-13")).toEqual([]);
    expect(vendorEvents([campaign], "v2", "2026-09-30")).toEqual([]);
    expect(vendorEvents([campaign], "missing", "2026-09-30")).toEqual([]);
  });

  it("keeps a stall that has no products", () => {
    const bare = event("bare", [location("soon", "2026-10-05", "2026-10-06")], [stall("r1", "soon")]);
    expect(vendorEvents([bare], "v1", "2026-10-01")[0].stops).toMatchObject([{ registrationId: "r1", products: [] }]);
  });

  it("sorts stops by start date then name, and events by their first stop", () => {
    const places = [location("z", "2026-10-05", "2026-10-06"), location("a", "2026-10-05", "2026-10-06"), location("early", "2026-10-02", "2026-10-03")];
    const later = event("later", places, [stall("1", "z"), stall("2", "a")]);
    const sooner = event("sooner", places, [stall("3", "z"), stall("4", "early")]);
    const result = vendorEvents([later, sooner], "v1", "2026-10-01");
    expect(result.map((entry) => entry.id)).toEqual(["sooner", "later"]);
    expect(result[1].stops.map((stop) => stop.location.id)).toEqual(["a", "z"]);
  });
});
