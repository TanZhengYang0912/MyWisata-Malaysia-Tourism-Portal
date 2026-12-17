import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  serviceRpc: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: mocks.getUser },
  })),
}));

vi.mock("@/lib/supabase/service", () => ({
  createServiceClient: vi.fn(() => ({
    rpc: mocks.serviceRpc,
  })),
}));

import {
  AuditPersistenceError,
  auditAndNotify,
  requireAuditAndNotify,
  requireRecordAudit,
  sendNotification,
} from "@/lib/audit";

describe("lib/audit service-role boundary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("derives actorId from verified auth.getUser() and delegates to record_server_audit_and_notify", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: "actor-1" } }, error: null });
    mocks.serviceRpc.mockResolvedValue({
      data: {
        audit_id: "audit-1",
        notification_ids: ["notif-1"],
        notification_count: 1,
      },
      error: null,
    });

    const result = await auditAndNotify(
      { action: "vendor.profile_updated", entityType: "vendor", entityId: "vendor-1", actorId: "spoofed-actor" },
      [{ userId: "owner-1", type: "vendor_approved", title: "Approved", link: "/vendor/dashboard" }],
    );

    expect(result).toEqual({
      audit_id: "audit-1",
      notification_ids: ["notif-1"],
      notification_count: 1,
    });
    expect(mocks.serviceRpc).toHaveBeenCalledWith(
      "record_server_audit_and_notify",
      expect.objectContaining({
        p_actor_id: "actor-1",
        p_action: "vendor.profile_updated",
        p_entity_type: "vendor",
        p_entity_id: "vendor-1",
      }),
    );
  });

  it("throws AuditPersistenceError in requireAuditAndNotify and requireRecordAudit when RPC fails", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: "actor-1" } }, error: null });
    mocks.serviceRpc.mockResolvedValue({ data: null, error: { message: "db_down" } });

    await expect(
      requireAuditAndNotify({ action: "vendor.profile_updated", entityType: "vendor", entityId: "vendor-1" }),
    ).rejects.toBeInstanceOf(AuditPersistenceError);

    await expect(
      requireRecordAudit({ action: "vendor.approval_email_sent", entityType: "vendor", entityId: "vendor-1" }),
    ).rejects.toBeInstanceOf(AuditPersistenceError);
  });

  it("routes sendNotification through send_server_notification with server actorId", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: "staff-1" } }, error: null });
    mocks.serviceRpc.mockResolvedValue({ data: "notif-1", error: null });

    const id = await sendNotification({
      userId: "owner-1",
      type: "vendor_approved",
      title: "Approved",
      link: "/vendor/dashboard",
      metadata: { vendorName: "Nasi Lemak Co" },
    });

    expect(id).toBe("notif-1");
    expect(mocks.serviceRpc).toHaveBeenCalledWith(
      "send_server_notification",
      expect.objectContaining({
        p_actor_id: "staff-1",
        p_user_id: "owner-1",
        p_type: "vendor_approved",
        p_link: "/vendor/dashboard",
        p_metadata: { vendorName: "Nasi Lemak Co" },
      }),
    );
  });
});
