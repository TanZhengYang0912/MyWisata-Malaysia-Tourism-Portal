import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), emit: vi.fn(async () => ({ notificationIds: [], recipientIds: ["owner"] })), enqueueVendorEmail: vi.fn(async () => {}), upsert: vi.fn(async () => ({ error: null })) }));
vi.mock("@/lib/vendor-notifications/emit", () => ({ emitVendorNotification: mocks.emit }));
vi.mock("@/lib/vendor-notifications/email", () => ({ enqueueVendorEmail: mocks.enqueueVendorEmail }));
vi.mock("@/lib/vendor-authorization", () => ({
  authorizeVendor: vi.fn(async () => ({
    ok: true, access: { userId: "owner", serviceDb: { rpc: mocks.rpc, from: (table: string) => {
      const chain = { select: () => chain, eq: () => chain, upsert: mocks.upsert, maybeSingle: async () => ({ data: table === "outlets" ? { name: "Kopi Setapak" } : table === "vendors" ? { name: "Kopi Shop" } : { full_name: "Mei Ling" }, error: null }) };
      return chain;
    } } },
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
    await vi.waitFor(() => expect(mocks.enqueueVendorEmail).toHaveBeenCalled());
    expect(mocks.emit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      audience: "owner",
      body: "Mei Ling is no longer an Outlet Manager of Kopi Setapak.",
    }));
    expect(mocks.upsert).toHaveBeenCalledWith(expect.objectContaining({
      user_id: manager,
      vendor_id: null,
      outlet_id: null,
      audience_role: null,
      category: "account_security",
      link: "/customer",
    }), expect.any(Object));
    expect(mocks.enqueueVendorEmail).toHaveBeenCalledWith(expect.objectContaining({
      userId: manager,
      actionPath: null,
      accountStatus: "manager_removed",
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
