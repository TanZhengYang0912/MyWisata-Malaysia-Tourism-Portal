import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signEventPickupToken } from "@/lib/events/event-pickup-token";

const VENDOR_ID = "22222222-2222-4222-8222-222222222222";
const LOCATION_ID = "33333333-3333-4333-8333-333333333333";
const ORDER_ID = "11111111-1111-4111-8111-111111111111";
const SECRET = "event-manager-scope-secret";
const PICKUP_DATE = "2026-10-07";

const mocks = vi.hoisted(() => ({ authorizeVendor: vi.fn(), stalls: vi.fn(), rpc: vi.fn(), from: vi.fn() }));
vi.mock("@/lib/vendor-authorization", () => ({ authorizeVendor: mocks.authorizeVendor }));
vi.mock("@/lib/events/event-staff", () => ({ activeEventStaffLocationIds: mocks.stalls }));

import { POST as fulfil } from "../fulfil-event-pickup/route";
import { POST as resolve } from "../resolve/route";

const token = () => signEventPickupToken({ orderId: ORDER_ID, vendorId: VENDOR_ID, locationId: LOCATION_ID, pickupDate: PICKUP_DATE, issuedAt: Date.now() }, SECRET);
const post = (handler: typeof fulfil, body: Record<string, unknown>) => handler(
  new Request("http://localhost/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  { params: Promise.resolve({ vendorId: VENDOR_ID }) },
);
const fulfilBody = () => ({ eventToken: token(), eventLocationId: LOCATION_ID, pickupDate: PICKUP_DATE });

describe("an outlet manager at an event pickup", () => {
  beforeEach(() => {
    vi.stubEnv("EVENT_PICKUP_QR_SECRET", SECRET);
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-07T11:00:00+08:00"));
    vi.clearAllMocks();
    mocks.authorizeVendor.mockResolvedValue({ ok: true, access: { userId: "manager-1", role: "outlet_manager", outletIds: ["o1"], eventLocationIds: [], serviceDb: { rpc: mocks.rpc, from: mocks.from } } });
    mocks.stalls.mockResolvedValue({ locationIds: [], error: null });
    mocks.rpc.mockResolvedValue({ data: { collected: 1 }, error: null });
    // Only the scan route's own vendor lookup may run before the refusal.
    mocks.from.mockReturnValue({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: VENDOR_ID, status: "approved", kind: "event" }, error: null }) }) }) });
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

  it("cannot collect a reservation without being staff of that stall", async () => {
    const response = await post(fulfil, fulfilBody());
    expect(response.status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("cannot open a reservation from its QR without being staff of that stall", async () => {
    const response = await post(resolve, { rawValue: `http://localhost/customer/orders/${ORDER_ID}?event_t=${token()}`, eventLocationId: LOCATION_ID, pickupDate: PICKUP_DATE });
    expect(response.status).toBe(403);
    expect(mocks.from.mock.calls.map(([table]) => table)).toEqual(["vendors"]);
  });

  it("can collect after the owner approved them as staff of that stall", async () => {
    mocks.stalls.mockResolvedValue({ locationIds: [LOCATION_ID], error: null });
    const response = await post(fulfil, fulfilBody());
    expect(response.status).toBe(200);
    expect(mocks.stalls).toHaveBeenCalledWith(expect.anything(), "manager-1", VENDOR_ID);
    expect(mocks.rpc).toHaveBeenCalledWith("fulfil_event_pickup", expect.objectContaining({ p_location_id: LOCATION_ID }));
  });
});
