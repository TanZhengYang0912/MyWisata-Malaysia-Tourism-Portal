import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ createServiceClient: vi.fn(), rpc: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ createServiceClient: mocks.createServiceClient }));

import { GET } from "@/app/api/cron/purge-guest-rate-limits/route";

describe("guest rate limit purge cron", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("CRON_SECRET", "test-cron-secret");
    mocks.createServiceClient.mockReturnValue({ rpc: mocks.rpc });
    mocks.rpc.mockImplementation(async (name: string) => {
      if (name === "purge_expired_guest_carts") {
        return { data: { deleted_subjects: 3, deleted_carts: 2, deleted_items: 5 }, error: null };
      }
      if (name === "purge_expired_trip_checkout_cart_adds") return { data: 4, error: null };
      return { data: 12, error: null };
    });
  });

  it("rejects unauthenticated requests before creating a service client", async () => {
    const response = await GET(new Request("https://example.com/api/cron/purge-guest-rate-limits"));
    expect(response.status).toBe(401);
    expect(mocks.createServiceClient).not.toHaveBeenCalled();
  });

  it("runs bounded rate-limit, guest cart, and 90-day trip checkout receipt purges", async () => {
    const response = await GET(new Request("https://example.com/api/cron/purge-guest-rate-limits", {
      headers: { authorization: "Bearer test-cron-secret" },
    }));
    expect(response.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith("purge_expired_guest_rate_limits", { p_batch_size: 1000 });
    expect(mocks.rpc).toHaveBeenCalledWith("purge_expired_guest_carts", { p_retention_days: 30 });
    expect(mocks.rpc).toHaveBeenCalledWith("purge_expired_trip_checkout_cart_adds", { p_batch_size: 100 });
    await expect(response.json()).resolves.toMatchObject({
      deleted: 12,
      batchLimit: 1000,
      guestCarts: {
        retentionDays: 30,
        batchLimit: 100,
        deletedSubjects: 3,
        deletedCarts: 2,
        deletedItems: 5,
      },
      tripCheckoutCartAdds: { retentionDays: 90, batchLimit: 100, deleted: 4 },
    });
  });

  it("does not return database errors or internal keys", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "private db details" } });
    const response = await GET(new Request("https://example.com/api/cron/purge-guest-rate-limits", {
      headers: { authorization: "Bearer test-cron-secret" },
    }));
    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body).toMatchObject({ error: "purge_unavailable" });
    expect(JSON.stringify(body)).not.toContain("private db details");
    expect(JSON.stringify(body)).not.toContain("key_hash");
  });

  it("rejects an out-of-bounds trip cart receipt cleanup count", async () => {
    mocks.rpc.mockImplementation(async (name: string) => {
      if (name === "purge_expired_guest_carts") {
        return { data: { deleted_subjects: 0 }, error: null };
      }
      if (name === "purge_expired_trip_checkout_cart_adds") return { data: 101, error: null };
      return { data: 0, error: null };
    });

    const response = await GET(new Request("https://example.com/api/cron/purge-guest-rate-limits", {
      headers: { authorization: "Bearer test-cron-secret" },
    }));

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toMatchObject({ error: "purge_unavailable" });
  });
});
