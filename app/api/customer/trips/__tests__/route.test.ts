import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getTripHubPage: vi.fn() }));

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({ auth: { getUser: vi.fn(async () => ({ data: { user: { id: "owner-1" } }, error: null })) } })),
}));
vi.mock("@/backend/domains/trips", () => ({ getTripHubPage: mocks.getTripHubPage }));

import { GET } from "../route";

describe("GET /api/customer/trips", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getTripHubPage.mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 10, totalPages: 0, defaultTripNameSequence: 2 });
  });

  it("returns a private bounded page and forwards supported filters", async () => {
    const response = await GET(new Request("https://example.test/api/customer/trips?page=2&query=Penang&status=upcoming&from=2026-09-01&to=2026-09-30&sort=oldest"));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("private");
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(body.data).toMatchObject({ page: 1, pageSize: 10, total: 0, defaultTripNameSequence: 2 });
    expect(mocks.getTripHubPage).toHaveBeenCalledWith(expect.anything(), {
      page: 2,
      query: "Penang",
      status: "upcoming",
      from: "2026-09-01",
      to: "2026-09-30",
      sort: "oldest",
    });
  });

  it("rejects invalid, duplicate, and reversed filter parameters", async () => {
    for (const url of [
      "?page=0",
      "?status=staff",
      "?sort=arbitrary",
      "?from=2026-02-30",
      "?page=1&page=2",
      "?from=2026-09-20&to=2026-09-01",
      "?unexpected=1",
    ]) {
      const response = await GET(new Request(`https://example.test/api/customer/trips${url}`));
      expect(response.status, url).toBe(400);
    }
    expect(mocks.getTripHubPage).not.toHaveBeenCalled();
  });

  it("rejects anonymous reads before querying the domain", async () => {
    const { createClient } = await import("@/lib/supabase/server");
    vi.mocked(createClient).mockResolvedValueOnce({
      auth: { getUser: vi.fn(async () => ({ data: { user: null }, error: null })) },
    } as never);

    const response = await GET(new Request("https://example.test/api/customer/trips"));
    expect(response.status).toBe(401);
    expect(mocks.getTripHubPage).not.toHaveBeenCalled();
  });
});
