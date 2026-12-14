import { describe, expect, it } from "vitest";
import { campaignRunsBetween } from "@/lib/promotion-campaigns/locations";

const campaign = { locations: [{ id: "l1", name: "Johor Bahru Tebrau", address: null, lat: null, lng: null, startsOn: "2026-12-12", endsOn: "2026-12-14", opensAt: "10:00", closesAt: "22:00" }] };

describe("campaignRunsBetween", () => {
  it("is true only when a stop overlaps the range", () => {
    expect(campaignRunsBetween(campaign, "2026-12-15", "2026-12-20")).toBe(false);
    expect(campaignRunsBetween(campaign, "2026-12-14", "2026-12-20")).toBe(true);
  });
});
