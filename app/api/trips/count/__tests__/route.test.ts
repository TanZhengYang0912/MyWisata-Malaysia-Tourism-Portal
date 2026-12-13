import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  getTripCount: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
vi.mock("@/backend/domains/trips", () => ({ getTripCount: mocks.getTripCount }));

const { GET } = await import("../route");

describe("GET /api/trips/count", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.createClient.mockResolvedValue({ kind: "supabase-client" });
    mocks.getTripCount.mockResolvedValue(4);
  });

  it("returns the owned trip count using getTripCount with private no-store headers", async () => {
    const response = await GET();
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(mocks.getTripCount).toHaveBeenCalledWith({ kind: "supabase-client" });
    expect(body).toEqual({ count: 4 });
    expect(response.headers.get("cache-control")).toContain("private");
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
  });

  it("returns 401 on missing authentication", async () => {
    mocks.getTripCount.mockRejectedValueOnce(new Error("Authentication required"));

    const response = await GET();

    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toContain("private");
    expect(response.headers.get("cache-control")).toContain("no-store");
  });

  it("returns 503 on database errors without leaking internals", async () => {
    mocks.getTripCount.mockRejectedValueOnce(new Error("relation public.trips timed out"));

    const response = await GET();
    const text = await response.text();

    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toContain("private");
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(text).not.toContain("public.trips");
  });
});
