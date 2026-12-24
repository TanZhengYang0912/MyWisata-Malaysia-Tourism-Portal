import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ createClient: vi.fn(), getProductReviewsPage: vi.fn() }));

vi.mock("@/backend/supabase", () => ({ supabase: {} }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
vi.mock("@/lib/supabase/service", () => ({ createServiceClient: vi.fn(() => ({})) }));
vi.mock("@/lib/moderation/clean", () => ({ cleanUserContent: vi.fn() }));
vi.mock("@/lib/auth/vendor-self-interaction", () => ({ isUserAffiliatedWithVendorOrOutlet: vi.fn() }));
vi.mock("@/backend/domains/catalogue", () => ({
  getProductReviewsPage: mocks.getProductReviewsPage,
  getProductReviewEligibility: vi.fn(),
  getPublicReviewAuthorNames: vi.fn(),
}));
vi.mock("@/backend/domains/vendor-reviews", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/backend/domains/vendor-reviews")>()),
  getReviewRatingSummary: vi.fn(async () => ({ rating: 0, total: 0, buckets: [] })),
}));

import { GET } from "../route";

const source = readFileSync(
  resolve(process.cwd(), "app/api/products/[productId]/reviews/route.ts"),
  "utf8",
);

describe("customer product review API", () => {
  it("supports authenticated review submission with transaction ownership checks", () => {
    expect(source).toContain("export async function POST");
    expect(source).toContain("auth.getUser()");
    expect(source).toContain("createServiceClient");
    expect(source).toContain("order_item_id");
    expect(source).toContain("already");
  });

  it("validates review input before writing to Supabase", () => {
    expect(source).toContain("productReviewSubmitSchema");
    expect(source).toContain("parseBody");
    expect(source).toContain("CONTENT_REJECTED");
  });

  it("validates rating filters and returns server-side full-scope rating buckets", () => {
    expect(source).toContain('query.get("rating")');
    expect(source).toContain("rating < 1 || rating > 5");
    expect(source).toContain('outletIdParam ? "product_outlet" : "product"');
    expect(source).toContain("ratingBuckets: ratingSummary.buckets");
  });

  it("passes a known sort to the review query and rejects an unknown one before reading", async () => {
    const productId = "30000000-0000-4000-8000-000000000001";
    const get = (query: string) => GET(new Request(`http://localhost/api/products/${productId}/reviews?${query}`), { params: Promise.resolve({ productId }) });
    const db = { auth: { getUser: vi.fn(async () => ({ data: { user: null } })) } };
    mocks.createClient.mockResolvedValue(db);
    mocks.getProductReviewsPage.mockResolvedValue({ items: [], page: 1, pageSize: 5, total: 0, totalPages: 1 });

    const rejected = await get("sort=bad");
    expect(rejected.status).toBe(400);
    expect((await rejected.json()).error.code).toBe("INVALID_QUERY");
    expect(mocks.createClient).not.toHaveBeenCalled();

    expect((await get("sort=highest&rating=4")).status).toBe(200);
    expect(mocks.getProductReviewsPage).toHaveBeenCalledWith(productId, expect.objectContaining({ page: 1, rating: 4, sort: "highest" }), db);
  });
});
