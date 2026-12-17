import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  exchangeCodeForSession: vi.fn(),
  getUser: vi.fn(),
  getClaims: vi.fn(),
  signOut: vi.fn(),
  from: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    auth: {
      exchangeCodeForSession: mocks.exchangeCodeForSession,
      getUser: mocks.getUser,
      getClaims: mocks.getClaims,
      signOut: mocks.signOut,
    },
    from: mocks.from,
    rpc: mocks.rpc,
  })),
}));

import { GET } from "../route";

describe("GET /auth/callback", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "");
    vi.clearAllMocks();
    mocks.exchangeCodeForSession.mockResolvedValue({ error: null });
    mocks.getUser.mockResolvedValue({ data: { user: { id: "customer-1" } }, error: null });
    mocks.getClaims.mockResolvedValue({ data: { claims: { sub: 'admin-1', aal: 'aal2' } }, error: null });
    mocks.rpc.mockResolvedValue({ data: [{ role_name: "customer" }], error: null });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("uses the configured public site origin behind a reverse proxy", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://mylawatan.my");

    const response = await GET(new Request("https://0.0.0.0:3000/auth/callback?code=oauth-code&next=%2Fcustomer"));

    expect(response.headers.get("location")).toBe("https://mylawatan.my/customer");
  });

  it.each([
    "https://mylawatan.my/unexpected-path",
    "http://mylawatan.my",
    "https://user:password@mylawatan.my",
  ])("rejects an unsafe configured public site origin: %s", async (configuredOrigin) => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", configuredOrigin);

    await expect(GET(new Request("https://0.0.0.0:3000/auth/callback?code=oauth-code")))
      .rejects.toThrow("NEXT_PUBLIC_SITE_URL must be a valid application origin");
  });

  it("sends a customer to the customer home instead of a requested admin page", async () => {
    const response = await GET(new Request("http://localhost/auth/callback?code=oauth-code&next=%2Fadmin%2Fdashboard"));

    expect(response.headers.get("location")).toBe("http://localhost/customer");
    expect(mocks.rpc).toHaveBeenCalledWith("get_my_roles");
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it("uses the current-user role RPC so RLS cannot hide role assignments", async () => {
    await GET(new Request("http://localhost/auth/callback?code=oauth-code&next=%2Fadmin%2Fdashboard"));

    expect(mocks.rpc).toHaveBeenCalledWith("get_my_roles");
  });

  it("resolves an existing email session without requiring an OAuth code", async () => {
    const response = await GET(new Request("http://localhost/auth/callback?next=%2Fadmin%2Fdashboard"));

    expect(response.headers.get("location")).toBe("http://localhost/customer");
    expect(mocks.exchangeCodeForSession).not.toHaveBeenCalled();
  });

  it.each(['admin', 'super_admin', 'approver', 'staff'])("signs %s straight out of the user sign-in", async (role) => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: "admin-1" } }, error: null });
    mocks.rpc.mockResolvedValue({ data: [{ role_name: role }], error: null });

    const response = await GET(new Request("http://localhost/auth/callback?code=oauth-code&next=%2Fadmin%2Fvendors"));

    expect(response.headers.get("location")).toBe("http://localhost/login?error=staff");
    expect(mocks.signOut).toHaveBeenCalledWith({ scope: "local" });
  });

  it("lets staff finish invitation and password-reset links", async () => {
    mocks.rpc.mockResolvedValue({ data: [{ role_name: "admin" }], error: null });
    for (const next of ["%2Fstaff-invitations%2Ftoken", "%2Freset-password"]) {
      const response = await GET(new Request(`http://localhost/auth/callback?next=${next}`));
      expect(response.headers.get("location")).not.toContain("error=staff");
    }
    expect(mocks.signOut).not.toHaveBeenCalled();
  });

  it("keeps staff signed in when the callback runs on the admin address", async () => {
    vi.stubEnv("ADMIN_SITE_URL", "https://ops.mylawatan.example");
    mocks.rpc.mockResolvedValue({ data: [{ role_name: "admin" }], error: null });
    const response = await GET(new Request("https://ops.mylawatan.example/auth/callback", { headers: { host: "ops.mylawatan.example" } }));
    expect(response.headers.get("location")).toBe("https://ops.mylawatan.example/staff-login?next=%2Fadmin%2Fdashboard");
    expect(mocks.signOut).not.toHaveBeenCalled();
  });

  it.each([
    ["vendor invitation", "%2Fvendor-invite%3Frecommendation%3Dinvite-token", "/vendor-invite?recommendation=invite-token"],
    ["outlet-manager invitation", "%2Foutlet-manager-invitations%2Finvite-token", "/outlet-manager-invitations/invite-token"],
    ["staff invitation", "%2Fstaff-invitations%2Finvite-token", "/staff-invitations/invite-token"],
    ["password reset", "%2Freset-password", "/reset-password"],
  ])("keeps a safe role-neutral %s destination", async (_label, next, expected) => {
    const response = await GET(new Request(`http://localhost/auth/callback?code=oauth-code&next=${next}`));

    expect(response.headers.get("location")).toBe(`http://localhost${expected}`);
  });

  it("keeps a roleless invited Staff identity on its invitation and out of Customer pages", async () => {
    mocks.rpc.mockResolvedValue({ data: [], error: null });

    const invitationResponse = await GET(new Request("http://localhost/auth/callback?code=oauth-code&next=%2Fstaff-invitations%2Finvite-token"));
    const unrelatedResponse = await GET(new Request("http://localhost/auth/callback?next=%2Fcustomer"));

    expect(invitationResponse.headers.get("location")).toBe("http://localhost/staff-invitations/invite-token");
    expect(unrelatedResponse.headers.get("location")).toBe("http://localhost/");
  });

  it("returns a roleless account to its outlet invitation after confirmation", async () => {
    mocks.rpc.mockResolvedValue({ data: [], error: null });
    const path = `/outlet-manager-invitations/${"a".repeat(64)}`;
    const response = await GET(new Request(`http://localhost/auth/callback?code=confirmed&next=${encodeURIComponent(path)}`));
    expect(response.headers.get("location")).toBe(`http://localhost${path}`);
    const resumedPath = `${path}?resume=accept`;
    const resumed = await GET(new Request(`http://localhost/auth/callback?code=confirmed&next=${encodeURIComponent(resumedPath)}`));
    expect(resumed.headers.get("location")).toBe(`http://localhost${resumedPath}`);
    const malformed = await GET(new Request(`http://localhost/auth/callback?next=${encodeURIComponent(path + "/other")}`));
    expect(malformed.headers.get("location")).toBe("http://localhost/");
  });

  it("lets a roleless invited Staff identity finish password recovery", async () => {
    mocks.rpc.mockResolvedValue({ data: [], error: null });
    const response = await GET(new Request("http://localhost/auth/callback?code=recovery-code&next=%2Freset-password"));
    expect(response.headers.get("location")).toBe("http://localhost/reset-password");
  });

  it("checks the normalized path before applying the role boundary", async () => {
    const response = await GET(new Request("http://localhost/auth/callback?code=oauth-code&next=%2Fcustomer%2F..%2Fadmin%2Fdashboard"));

    expect(response.headers.get("location")).toBe("http://localhost/customer");
  });

  it("rejects an external next destination and redirects customer to fixed customer home", async () => {
    const response = await GET(new Request("http://localhost/auth/callback?code=oauth-code&next=https%3A%2F%2Fevil.example%2Fsteal"));

    expect(response.headers.get("location")).toBe("http://localhost/customer");
  });

  it("reports an OAuth exchange failure before reading account data", async () => {
    mocks.exchangeCodeForSession.mockResolvedValue({ error: { message: "invalid code" } });

    const response = await GET(new Request("http://localhost/auth/callback?code=bad-code&next=%2Fadmin%2Fdashboard"));

    expect(response.headers.get("location")).toBe("http://localhost/login?error=oauth");
    expect(mocks.getUser).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("reports a missing authenticated session", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null }, error: null });

    const response = await GET(new Request("http://localhost/auth/callback?next=%2Fadmin%2Fdashboard"));

    expect(response.headers.get("location")).toBe("http://localhost/login?error=oauth");
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("falls back to the root router when the role lookup fails", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "database unavailable" } });

    const response = await GET(new Request("http://localhost/auth/callback?code=oauth-code&next=%2Fadmin%2Fdashboard"));

    expect(response.headers.get("location")).toBe("http://localhost/");
  });
});
