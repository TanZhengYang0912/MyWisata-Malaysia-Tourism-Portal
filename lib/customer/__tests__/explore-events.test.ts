import { describe, expect, it } from "vitest";
import { filterExploreEvents, listEventStops, matchExploreVendors, nextDateRange, parseExploreDateRange } from "@/lib/customer/explore-events";
import type { PromotionCampaignPublic, PromotionCampaignPublicLocation } from "@/lib/promotion-campaigns/types";

// Real data on 2026-12-13 (plan Appendix A).
const TODAY = "2026-12-13";
const stop = (id: string, name: string, address: string | null, startsOn: string, endsOn: string): PromotionCampaignPublicLocation => ({
  id, name, address, lat: null, lng: null, startsOn, endsOn, opensAt: "10:00", closesAt: "22:00",
});
const product = (name: string, price: number) => ({ id: name, name, kind: "product" as const, price, imageUrl: null });
const fiesta: PromotionCampaignPublic = {
  id: "c-fiesta", slug: "demo-popup-fiesta", title: "Pop-up Fiesta", summary: "", description: "", posterUrl: null, operatingHours: null,
  startsAt: "2026-10-03T00:00:00+08:00", endsAt: "2026-12-31T23:59:59+08:00", visibility: "live",
  locations: [
    stop("bangsar", "Bangsar Night Market", "Bangsar, Kuala Lumpur", "2026-10-03", "2026-10-08"),
    stop("cma", "Central Market Annexe", "Jalan Hang Kasturi, Kuala Lumpur", "2026-10-10", "2026-12-31"),
    stop("esplanade", "Penang Esplanade", "George Town, Penang", "2026-11-14", "2026-11-16"),
    stop("ipoh", "Ipoh Old Town", "Ipoh, Perak", "2026-11-28", "2026-11-30"),
    stop("tebrau", "Johor Bahru Tebrau", "Johor Bahru, Johor", "2026-12-12", "2026-12-14"),
  ],
  vendors: [
    { vendorId: "v-hiap", vendorName: "Hiap Joo Bakery", vendorLogoUrl: null, vendorKind: "shop", stalls: [{ registrationId: "r1", locationId: "cma", stallNumber: "A1", stallDescription: "", stallPosterUrl: "", products: [product("Original Banana Cake", 15), product("Chocolate Marble Cake", 16)] }] },
    { vendorId: "v-tea", vendorName: "Cameron Valley Tea Shop", vendorLogoUrl: null, vendorKind: "shop", stalls: [] },
  ],
};
const heritage: PromotionCampaignPublic = {
  ...fiesta, id: "c-heritage", slug: "heritage-walk-kl", title: "Heritage Walk KL",
  startsAt: "2026-09-25T00:00:00+08:00", endsAt: "2027-03-13T23:59:59+08:00",
  locations: [stop("main", "Main location", null, "2026-09-25", "2027-03-13")],
  vendors: [{ vendorId: "v-hameediyah", vendorName: "Hameediyah Restaurant", vendorLogoUrl: null, vendorKind: "shop", stalls: [] }],
};
const ended: PromotionCampaignPublic = { ...fiesta, id: "c-ended", slug: "ended", title: "Ended Fair", locations: [stop("old", "Old Fair", "Ipoh, Perak", "2026-11-01", "2026-11-05")], vendors: [] };
const campaigns = [heritage, fiesta, ended];
const titles = (list: PromotionCampaignPublic[]) => list.map((campaign) => campaign.title);

describe("nextDateRange", () => {
  it("follows the tap rules", () => {
    let range = nextDateRange(null, "2026-12-15");
    expect(range).toEqual({ from: "2026-12-15", to: "2026-12-15" });
    range = nextDateRange(range, "2026-12-19");
    expect(range).toEqual({ from: "2026-12-15", to: "2026-12-19" });
    range = nextDateRange(range, "2026-12-15");
    expect(range).toEqual({ from: "2026-12-19", to: "2026-12-19" });
    expect(nextDateRange(range, "2026-12-19")).toBeNull();
    expect(nextDateRange({ from: "2026-12-16", to: "2026-12-19" }, "2026-12-28")).toEqual({ from: "2026-12-16", to: "2026-12-28" });
    expect(nextDateRange({ from: "2026-12-16", to: "2026-12-28" }, "2026-12-17")).toEqual({ from: "2026-12-17", to: "2026-12-28" });
    expect(nextDateRange({ from: "2026-12-15", to: "2026-12-19" }, "2026-12-10")).toEqual({ from: "2026-12-10", to: "2026-12-19" });
    expect(nextDateRange({ from: "2026-12-14", to: "2026-12-18" }, "2026-12-16")).toEqual({ from: "2026-12-16", to: "2026-12-18" });
  });
});

describe("filterExploreEvents", () => {
  const all = { today: TODAY, q: "", state: null, range: null };
  it("drops ended campaigns and orders by first stop start", () => {
    expect(titles(filterExploreEvents(campaigns, all))).toEqual(["Heritage Walk KL", "Pop-up Fiesta"]);
  });
  it("matches a stall product or a vendor name", () => {
    expect(titles(filterExploreEvents(campaigns, { ...all, q: "banana" }))).toEqual(["Pop-up Fiesta"]);
    expect(titles(filterExploreEvents(campaigns, { ...all, q: "hiap" }))).toEqual(["Pop-up Fiesta"]);
  });
  it("filters by the state of a current stop and drops events with no resolvable state", () => {
    expect(titles(filterExploreEvents(campaigns, { ...all, state: "Johor" }))).toEqual(["Pop-up Fiesta"]);
    expect(titles(filterExploreEvents(campaigns, { ...all, state: "Penang" }))).toEqual([]);
    expect(titles(filterExploreEvents(campaigns, { ...all, state: "All Malaysia" }))).toEqual(["Heritage Walk KL", "Pop-up Fiesta"]);
  });
  it("keeps events that run within the date range", () => {
    expect(titles(filterExploreEvents(campaigns, { ...all, range: { from: "2027-01-05", to: "2027-01-10" } }))).toEqual(["Heritage Walk KL"]);
  });
});

describe("listEventStops", () => {
  const ids = (options: Partial<Parameters<typeof listEventStops>[1]> = {}, list = campaigns) => listEventStops(list, { today: TODAY, ...options }).map(({ location }) => location.id);
  it("gives one entry per stop that has not ended, running ones first, then by start date", () => {
    expect(ids()).toEqual(["main", "cma", "tebrau"]);
    const later = { ...heritage, id: "c-later", title: "Later Fair", locations: [stop("b", "B", null, "2027-01-05", "2027-01-06"), stop("a", "A", null, "2026-12-20", "2026-12-21")] };
    expect(ids({}, [later, ...campaigns])).toEqual(["main", "cma", "tebrau", "a", "b"]);
    expect(listEventStops([fiesta], { today: TODAY }).every(({ campaign }) => campaign === fiesta)).toBe(true);
  });
  it("keeps a stop on its last day and drops it the day after", () => {
    expect(ids({ today: "2026-12-14" }, [fiesta])).toEqual(["cma", "tebrau"]);
    expect(ids({ today: "2026-12-15" }, [fiesta])).toEqual(["cma"]);
  });
  it("breaks a tie on the start date by title", () => {
    const twin = { ...heritage, id: "c-twin", title: "A Twin Walk", locations: [{ ...heritage.locations[0], id: "twin" }] };
    expect(ids({}, [heritage, twin])).toEqual(["twin", "main"]);
  });
  it("with a state keeps only the stops in it", () => {
    expect(ids({ state: "Johor" })).toEqual(["tebrau"]);
    expect(ids({ state: "Penang" })).toEqual([]);
    expect(ids({ state: "All Malaysia" })).toEqual(["main", "cma", "tebrau"]);
  });
  it("with a date range keeps only the stops that overlap it", () => {
    expect(ids({ range: { from: "2026-12-14", to: "2026-12-20" } })).toEqual(["main", "cma", "tebrau"]);
    expect(ids({ range: { from: "2026-12-15", to: "2026-12-20" } })).toEqual(["main", "cma"]);
    expect(ids({ range: { from: "2027-01-05", to: "2027-01-10" } })).toEqual(["main"]);
  });
});

describe("matchExploreVendors", () => {
  const directory = [
    { id: "v-ghee", name: "Ghee Hiang", logoUrl: null, outlets: [{ id: "o1", name: "Ghee Hiang Beach Street", city: "George Town", state: "Penang" }] },
    { id: "v-quiet", name: "Quiet Bakery Studio", logoUrl: null, outlets: [] },
  ];
  it("returns nothing for an empty query", () => {
    expect(matchExploreVendors("  ", directory, campaigns, TODAY)).toEqual([]);
  });
  it("adds event vendors with the event they are at", () => {
    const bakery = matchExploreVendors("bakery", directory, campaigns, TODAY);
    expect(bakery.map((vendor) => [vendor.name, vendor.eventTitle])).toEqual([["Hiap Joo Bakery", "Pop-up Fiesta"], ["Quiet Bakery Studio", null]]);
  });
  it("matches directory vendors with no event", () => {
    expect(matchExploreVendors("ghee", directory, campaigns, TODAY).map((vendor) => [vendor.name, vendor.eventTitle])).toEqual([["Ghee Hiang", null]]);
  });
});

describe("parseExploreDateRange", () => {
  it("drops past and malformed dates and swaps reversed ends", () => {
    expect(parseExploreDateRange({ from: "2026-12-15" }, TODAY)).toEqual({ from: "2026-12-15", to: "2026-12-15" });
    expect(parseExploreDateRange({ from: "2026-12-19", to: "2026-12-15" }, TODAY)).toEqual({ from: "2026-12-15", to: "2026-12-19" });
    expect(parseExploreDateRange({ from: "2026-12-01" }, TODAY)).toBeNull();
    expect(parseExploreDateRange({ from: "bad" }, TODAY)).toBeNull();
    expect(parseExploreDateRange({ to: "2026-12-15" }, TODAY)).toBeNull();
  });
});
