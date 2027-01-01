vi.mock("@/lib/auth/staff-assurance", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth/staff-assurance")>()),
  requireStaffAssurance: vi.fn(async () => null),
}));

import { beforeEach, describe, expect, it, vi } from "vitest";

const REFUND_ID = "33333333-3333-4333-8333-333333333333";
const ACTOR_ID = "11111111-1111-4111-8111-111111111111";

const mocks = vi.hoisted(() => ({
  adminGuard: vi.fn(),
  serviceFrom: vi.fn(),
  serviceRpc: vi.fn(),
  superAdminGuard: vi.fn(),
  processRefund: vi.fn(),
  notifyOrderRefund: vi.fn(),
}));

vi.mock("@/lib/entitlements/admin-guard", () => ({ requireAccessControlSuperAdmin: mocks.superAdminGuard }));
vi.mock("@/lib/refunds/process-refund", () => ({ processRefund: mocks.processRefund }));
vi.mock("@/lib/vendor-notifications/order-refund", () => ({ notifyOrderRefund: mocks.notifyOrderRefund }));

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

function post(body: Record<string, unknown>) {
  return POST(
    new Request(`http://localhost/api/admin/refunds/${REFUND_ID}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ refundId: REFUND_ID }) },
  );
}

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
      user: { id: ACTOR_ID },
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

  it("tells the admin when another admin holds the refund", async () => {
    mocks.serviceRpc.mockResolvedValueOnce({ data: null, error: { message: "refund_review_claimed" } });

    const response = await post({ action: "approve" });

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "REVIEW_CONFLICT", message: "Another admin is handling this refund." },
    });
    expect(mocks.processRefund).not.toHaveBeenCalled();
  });
});

describe("POST /api/admin/refunds/:refundId take_over", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const session = { db: {}, user: { id: ACTOR_ID }, response: null };
    mocks.adminGuard.mockResolvedValue(session);
    mocks.superAdminGuard.mockResolvedValue(session);
    mocks.serviceFrom.mockImplementation(() => pendingRefundLookup());
    mocks.serviceRpc.mockResolvedValue({ data: { refundId: REFUND_ID }, error: null });
  });

  it("returns the Super Admin guard's answer unchanged and calls no RPC", async () => {
    const refusal = Response.json({ error: { code: "FORBIDDEN" } }, { status: 403 });
    mocks.superAdminGuard.mockResolvedValue({ db: {}, user: { id: ACTOR_ID }, response: refusal });

    expect(await post({ action: "take_over", note: "The first admin is away" })).toBe(refusal);
    expect(mocks.serviceRpc).not.toHaveBeenCalled();
  });

  it.each([undefined, "too short", "   123456789   "])("refuses the reason %j and calls no RPC", async (note) => {
    const response = await post({ action: "take_over", note });

    expect(response.status).toBe(422);
    await expect(response.json()).resolves.toMatchObject({ error: { code: "VALIDATION_FAILED" } });
    expect(mocks.serviceRpc).not.toHaveBeenCalled();
  });

  it("moves the claim without refunding or telling the shops", async () => {
    const response = await post({ action: "take_over", note: "  The first admin is away " });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ data: { refundId: REFUND_ID, status: "pending" } });
    expect(mocks.serviceRpc.mock.calls).toEqual([
      ["take_over_refund_review", { p_refund: REFUND_ID, p_actor: ACTOR_ID, p_note: "The first admin is away" }],
    ]);
    expect(mocks.processRefund).not.toHaveBeenCalled();
    expect(mocks.notifyOrderRefund).not.toHaveBeenCalled();
  });

  it.each([
    ["self_dealing", 403, "SELF_DEALING"],
    ["super_admin_required", 403, "FORBIDDEN"],
    ["refund_not_locked", 409, "REVIEW_CONFLICT"],
    ["refund_not_pending", 409, "REVIEW_CONFLICT"],
    ["connection lost", 503, "DB_ERROR"],
  ])("maps the RPC error %s to %i %s", async (message, status, code) => {
    mocks.serviceRpc.mockResolvedValue({ data: null, error: { message } });

    const response = await post({ action: "take_over", note: "The first admin is away" });

    expect(response.status).toBe(status);
    await expect(response.json()).resolves.toMatchObject({ error: { code } });
  });
});
