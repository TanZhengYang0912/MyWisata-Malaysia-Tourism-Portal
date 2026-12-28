import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  rpc: vi.fn(),
  requireStaffPermission: vi.fn(),
  auditAndNotify: vi.fn(),
  sendNotification: vi.fn(),
  emitVendorNotification: vi.fn(),
  createServiceClient: vi.fn(),
  revalidate: vi.fn(),
  refunds: vi.fn(),
}));

function db() {
  return { rpc: mocks.rpc, from: mocks.from };
}

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "admin-1" } }, error: null }) },
    ...db(),
  })),
}));
vi.mock("@/lib/staff-permissions/server", () => ({ requireStaffPermission: mocks.requireStaffPermission }));
vi.mock("@/lib/audit", () => ({
  auditAndNotify: mocks.auditAndNotify,
  sendNotification: mocks.sendNotification,
}));
vi.mock("@/lib/supabase/service", () => ({ createServiceClient: mocks.createServiceClient }));
vi.mock("@/lib/vendor-notifications/emit", () => ({ emitVendorNotification: mocks.emitVendorNotification }));

vi.mock("@/lib/cache/revalidate-catalogue", () => ({ revalidatePublicCatalogue: mocks.revalidate }));

vi.mock("@/lib/refunds/process-queued-event-refunds", () => ({ processQueuedEventRefunds: mocks.refunds }));

import { POST } from "../route";

const VENDOR_ID = "11111111-1111-4111-8111-111111111111";
const context = { params: Promise.resolve({ id: VENDOR_ID }) };

function request(body: string = JSON.stringify({ action: "suspend", reason: "Repeated policy violations" })) {
  return new Request(`http://localhost/api/admin/vendors/${VENDOR_ID}/suspend`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
  });
}

describe("POST /api/admin/vendors/:id/suspend", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireStaffPermission.mockResolvedValue({ db: db(), user: { id: "admin-1" }, response: null });
    mocks.from.mockImplementation((table: string) => {
      if (table !== "vendors") throw new Error(`Unexpected table ${table}`);
      return {
        select: () => ({
          eq: () => ({
            single: vi.fn().mockResolvedValue({
              data: { id: VENDOR_ID, owner_id: "owner-1", name: "Rasa Malaysia Kitchen", status: "approved" },
              error: null,
            }),
          }),
        }),
      };
    });
    mocks.rpc.mockResolvedValue({
      data: { vendor_id: VENDOR_ID, previous_status: "approved", status: "suspended", suspended_at_ms: 1798000000000, released_stalls: 0 },
      error: null,
    });
    mocks.auditAndNotify.mockResolvedValue(undefined);
    mocks.sendNotification.mockResolvedValue("notification-1");
    mocks.emitVendorNotification.mockResolvedValue(undefined);
    mocks.createServiceClient.mockReturnValue({});
  });

  it("requires admin.vendor.manage before parsing or mutating", async () => {
    mocks.requireStaffPermission.mockResolvedValue({
      db: db(),
      user: { id: "admin-1" },
      response: Response.json({ data: null, error: { code: "FORBIDDEN" } }, { status: 403 }),
    });

    const response = await POST(request("{invalid-json"), context);

    expect(response.status).toBe(403);
    expect(mocks.requireStaffPermission).toHaveBeenCalledWith("admin.vendor.manage");
    expect(mocks.from).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.createServiceClient).not.toHaveBeenCalled();
  });

  it("uses the permission-enforcing RPC for an allowed suspension", async () => {
    const response = await POST(request(), context);

    expect(response.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith("staff_set_vendor_suspension", {
      p_vendor_id: VENDOR_ID,
      p_action: "suspend",
      p_reason: "Repeated policy violations",
    });
    // A suspended vendor's stalls leave the public event list too.
    expect(mocks.revalidate).toHaveBeenCalledWith({ vendors: true, outlets: true, activities: true, promotions: true });
    expect(mocks.auditAndNotify).not.toHaveBeenCalled();
    // One notice, whose key the five-minute job can build again.
    expect(mocks.sendNotification).not.toHaveBeenCalled();
    expect(mocks.emitVendorNotification).toHaveBeenCalledOnce();
    expect(mocks.emitVendorNotification).toHaveBeenCalledWith(expect.objectContaining({
      eventKey: `vendor:suspend:${VENDOR_ID}:1798000000000`,
      vendorId: VENDOR_ID,
      type: "vendor_suspended",
      body: "Repeated policy violations",
      link: "/vendor/suspension",
      metadata: { vendorName: "Rasa Malaysia Kitchen", status: "suspended" },
    }));
    expect(await response.json()).toMatchObject({ data: { id: VENDOR_ID, status: "suspended" } });
  });

  it.each([undefined, "", "bad", "   bad   "])("refuses a suspension with the reason %j", async (reason) => {
    const response = await POST(request(JSON.stringify({ action: "suspend", reason })), context);

    expect(response.status).toBe(422);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("refunds at once when the suspension removed a stall", async () => {
    mocks.refunds.mockResolvedValue({ error: null });
    mocks.rpc.mockResolvedValue({ data: { status: "suspended", suspended_at_ms: 1, released_stalls: 2 }, error: null });

    const response = await POST(request(), context);

    expect(mocks.refunds).toHaveBeenCalledOnce();
    expect(await response.json()).toMatchObject({ data: { releasedStalls: 2 } });
  });

  it("keeps the suspension when its notice fails, because the job sends it again", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.emitVendorNotification.mockRejectedValue(new Error("mail down"));

    expect((await POST(request(), context)).status).toBe(200);
    expect(mocks.refunds).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it("answers 403 SELF_DEALING without notifying when the vendor belongs to the actor", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: "self_dealing" } });

    const response = await POST(request(), context);

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "SELF_DEALING", message: "You cannot change a vendor you own or manage." },
    });
    expect(mocks.sendNotification).not.toHaveBeenCalled();
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });
});
