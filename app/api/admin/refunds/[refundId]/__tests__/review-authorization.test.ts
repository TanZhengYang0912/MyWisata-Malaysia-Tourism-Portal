vi.mock("@/lib/auth/staff-assurance", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth/staff-assurance")>()),
  requireStaffAssurance: vi.fn(async () => null),
}));

import { beforeEach, describe, expect, it, vi } from "vitest";

const REFUND_ID = "33333333-3333-4333-8333-333333333333";

const mocks = vi.hoisted(() => ({
  adminGuard: vi.fn(),
  serviceFrom: vi.fn(),
  serviceRpc: vi.fn(),
}));

vi.mock("@/lib/staff-permissions/server", () => ({
  requireStaffPermission: mocks.adminGuard,
}));

vi.mock("@/lib/supabase/service", () => ({
  createServiceClient: vi.fn(() => ({
    from: mocks.serviceFrom,
    rpc: mocks.serviceRpc,
  })),
}));

vi.mock('@/lib/admin/refund-collection', () => ({ findCollectedLines: vi.fn(async () => ({ lines: new Map(), error: null })) }));

import { POST } from "../route";

function pendingRefundLookup() {
  const terminal = Promise.resolve({
    data: { id: REFUND_ID, status: "pending" },
    error: null,
  });
  const builder: Record<string, unknown> = {};
  for (const method of ["select", "eq"]) builder[method] = vi.fn(() => builder);
  builder.maybeSingle = vi.fn(() => terminal);
  return builder;
}

describe("POST /api/admin/refunds/:refundId review authorization mapping", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.adminGuard.mockResolvedValue({
      db: {},
      user: { id: "11111111-1111-4111-8111-111111111111" },
      response: null,
    });
    mocks.serviceFrom.mockReturnValue(pendingRefundLookup());
  });

  it("maps super_admin_required from claim_event_refund_review to 403 FORBIDDEN", async () => {
    mocks.serviceRpc.mockResolvedValueOnce({
      data: null,
      error: { message: "super_admin_required" },
    });

    const response = await POST(
      new Request(`http://localhost/api/admin/refunds/${REFUND_ID}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "approve", note: "Checking review" }),
      }),
      { params: Promise.resolve({ refundId: REFUND_ID }) },
    );

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "FORBIDDEN" },
    });
  });

  it("maps super_admin_required from reject_order_refund_review to 403 FORBIDDEN", async () => {
    mocks.serviceRpc.mockResolvedValueOnce({
      data: null,
      error: { message: "super_admin_required" },
    });

    const response = await POST(
      new Request(`http://localhost/api/admin/refunds/${REFUND_ID}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "reject", note: "Checking reject" }),
      }),
      { params: Promise.resolve({ refundId: REFUND_ID }) },
    );

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "FORBIDDEN" },
    });
  });

  it("answers 403 SELF_DEALING when the refund belongs to the reviewer", async () => {
    mocks.serviceRpc.mockResolvedValueOnce({ data: null, error: { message: "self_dealing" } });

    const response = await POST(
      new Request(`http://localhost/api/admin/refunds/${REFUND_ID}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "approve", note: "Checking review" }),
      }),
      { params: Promise.resolve({ refundId: REFUND_ID }) },
    );

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "SELF_DEALING", message: "You cannot approve your own refund. Ask another authorised admin to process it." },
    });
    expect(mocks.serviceRpc).toHaveBeenCalledTimes(1);
  });
});
