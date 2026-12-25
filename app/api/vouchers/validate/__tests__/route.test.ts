import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ from: vi.fn(), serviceFrom: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ createServiceClient: () => ({ from: mocks.serviceFrom }) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({ auth: { getUser: vi.fn(async () => ({ data: { user: null } })) }, from: mocks.from })),
}));

import { POST } from "../route";

function query(data: unknown) {
  const result = Promise.resolve({ data, error: null });
  const builder: Record<string, unknown> = {};
  for (const method of ["select", "eq", "in", "insert"]) builder[method] = vi.fn(() => builder);
  builder.single = vi.fn(() => result);
  builder.maybeSingle = vi.fn(() => result);
  builder.then = result.then.bind(result);
  return builder;
}

const voucherBase = {
  id: "voucher-a", vendor_id: "vendor-a", outlet_id: null, product_id: null,
  code: "SAVE10", is_active: true, review_status: "approved", vendor_review_status: "approved", redemption_mode: "online",
  valid_from: null, valid_until: "2026-12-31", max_uses: null, uses_count: 0, reserved_uses: 0,
  per_customer_limit: null, min_spend: 0, voucher_type: "percent", discount_value: 10,
};

describe("POST voucher validation", () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.serviceFrom.mockImplementation(() => query([])); });

  it("rejects store-only vouchers from the online cart validator", async () => {
    mocks.from.mockImplementation((table: string) => table === "vouchers"
      ? query({ ...voucherBase, redemption_mode: "in_store" })
      : query([]));

    const response = await POST(new Request("http://localhost/api/vouchers/validate", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: "SAVE10", cartSubtotal: 100, items: [{ productId: "00000000-0000-4000-8000-000000000001", outletId: "00000000-0000-4000-8000-000000000011", quantity: 1, unitPrice: 100 }] }),
    }));

    expect((await response.json()).data).toMatchObject({ valid: false });
  });

  it("calculates a vendor voucher from only that vendor's verified outlet lines", async () => {
    mocks.from.mockImplementation((table: string) => table === "vouchers"
      ? query(voucherBase)
      : table === "products"
        ? query([
          { id: "00000000-0000-4000-8000-000000000001", vendor_id: "vendor-a", outlet_id: "00000000-0000-4000-8000-000000000011", outlet_offers: [] },
          { id: "00000000-0000-4000-8000-000000000002", vendor_id: "vendor-b", outlet_id: "00000000-0000-4000-8000-000000000022", outlet_offers: [] },
        ])
        : table === "outlets"
          ? query([
            { id: "00000000-0000-4000-8000-000000000011", vendor_id: "vendor-a" },
            { id: "00000000-0000-4000-8000-000000000022", vendor_id: "vendor-b" },
          ])
          : query([]));

    const response = await POST(new Request("http://localhost/api/vouchers/validate", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({
        code: "SAVE10", cartSubtotal: 200,
        items: [
          { productId: "00000000-0000-4000-8000-000000000001", outletId: "00000000-0000-4000-8000-000000000011", quantity: 1, unitPrice: 100 },
          { productId: "00000000-0000-4000-8000-000000000002", outletId: "00000000-0000-4000-8000-000000000022", quantity: 1, unitPrice: 100 },
        ],
      }),
    }));

    expect((await response.json()).data).toMatchObject({ valid: true, discountAmount: 10 });
  });

  it("blocks a voucher when cross-channel usage reaches per_customer_limit", async () => {
    const { createClient } = await import("@/lib/supabase/server");
    const rpc = vi.fn(async () => ({ data: 1, error: null }));
    vi.mocked(createClient).mockResolvedValueOnce({
      auth: { getUser: vi.fn(async () => ({ data: { user: { id: "customer-a" } } })) },
      rpc,
      from: (table: string) => table === "vouchers"
        ? query({ ...voucherBase, redemption_mode: "both", per_customer_limit: 1 })
        : table === "products"
          ? query([{ id: "00000000-0000-4000-8000-000000000001", vendor_id: "vendor-a", outlet_id: "00000000-0000-4000-8000-000000000011", outlet_offers: [] }])
          : table === "outlets"
            ? query([{ id: "00000000-0000-4000-8000-000000000011", vendor_id: "vendor-a" }])
            : query([]),
    } as never);

    const response = await POST(new Request("http://localhost/api/vouchers/validate", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({
        code: "SAVE10", cartSubtotal: 100,
        items: [{ productId: "00000000-0000-4000-8000-000000000001", outletId: "00000000-0000-4000-8000-000000000011", quantity: 1, unitPrice: 100 }],
      }),
    }));

    expect(rpc).toHaveBeenCalledWith("get_customer_voucher_usage_count", { p_voucher_id: "voucher-a" });
    expect((await response.json()).data).toMatchObject({ valid: false, reason: expect.stringContaining("per-customer limit"), reasonCode: "customerLimit" });
  });

  describe("after vendor vouchers", () => {
    const check = async (voucher: Record<string, unknown>, vendorDiscount?: number) => {
      mocks.from.mockImplementation((table: string) => table === "vouchers"
        ? query({ ...voucherBase, ...voucher })
        : table === "products"
          ? query([{ id: "00000000-0000-4000-8000-000000000001", vendor_id: "vendor-a", outlet_id: "00000000-0000-4000-8000-000000000011", outlet_offers: [] }])
          : table === "outlets"
            ? query([{ id: "00000000-0000-4000-8000-000000000011", vendor_id: "vendor-a" }])
            : query([]));
      const response = await POST(new Request("http://localhost/api/vouchers/validate", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({
          code: "SAVE10", cartSubtotal: 120, ...(vendorDiscount === undefined ? {} : { vendorDiscount }),
          items: [{ productId: "00000000-0000-4000-8000-000000000001", outletId: "00000000-0000-4000-8000-000000000011", quantity: 1, unitPrice: 120 }],
        }),
      }));
      return (await response.json()).data;
    };
    const platform = { vendor_id: null, platform_cap: 50, min_spend: 100 };

    it("measures a platform voucher on what is left", async () => {
      expect(await check(platform)).toMatchObject({ valid: true, discountAmount: 12 });
      expect(await check(platform, 20)).toMatchObject({ valid: true, discountAmount: 10 });
      expect(await check(platform, 30)).toMatchObject({ valid: false, reasonCode: "minSpend" });
    });

    it("refuses a platform voucher that leaves nothing to pay", async () => {
      expect(await check({ vendor_id: null, platform_cap: 20, voucher_type: "fixed", discount_value: 20, min_spend: 0 }, 100))
        .toMatchObject({ valid: false, reasonCode: "coversOrder" });
    });

    it("leaves a vendor voucher on its own items", async () => {
      expect(await check({ min_spend: 100 }, 30)).toMatchObject({ valid: true, discountAmount: 12 });
    });

    it.each([
      [{ is_active: false }, "unavailable"],
      [{ valid_until: "2020-01-01" }, "expired"],
      [{ max_uses: 1, uses_count: 1 }, "usedUp"],
      [{ max_uses: 1, reserved_uses: 1 }, "usedUp"],
      [{ product_id: "00000000-0000-4000-8000-000000000009" }, "noItems"],
      [{ voucher_type: "bogo", discount_value: 0, buy_quantity: 1, free_quantity: 1 }, "needMore"],
    ])("names the reason %j", async (voucher, reasonCode) => {
      expect(await check(voucher)).toMatchObject({ valid: false, reasonCode });
    });
  });

  it("does not approve a discount if cross-channel usage is unavailable", async () => {
    const { createClient } = await import("@/lib/supabase/server");
    vi.mocked(createClient).mockResolvedValueOnce({
      auth: { getUser: vi.fn(async () => ({ data: { user: { id: "customer-a" } } })) },
      rpc: vi.fn(async () => ({ data: null, error: { message: "offline" } })),
      from: (table: string) => table === "vouchers"
        ? query({ ...voucherBase, per_customer_limit: 1 })
        : table === "products"
          ? query([{ id: "00000000-0000-4000-8000-000000000001", vendor_id: "vendor-a", outlet_id: "00000000-0000-4000-8000-000000000011", outlet_offers: [] }])
          : table === "outlets"
            ? query([{ id: "00000000-0000-4000-8000-000000000011", vendor_id: "vendor-a" }])
            : query([]),
    } as never);

    const response = await POST(new Request("http://localhost/api/vouchers/validate", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({
        code: "SAVE10", cartSubtotal: 100,
        items: [{ productId: "00000000-0000-4000-8000-000000000001", outletId: "00000000-0000-4000-8000-000000000011", quantity: 1, unitPrice: 100 }],
      }),
    }));

    expect(response.status).toBe(503);
  });
});

describe("voucher view events", () => {
  async function viewAsCustomer(recentView: boolean) {
    const { createClient } = await import("@/lib/supabase/server");
    const insert = vi.fn(async () => ({ error: null }));
    const lookup = vi.fn(async () => ({ data: recentView ? [{ id: "event-1" }] : [], error: null }));
    const events: Record<string, unknown> = { insert };
    for (const method of ["select", "eq", "gte"]) events[method] = vi.fn(() => events);
    events.limit = lookup;
    // Customers may not write these rows themselves, so they go through the server client.
    mocks.serviceFrom.mockImplementation((table: string) => { expect(table).toBe("voucher_events"); return events; });
    vi.mocked(createClient).mockResolvedValueOnce({
      auth: { getUser: vi.fn(async () => ({ data: { user: { id: "customer-a" } } })) },
      from: (table: string) => table === "vouchers" ? query({ ...voucherBase, redemption_mode: "in_store" }) : query([]),
    } as never);
    await POST(new Request("http://localhost/api/vouchers/validate", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: "SAVE10", cartSubtotal: 100, intent: "view", items: [{ productId: "00000000-0000-4000-8000-000000000001", outletId: "00000000-0000-4000-8000-000000000011", quantity: 1, unitPrice: 100 }] }),
    }));
    return { insert, lookup, gte: events.gte as ReturnType<typeof vi.fn> };
  }

  it("records the first view of the day", async () => {
    const { insert } = await viewAsCustomer(false);
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ voucher_id: "voucher-a", user_id: "customer-a", event_type: "viewed" }));
  });

  it("skips another view on the same day", async () => {
    const { insert, lookup } = await viewAsCustomer(true);
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(insert).not.toHaveBeenCalled();
  });

  it("looks back to midnight in Malaysia, not a rolling 24 hours", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-06T17:30:00Z")); // 01:30 on 7 Nov in Malaysia
    try {
      const { gte } = await viewAsCustomer(false);
      expect(gte).toHaveBeenCalledWith("created_at", "2026-11-06T16:00:00.000Z");
    } finally {
      vi.useRealTimers();
    }
  });
});
