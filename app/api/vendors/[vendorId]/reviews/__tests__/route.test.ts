import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ createClient: vi.fn(), createServiceClient: vi.fn(), getReviewRatingSummary: vi.fn(), getScopedReviewPage: vi.fn() }));

vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
vi.mock("@/lib/supabase/service", () => ({ createServiceClient: mocks.createServiceClient }));
vi.mock("@/backend/supabase", () => ({ supabase: {} }));
vi.mock("@/backend/domains/vendor-reviews", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/backend/domains/vendor-reviews")>()),
  getReviewRatingSummary: mocks.getReviewRatingSummary,
  getScopedReviewPage: mocks.getScopedReviewPage,
}));

import { GET } from "../route";

const vendorId = "10000000-0000-4000-8000-000000000001";

describe("vendor review list API", () => {
  it("rejects an invalid rating before contacting Supabase", async () => {
    const response = await GET(new Request(`http://localhost/api/vendors/${vendorId}/reviews?rating=6`), { params: Promise.resolve({ vendorId }) });
    expect(response.status).toBe(400);
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it("rejects an unknown sort before contacting Supabase", async () => {
    const response = await GET(new Request(`http://localhost/api/vendors/${vendorId}/reviews?sort=bad`), { params: Promise.resolve({ vendorId }) });
    expect(response.status).toBe(400);
    expect((await response.json()).error.code).toBe("INVALID_QUERY");
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it("rejects unbounded page sizes", async () => {
    const response = await GET(new Request(`http://localhost/api/vendors/${vendorId}/reviews?pageSize=1000`), { params: Promise.resolve({ vendorId }) });
    expect(response.status).toBe(400);
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it("passes the sort to the vendor's reviews", async () => {
    const query = { select: vi.fn(), eq: vi.fn(), maybeSingle: vi.fn().mockResolvedValue({ data: { id: vendorId }, error: null }) };
    query.select.mockReturnValue(query);
    query.eq.mockReturnValue(query);
    const db = { from: vi.fn(() => query) };
    mocks.createClient.mockResolvedValue(db);
    mocks.getScopedReviewPage.mockResolvedValue({ items: [], page: 1, pageSize: 6, total: 0, totalPages: 1 });
    mocks.getReviewRatingSummary.mockResolvedValue({ rating: 0, total: 0, buckets: [] });

    const response = await GET(new Request(`http://localhost/api/vendors/${vendorId}/reviews?sort=highest`), { params: Promise.resolve({ vendorId }) });

    expect(response.status).toBe(200);
    expect(mocks.getScopedReviewPage).toHaveBeenLastCalledWith("vendor", vendorId, expect.objectContaining({ page: 1, sort: "highest" }), db);
  });
});
