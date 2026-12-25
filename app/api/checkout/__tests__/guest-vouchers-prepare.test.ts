import { describe, expect, it, vi } from "vitest";

const from = vi.hoisted(() => vi.fn());
vi.mock("@/lib/checkout/subject", () => ({
  resolveCheckoutSubject: async () => ({ ok: true, db: { from }, subject: { kind: "guest", guestSubjectId: "guest-1" } }),
  resolveCheckoutContact: async () => ({ email: "guest@example.com", name: null, phone: null }),
  enforceAuthenticatedCheckoutRateLimit: async () => null,
}));

vi.mock("@/lib/cache/catalogue-cache", () => ({ getCachedActivities: async () => [] }));
vi.mock("@/lib/stripe", () => ({ stripe: {} }));

import { POST } from "../prepare/route";

describe("guest checkout", () => {
  it("refuses vouchers from a guest", async () => {
    const response = await POST(new Request("http://localhost/api/checkout/prepare", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ paymentMethod: "ewallet", paymentProvider: "tng_ewallet_simulator", idempotencyKey: "guest-voucher-key-123456", voucherCodes: ["PLAT"] }),
    }));

    expect(response.status).toBe(403);
    expect((await response.json()).error.code).toBe("GUEST_ACCOUNT_FEATURE_DENIED");
    expect(from).not.toHaveBeenCalled();
  });
});
