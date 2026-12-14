import { beforeEach, describe, expect, it, vi } from "vitest";

const rpcMock = vi.fn();
const getUserMock = vi.fn();
const verifyTurnstileMock = vi.fn();
const rateLimitMock = vi.fn();

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: getUserMock },
    rpc: rpcMock,
  })),
}));

vi.mock("@/lib/security/turnstile", () => ({
  verifyTurnstileChallenge: (...args: unknown[]) => verifyTurnstileMock(...args),
}));

vi.mock("@/lib/rate-limit/sliding-window", () => ({
  reserveSlidingWindowRateLimit: (...args: unknown[]) => rateLimitMock(...args),
}));

import { POST } from "../route";

function buildRequest(body: unknown) {
  return new Request("http://localhost:3000/api/customer/vouchers/claim", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /api/customer/vouchers/claim", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getUserMock.mockResolvedValue({ data: { user: { id: "11111111-1111-4111-8111-111111111111" } }, error: null });
    verifyTurnstileMock.mockResolvedValue({ ok: true });
    rateLimitMock.mockResolvedValue(true);
    rpcMock.mockResolvedValue({ data: { id: "claim-1" }, error: null });
  });

  it("accepts seeded non-RFC4122 PostgreSQL UUIDs used by vouchers", async () => {
    const seededUuid = "6b731139-9502-aea1-195a-69577476936b";
    const response = await POST(buildRequest({ voucherId: seededUuid }));
    const payload = await response.json();

    expect(response.status).toBe(201);
    expect(payload.error).toBeNull();
    expect(rpcMock).toHaveBeenCalledWith("claim_voucher", { p_voucher_id: seededUuid });
  });

  it("rejects malformed voucher IDs with 422 VALIDATION_FAILED", async () => {
    const response = await POST(buildRequest({ voucherId: "not-a-uuid" }));
    const payload = await response.json();

    expect(response.status).toBe(422);
    expect(payload.error?.code).toBe("VALIDATION_FAILED");
    expect(rpcMock).not.toHaveBeenCalled();
  });
});
