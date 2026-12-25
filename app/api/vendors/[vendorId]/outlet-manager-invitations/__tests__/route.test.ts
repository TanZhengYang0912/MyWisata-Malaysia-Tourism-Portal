import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";

const mocks = vi.hoisted(() => ({ authorize: vi.fn(), rpc: vi.fn(), send: vi.fn() }));
vi.mock("@/lib/vendor-authorization", () => ({ authorizeVendor: mocks.authorize }));
vi.mock("@/lib/email/locale", () => ({ recipientEmailLocale: async () => "zh-CN" }));
vi.mock("@/lib/email/sender", () => ({ sendOutletManagerInvitationEmail: mocks.send }));
import { POST } from "../route";

const vendorId = "a15632fb-f115-4307-a4f2-b9860eeca950";
const outletId = "cb580f34-1cbd-4455-80b0-4b745207668b";
const id = "b6325f17-2bb2-4bb0-8cb3-cb12c0bdef01";
const expiresAt = "2027-01-01T00:00:00.000Z";
const issue = (replaceInvitationId?: string) => POST(new Request("https://request.example/api", {
  method: "POST",
  body: JSON.stringify({ outletId, email: "Manager@example.test ", replaceInvitationId }),
}), { params: Promise.resolve({ vendorId }) });

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://invitations.example");
  const users = { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { email: "owner@example.test" }, error: null }) }) }) };
  mocks.authorize.mockResolvedValue({ ok: true, access: { userId: "owner", serviceDb: { rpc: mocks.rpc, from: () => users } } });
  mocks.rpc.mockResolvedValueOnce({
    data: { outcome: "created", id, expiresAt, outlet: { id: outletId, name: "Central" } }, error: null,
  }).mockResolvedValue({ data: true, error: null });
});
afterEach(() => vi.unstubAllEnvs());

describe("outlet manager invitation delivery", () => {
  it("sends the issued link once from the configured origin and stores only the hash", async () => {
    const response = await issue();
    const { data } = await response.json();
    expect(response.status).toBe(201);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(data).not.toHaveProperty("existingAccount");
    expect(data.emailDeliveryStatus).toBe("sent");
    expect(data.inviteUrl).toMatch(/^https:\/\/invitations\.example\/outlet-manager-invitations\/[0-9a-f]{64}$/);
    const token = data.inviteUrl.split("/").pop();
    const hash = createHash("sha256").update(token).digest("hex");
    expect(mocks.authorize).toHaveBeenCalledWith(vendorId, ["vendor_owner"], { requireApproved: true, includeOutlets: false });
    expect(mocks.rpc).toHaveBeenNthCalledWith(1, "issue_outlet_manager_invitation", expect.objectContaining({
      p_token_hash: hash, p_expected_invitation_id: null, p_email: "manager@example.test",
    }));
    expect(mocks.send).toHaveBeenCalledExactlyOnceWith({
      to: "manager@example.test", outletName: "Central", inviteUrl: data.inviteUrl, expiresAt, locale: "zh-CN",
    });
    expect(mocks.rpc).toHaveBeenNthCalledWith(2, "finish_outlet_manager_invitation_email", {
      p_invitation_id: id, p_token_hash: hash, p_sent: true,
    });
    expect(mocks.send.mock.invocationCallOrder[0]).toBeGreaterThan(mocks.rpc.mock.invocationCallOrder[0]);
    expect(mocks.send.mock.invocationCallOrder[0]).toBeLessThan(mocks.rpc.mock.invocationCallOrder[1]);
  });

  it("refuses the owner's own email, which would turn the owner into an Outlet Manager", async () => {
    mocks.authorize.mockResolvedValue({ ok: true, access: {
      userId: "owner",
      serviceDb: { rpc: mocks.rpc, from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { email: "Manager@Example.test" }, error: null }) }) }) }) },
    } });
    const response = await issue();
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: { code: "OWNER_EMAIL" } });
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("leaves a copyable link when SMTP acknowledgement is uncertain", async () => {
    mocks.send.mockRejectedValueOnce(new Error("provider error"));
    const response = await issue();
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({
      data: { emailDeliveryStatus: "unconfirmed", inviteUrl: expect.any(String) },
    });
    expect(mocks.send).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).toHaveBeenLastCalledWith("finish_outlet_manager_invitation_email", expect.objectContaining({ p_sent: false }));
  });

  it("preserves the copy fallback if delivery finalization rejects", async () => {
    mocks.rpc.mockRejectedValue(new Error("connection lost"));
    const response = await issue();
    expect(await response.json()).toMatchObject({
      data: { emailDeliveryStatus: "unconfirmed", inviteUrl: expect.any(String) },
    });
    expect(mocks.send).toHaveBeenCalledTimes(1);
  });

  it.each(["INVITATION_PENDING", "INVITATION_CHANGED"])("does not send for %s", async (outcome) => {
    mocks.rpc.mockReset().mockResolvedValue({ data: { outcome, id, invitedEmail: "manager@example.test", expiresAt }, error: null });
    expect((await issue(id)).status).toBe(409);
    expect(mocks.rpc).toHaveBeenCalledWith("issue_outlet_manager_invitation", expect.objectContaining({ p_expected_invitation_id: id }));
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it.each(["", "https://invitations.example/path", "http://invitations.example"])("fails before writes for an unsafe origin %s", async (origin) => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", origin);
    expect((await issue()).status).toBe(503);
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });
});
