import { beforeEach, describe, expect, it, vi } from "vitest";

const REGISTRATION_ID = "22222222-2222-4222-8222-222222222222";
const mocks = vi.hoisted(() => ({ rpc: vi.fn(), closed: vi.fn(), eq: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({
  createServiceClient: () => ({ rpc: mocks.rpc, from: () => ({ select: () => ({ eq: mocks.eq, in: mocks.closed }) }) }),
}));

import { GET } from "../availability/route";

describe("event pickup availability", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.rpc.mockResolvedValue({ data: { slots: [], items: [{ id: "item-closed", remaining: 8 }, { id: "item-open", remaining: 5 }] }, error: null });
    mocks.eq.mockReturnValue({ in: mocks.closed });
    mocks.closed.mockResolvedValue({ data: [{ listing_id: "item-closed" }], error: null });
  });

  it("shows nothing left for an item closed on that date, as checkout would refuse it", async () => {
    const response = await GET(new Request(`http://localhost/api/customer/event-reservations/availability?registrationId=${REGISTRATION_ID}&date=2026-10-07`));
    await expect(response.json()).resolves.toMatchObject({ data: { items: [{ id: "item-closed", remaining: 0 }, { id: "item-open", remaining: 5 }] } });
    expect(mocks.eq).toHaveBeenCalledWith("pickup_date", "2026-10-07");
    expect(mocks.closed).toHaveBeenCalledWith("listing_id", ["item-closed", "item-open"]);
  });
});
