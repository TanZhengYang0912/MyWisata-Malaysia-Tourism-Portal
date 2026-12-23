import { beforeEach, describe, expect, it, vi } from "vitest";
import { platformVoucherCodeError } from "@/lib/vouchers/platform";
import { GET, POST } from "./route";

const mocks = vi.hoisted(() => ({ guard: vi.fn(), service: vi.fn() }));
vi.mock("@/lib/entitlements/admin-guard", () => ({ requireAccessControlSuperAdmin: mocks.guard }));
vi.mock("@/lib/supabase/service", () => ({ createServiceClient: mocks.service }));
const terms = {
  name: "Visit", code: "visit", voucher_type: "fixed", discount_value: 10, platform_cap: 10,
  min_spend: 30, max_uses: 100, per_customer_limit: 1,
  valid_from: "2030-01-01T00:00:00.000Z", valid_until: "2099-02-01T00:00:00.000Z",
};
const send = (body: unknown) => POST(new Request("https://example.invalid", {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
}));

describe("platform voucher administration", () => {
  it.each([
    ["VOUCHER PLATFORM", "codeSpaces"],
    ["AB", "codeLength"],
    ["A".repeat(33), "codeLength"],
    ["-ABC", "codeFormat"],
    ["A_B", "codeFormat"],
    [" voucher-platform ", ""],
  ])("identifies the code correction for %s", (value, expected) => {
    expect(platformVoucherCodeError(value)).toBe(expected);
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.guard.mockResolvedValue({ user: { id: "actor" }, response: null });
  });

  it("never opens privileged data access for an unauthorized caller", async () => {
    mocks.guard.mockResolvedValue({ response: new Response(null, { status: 403 }) });
    expect((await GET(new Request("https://example.invalid"))).status).toBe(403);
    expect((await send({ action: "create", terms })).status).toBe(403);
    expect(mocks.service).not.toHaveBeenCalled();
  });

  it("creates inactive drafts with an authenticated audit actor", async () => {
    const insert = vi.fn().mockReturnValue({ select: () => ({ maybeSingle: async () => ({ data: { id: "new" } }) }) });
    mocks.service.mockReturnValue({ from: () => ({ insert }) });
    expect((await send({ action: "create", terms })).ok).toBe(true);
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({
      code: "VISIT", vendor_id: null, created_by: "actor", platform_editor: "actor",
      platform_state: "draft", is_active: false, is_claimable: false,
    }));
  });

  it("checks issuer, version and source state before publishing", async () => {
    const chain = { update: vi.fn().mockReturnThis(), is: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
      in: vi.fn().mockReturnThis(), select: vi.fn().mockReturnThis(), maybeSingle: vi.fn().mockResolvedValue({ data: null }) };
    mocks.service.mockReturnValue({ from: () => chain });
    const version = "2030-01-01T00:00:00.000Z";
    expect((await send({ action: "publish", id: "05b0dd37-dd1d-4400-b5cb-84387e56b346", version })).status).toBe(409);
    expect(chain.is).toHaveBeenCalledWith("vendor_id", null);
    expect(chain.eq).toHaveBeenCalledWith("updated_at", version);
    expect(chain.in).toHaveBeenCalledWith("platform_state", ["draft", "paused"]);
  });
});
