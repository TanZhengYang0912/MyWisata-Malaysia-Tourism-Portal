import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), emit: vi.fn(async () => {}) }));
vi.mock("@/lib/vendor-notifications/emit", () => ({ emitVendorNotification: mocks.emit }));
vi.mock("@/lib/vendor-authorization", () => ({
  authorizeVendor: vi.fn(async () => ({
    ok: true, access: { userId: "owner", serviceDb: { rpc: mocks.rpc } },
  })),
}));

import { DELETE } from "../route";

const outletId = "cb580f34-1cbd-4455-80b0-4b745207668b";
const manager = "a15632fb-f115-4307-a4f2-b9860eeca950";
const remove = (userId?: string, id = outletId) => DELETE(
  new Request(`http://localhost/api/vendors/v1/outlet-managers/${id}${userId ? `?userId=${userId}` : ""}`, { method: "DELETE" }),
  { params: Promise.resolve({ vendorId: "v1", outletId: id }) },
);

describe("remove outlet manager", () => {
  beforeEach(() => vi.clearAllMocks());

  it("sends the exact outlet and manager to the atomic removal and notifies that manager", async () => {
    mocks.rpc.mockResolvedValue({ data: { outcome: "removed", userId: manager }, error: null });
    expect((await remove(manager)).status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("remove_existing_outlet_manager", {
      p_vendor_id: "v1", p_outlet_id: outletId, p_actor_id: "owner", p_user_id: manager,
    });
    expect(mocks.emit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      recipientOverrides: [{ userId: manager, role: "outlet_manager", outletId }],
    }));
  });

  it.each([["INVALID_OUTLET", 404], ["NOT_FOUND", 404], ["MANAGER_REQUIRED", 409]])(
    "returns %s without notifying anyone", async (outcome, status) => {
      mocks.rpc.mockResolvedValue({ data: { outcome }, error: null });
      expect((await remove()).status).toBe(status);
      expect(mocks.emit).not.toHaveBeenCalled();
    },
  );

  it("rejects invalid outlet or manager ids before the mutation", async () => {
    expect((await remove(undefined, "bad")).status).toBe(404);
    expect((await remove("bad")).status).toBe(404);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
