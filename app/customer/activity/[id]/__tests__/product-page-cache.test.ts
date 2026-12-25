import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  keys: [] as string[][],
  calls: [] as Array<{ table: string; method: string; args: unknown[] }>,
  rows: {} as Record<string, unknown[]>,
  single: {} as Record<string, unknown>,
}));

vi.mock("next/cache", () => ({
  unstable_cache: (read: (...args: unknown[]) => Promise<unknown>, keyParts: string[]) => {
    state.keys.push(keyParts);
    return read;
  },
}));
vi.mock("@/lib/supabase/service", () => ({
  createServiceClient: () => ({
    from(table: string) {
      const builder: Record<string, unknown> = {};
      for (const method of ["select", "eq", "in", "order", "limit"]) {
        builder[method] = (...args: unknown[]) => { state.calls.push({ table, method, args }); return builder; };
      }
      builder.maybeSingle = async () => ({ data: state.single[table] ?? null, error: null });
      builder.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ data: state.rows[table] ?? [], error: null }).then(resolve);
      return builder;
    },
  }),
}));
vi.mock("@/backend/domains/vendor-reviews", () => ({}));
vi.mock("@/backend/domains/catalogue", () => ({
  getComputedActivity: vi.fn(async () => ({ id: "p1", image: "https://cdn.test/cover.jpg", outletId: "o1", offers: [{ outletId: "o1" }, { outletId: "o2" }], outlet: { vendorId: "v1" } })),
  getOutletChoices: vi.fn(async () => []),
  getProductReviews: vi.fn(async () => []),
}));

const { getCachedPublicProductPage } = await import("@/lib/cache/catalogue-cache");
const PRODUCT_ID = "22222222-2222-4222-8222-222222222222";
const on = (table: string) => state.calls.filter((call) => call.table === table).map((call) => [call.method, ...call.args]);

describe("public product page cache: photos, vendor logo and contacts", () => {
  beforeEach(() => {
    state.calls = [];
    state.rows = {
      media_assets: [{ url: "https://cdn.test/2.jpg" }, { url: "https://cdn.test/cover.jpg" }, { url: "https://cdn.test/3.jpg" }, { url: "https://cdn.test/2.jpg" }],
      outlets: [{ id: "o1", address: "1 Jalan Satu", phone: null }, { id: "o2", address: null, phone: "+60 1" }],
    };
    state.single = { vendors: { logo_url: "vendor-images/logo.png", cover_url: "vendor-images/cover.png" } };
  });

  it("uses a new key, so entries stored without a cover are not served", () => {
    expect(state.keys).toContainEqual(["public-product-page-v3"]);
  });

  it("puts the cover first, then the product's own images in order, without duplicates and at most 20", async () => {
    const page = await getCachedPublicProductPage(PRODUCT_ID, undefined);
    expect(page?.photos).toEqual(["https://cdn.test/cover.jpg", "https://cdn.test/2.jpg", "https://cdn.test/3.jpg"]);
    expect(on("media_assets")).toEqual(expect.arrayContaining([["eq", "product_id", "p1"], ["order", "sort_order"], ["limit", 20]]));
  });

  it("reads contacts only for the product's own active and approved outlets", async () => {
    const page = await getCachedPublicProductPage(PRODUCT_ID, undefined);
    expect(page?.outletContacts).toEqual({ o1: { address: "1 Jalan Satu", phone: null }, o2: { address: null, phone: "+60 1" } });
    expect(on("outlets")).toEqual([["select", "id,address,phone"], ["in", "id", ["o1", "o2"]], ["eq", "status", "active"], ["eq", "review_status", "approved"]]);
  });

  it("takes the logo and the cover from the approved vendor row", async () => {
    const page = await getCachedPublicProductPage(PRODUCT_ID, undefined);
    expect(page?.vendorLogoUrl).toBe("vendor-images/logo.png");
    expect(page?.vendorCoverUrl).toBe("vendor-images/cover.png");
    expect(on("vendors")).toEqual([["select", "logo_url,cover_url"], ["eq", "id", "v1"], ["eq", "status", "approved"]]);
  });
});
