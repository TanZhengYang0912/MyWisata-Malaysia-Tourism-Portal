import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  getProductReviewsPage: vi.fn(),
  getProductReviewEligibility: vi.fn(),
  isAffiliated: vi.fn(),
  service: { from: vi.fn() },
}));

vi.mock("@/backend/supabase", () => ({ supabase: {} }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
vi.mock("@/lib/supabase/service", () => ({ createServiceClient: vi.fn(() => mocks.service) }));
vi.mock("@/lib/moderation/clean", () => ({ cleanUserContent: vi.fn() }));
vi.mock("@/lib/auth/vendor-self-interaction", () => ({ isUserAffiliatedWithVendorOrOutlet: mocks.isAffiliated }));
vi.mock("@/backend/domains/catalogue", () => ({
  getProductReviewsPage: mocks.getProductReviewsPage,
  getProductReviewEligibility: mocks.getProductReviewEligibility,
  getPublicReviewAuthorNames: vi.fn(),
}));
vi.mock("@/backend/domains/vendor-reviews", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/backend/domains/vendor-reviews")>()),
  getReviewRatingSummary: vi.fn(async () => ({ rating: 0, total: 0, buckets: [] })),
}));

import { GET, POST } from "../route";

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

describe("customer product review purchase proof", () => {
  const productId = "30000000-0000-4000-8000-000000000001";
  const orderItemId = "40000000-0000-4000-8000-000000000001";
  const context = { params: Promise.resolve({ productId }) };
  const orderItem = { id: orderItemId, vendor_id: "vendor-1", outlet_id: "outlet-1", product_id: productId };
  const userDb = { auth: { getUser: vi.fn() }, from: vi.fn() };
  let purchase: ReturnType<typeof query>;
  let existingReview: unknown;

  function query(data: unknown, error: unknown = null) {
    const builder: Record<string, ReturnType<typeof vi.fn>> = {};
    for (const method of ["select", "eq", "in", "insert"]) builder[method] = vi.fn(() => builder);
    builder.maybeSingle = vi.fn(async () => ({ data, error }));
    builder.single = vi.fn(async () => ({ data: { id: "review-1" }, error: null }));
    return builder;
  }

  const get = () => GET(new Request(`http://localhost/api/products/${productId}/reviews`), context);
  const post = () => POST(new Request(`http://localhost/api/products/${productId}/reviews`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ orderItemId, rating: 5 }),
  }), context);

  beforeEach(() => {
    vi.clearAllMocks();
    purchase = query(orderItem);
    existingReview = null;
    userDb.auth.getUser.mockResolvedValue({ data: { user: { id: "user-1" } } });
    userDb.from.mockImplementation((table: string) => {
      if (table === "order_items") return purchase;
      throw new Error(`Unexpected user table ${table}`);
    });
    mocks.service.from.mockImplementation((table: string) => {
      if (table === "reviews") return query(existingReview);
      throw new Error(`Unexpected service table ${table}`);
    });
    mocks.createClient.mockResolvedValue(userDb);
    mocks.isAffiliated.mockResolvedValue(false);
    mocks.getProductReviewsPage.mockResolvedValue({ items: [], page: 1, pageSize: 5, total: 0, totalPages: 1 });
    mocks.getProductReviewEligibility.mockResolvedValue({ state: "eligible", canReview: true, orderItemId });
  });

  it("reads the viewer's purchase with their own client", async () => {
    const response = await get();

    expect(response.status).toBe(200);
    expect((await response.json()).data.viewer).toEqual({ state: "eligible", canReview: true, orderItemId });
    expect(mocks.getProductReviewEligibility).toHaveBeenCalledWith(productId, "user-1", { outletId: undefined }, userDb, mocks.service);
    expect(purchase.eq).toHaveBeenCalledWith("id", orderItemId);
  });

  it("answers 500 when the viewer's purchase cannot be read", async () => {
    purchase = query(null, { message: "read failed" });
    expect((await get()).status).toBe(500);
  });

  it("accepts a review after proving the purchase with the reviewer's own client", async () => {
    expect((await post()).status).toBe(201);
    expect(purchase.eq.mock.calls).toEqual([["id", orderItemId], ["product_id", productId], ["orders.user_id", "user-1"]]);
    expect(purchase.in).toHaveBeenCalledWith("orders.status", ["paid", "completed"]);
  });

  it.each([
    ["is missing", null, 403],
    ["cannot be read", { message: "read failed" }, 500],
  ])("writes no review when the purchase %s", async (_label, error, status) => {
    purchase = query(null, error);
    expect((await post()).status).toBe(status);
    expect(mocks.service.from).not.toHaveBeenCalled();
  });

  it("finds an earlier review with the service client", async () => {
    existingReview = { id: "review-1" };
    expect((await post()).status).toBe(409);
    expect(mocks.service.from).toHaveBeenCalledWith("reviews");
  });
});
