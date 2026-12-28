vi.mock("@/lib/auth/staff-assurance", async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/auth/staff-assurance')>()), staffAssurance: vi.fn() }));
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { staffAssurance } from '@/lib/auth/staff-assurance';

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  getClaims: vi.fn(),
  from: vi.fn(),
  rpc: vi.fn(),
  resolveServerCustomerCapabilities: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: mocks.getUser, getClaims: mocks.getClaims },
    from: mocks.from,
    rpc: mocks.rpc,
  })),
}));

vi.mock("@/lib/auth/customer-capabilities.server", () => ({
  resolveServerCustomerCapabilities: mocks.resolveServerCustomerCapabilities,
}));

import { GET } from "../route";

function queryResult(data: unknown) {
  return {
    select: () => ({
      eq: () => ({
        maybeSingle: async () => ({ data, error: null }),
        then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data, error: null }).then(resolve),
      }),
    }),
  };
}

describe("GET /api/auth/me", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(staffAssurance).mockReset().mockResolvedValue({ required: true, verified: true, passwordAuthenticated: true });
    mocks.getClaims.mockResolvedValue({ data: { claims: { sub: 'user-1', aal: 'aal2' } }, error: null });
    mocks.getUser.mockResolvedValue({
      data: {
        user: {
          id: "user-1",
          email: "traveller@example.com",
          email_confirmed_at: "2026-08-01T00:00:00.000Z",
          identities: [],
        },
      },
    });
    mocks.rpc.mockResolvedValue({ data: { roleNames: [], permissionKeys: [], modules: [] }, error: null });
    mocks.from.mockImplementation((table: string) => {
      if (table === "users") {
        return queryResult({
          id: "user-1",
          email: "traveller@example.com",
          full_name: "Traveller",
          avatar_url: null,
          kyc_status: "unverified",
          tier: "phone_verified",
          email_verified_at: "2026-08-01T00:00:00.000Z",
          phone_verified_at: "2026-08-02T00:00:00.000Z",
          profile_completed_at: null,
          status: "active",
        });
      }
      if (table === "user_roles") {
        return queryResult([{
          vendor_id: null,
          outlet_id: null,
          roles: { name: "customer" },
          outlets: null,
        }]);
      }
      if (table === "outlet_managers") return queryResult([]);
      if (table === "preference_survey_responses") return queryResult({ interests: [] });
      throw new Error(`unexpected table ${table}`);
    });
    mocks.resolveServerCustomerCapabilities.mockResolvedValue({
      "recommendation.submit": {
        capability: "recommendation.submit",
        allowed: true,
        blockerCode: null,
        qualificationPaths: [],
        entitlementGeneration: 17,
        source: "policy",
        currentTier: null,
        requiredTier: null,
        nextAction: "none",
      },
      "commerce.checkout": {
        capability: "commerce.checkout",
        allowed: false,
        blockerCode: "PHONE_VERIFICATION_REQUIRED",
        qualificationPaths: [{ type: "phone", href: "/customer/phone" }],
        entitlementGeneration: 17,
        source: "hard_guard",
        currentTier: null,
        requiredTier: null,
        nextAction: "verify_phone",
      },
    });
  });

  afterEach(() => vi.unstubAllEnvs());

  it('loads local staff before Passkey migrations without claiming Passkey verification', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('MYWISATA_DEMO_TOOLS', 'true');
    vi.stubEnv('MYWISATA_LOCAL_LEGACY_STAFF_AUTH', 'true');
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'http://localhost:3000');
    mocks.getClaims.mockResolvedValue({ data: { claims: { sub: 'user-1', aal: 'aal1' } }, error: null });
    const actual = await vi.importActual<typeof import('@/lib/auth/staff-assurance')>('@/lib/auth/staff-assurance');
    vi.mocked(staffAssurance).mockImplementationOnce(actual.staffAssurance);
    const originalFrom = mocks.from.getMockImplementation()!;
    mocks.from.mockImplementation((table: string) => table === 'user_roles'
      ? queryResult([{ vendor_id: null, outlet_id: null, roles: { name: 'super_admin' }, outlets: null }])
      : originalFrom(table));
    mocks.rpc.mockImplementation(async (name: string) => name === 'staff_passkey_status'
      ? { data: null, error: { code: 'PGRST202', message: 'Function not found' } }
      : { data: { roleNames: [], permissionKeys: [], modules: [] }, error: null });
    const response = await GET();
    expect(response.status).toBe(200);
    expect((await response.json()).user).toMatchObject({ staffVerified: false, staffPasskeyRequired: false, staffMfaRequired: true, roles: ['super_admin'] });
    expect(staffAssurance).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalledWith('staff_passkey_status');
  });

  it('still fails closed on missing Passkey schema in production even with the local option', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('MYWISATA_DEMO_TOOLS', 'true');
    vi.stubEnv('MYWISATA_LOCAL_LEGACY_STAFF_AUTH', 'true');
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'http://localhost:3000');
    const originalFrom = mocks.from.getMockImplementation()!;
    mocks.from.mockImplementation((table: string) => table === 'user_roles'
      ? queryResult([{ vendor_id: null, outlet_id: null, roles: { name: 'super_admin' }, outlets: null }])
      : originalFrom(table));
    vi.mocked(staffAssurance).mockRejectedValueOnce(new Error('Function not found'));
    expect((await GET()).status).toBe(503);
  });

  it("derives facts on the server and returns a resolver-authored capability snapshot", async () => {
    const response = await GET();
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.user.verificationFacts).toEqual({
      emailVerified: true,
      phoneVerified: true,
      profileComplete: false,
      kycStatus: "unverified",
      accountStatus: "active",
      roles: ["customer"],
    });
    expect(body.user.capabilities["recommendation.submit"].allowed).toBe(true);
    expect(body.user.capabilities["commerce.checkout"].blockerCode).toBe("PHONE_VERIFICATION_REQUIRED");
    expect(body.user.entitlementGeneration).toBe(17);
    expect(mocks.resolveServerCustomerCapabilities).toHaveBeenCalledWith("user-1");
  });

  it.each([
    ["one closed outlet", [["a", "vendor-1", "closed"]], ["a"], "Outlet a", true],
    ["several outlets, one still open", [["a", "vendor-1", "closed"], ["b", "vendor-1", "active"]], ["a", "b"], null, false],
    ["several outlets, all closed", [["a", "vendor-1", "closed"], ["b", "vendor-1", "closed"]], ["a", "b"], null, true],
    ["an old assignment at another vendor", [["a", "vendor-1", "active"], ["z", "vendor-2", "closed"]], ["a"], "Outlet a", false],
  ])("describes a manager of %s", async (_label, assignments, ids, name, closed) => {
    const originalFrom = mocks.from.getMockImplementation()!;
    mocks.from.mockImplementation((table: string) => {
      if (table === "user_roles") return queryResult([{ vendor_id: "vendor-1", outlet_id: "a", roles: { name: "outlet_manager" }, outlets: null }]);
      if (table === "outlet_managers") return queryResult((assignments as string[][]).map(([id, vendor_id, status]) => ({ outlet_id: id, outlets: { vendor_id, name: `Outlet ${id}`, status } })));
      if (table === "vendors") return queryResult({ name: "Ghee Hiang", kind: "shop", logo_url: null, status: "approved" });
      return originalFrom(table);
    });
    expect((await (await GET()).json()).user).toMatchObject({ activeOutletIds: ids, activeOutletName: name, activeOutletClosed: closed });
  });

  it("returns the active vendor name, kind, and resolved logo URL with vendor workspace details", async () => {
    const originalFrom = mocks.from.getMockImplementation()!;
    mocks.from.mockImplementation((table: string) => {
      if (table === "user_roles") {
        return queryResult([{ vendor_id: "vendor-1", outlet_id: null, roles: { name: "vendor_owner" }, outlets: null }]);
      }
      if (table === "vendors") return queryResult({ name: "Ghee Hiang", kind: "event", logo_url: "https://cdn.example.test/ghee-hiang.png" });
      return originalFrom(table);
    });

    const body = await (await GET()).json();

    expect(body.user).toMatchObject({
      activeVendorId: "vendor-1",
      activeVendorName: "Ghee Hiang",
      activeVendorKind: "event",
      activeVendorLogoUrl: "https://cdn.example.test/ghee-hiang.png",
    });
    expect(mocks.from).toHaveBeenCalledWith("vendors");
  });

  it("returns null activeVendorLogoUrl when vendor logo_url is blank or absent", async () => {
    const originalFrom = mocks.from.getMockImplementation()!;
    mocks.from.mockImplementation((table: string) => {
      if (table === "user_roles") {
        return queryResult([{ vendor_id: "vendor-1", outlet_id: null, roles: { name: "vendor_owner" }, outlets: null }]);
      }
      if (table === "vendors") return queryResult({ name: "Ghee Hiang", kind: "shop", logo_url: "   " });
      return originalFrom(table);
    });

    const body = await (await GET()).json();

    expect(body.user.activeVendorLogoUrl).toBeNull();
  });

  it("fails closed with 503 when the active vendor lookup fails", async () => {
    const originalFrom = mocks.from.getMockImplementation()!;
    mocks.from.mockImplementation((table: string) => {
      if (table === "user_roles") {
        return queryResult([{ vendor_id: "vendor-1", outlet_id: null, roles: { name: "vendor_owner" }, outlets: null }]);
      }
      if (table === "vendors") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: null, error: { message: "connection lost" } }),
            }),
          }),
        };
      }
      return originalFrom(table);
    });

    const response = await GET();

    expect(response.status).toBe(503);
  });

  it("returns self-only Staff role names and effective permissions", async () => {
    mocks.from.mockImplementation((table: string) => {
      if (table === "users") return queryResult({
        id: "user-1", email: "staff@example.com", full_name: "Staff Member", avatar_url: null,
        kyc_status: "unverified", tier: "email_verified", email_verified_at: "2026-08-01T00:00:00.000Z",
        phone_verified_at: null, profile_completed_at: null, status: "active",
      });
      if (table === "user_roles") return queryResult([{ vendor_id: null, outlet_id: null, roles: { name: "staff" }, outlets: null }]);
      if (table === "outlet_managers") return queryResult([]);
      if (table === "preference_survey_responses") return queryResult({ interests: [] });
      throw new Error(`unexpected table ${table}`);
    });
    mocks.rpc.mockResolvedValue({
      data: {
        roleNames: ["KYC Reviewer"],
        permissionKeys: ["admin.kyc.review"],
        modules: [{
          id: "module-1", key: "kyc_review", label: "KYC Review", labelKey: "navigation.KYC Review",
          description: "Review KYC", sectionKey: "governance", sectionLabel: "Governance",
          sectionLabelKey: "navigationSections.governance", sectionSortOrder: 20, href: "/admin/kyc",
          iconKey: "shield", sortOrder: 40, groupKey: null, groupName: null,
          permissionKeys: ["admin.kyc.review"],
        }],
      },
      error: null,
    });

    const body = await (await GET()).json();

    expect(mocks.rpc).toHaveBeenCalledWith("get_my_staff_access");
    expect(body.user.staffRoleNames).toEqual(["KYC Reviewer"]);
    expect(body.user.staffPermissionKeys).toEqual(["admin.kyc.review"]);
    expect(body.user.staffModules).toEqual([expect.objectContaining({ key: "kyc_review", href: "/admin/kyc" })]);
  });

  it("hides menu modules whose permissions the admin does not hold", async () => {
    mocks.from.mockImplementation((table: string) => {
      if (table === "users") return queryResult({
        id: "user-1", email: "admin@example.com", full_name: "Admin", avatar_url: null,
        kyc_status: "unverified", tier: "email_verified", email_verified_at: "2026-08-01T00:00:00.000Z",
        phone_verified_at: null, profile_completed_at: null, status: "active",
      });
      if (table === "user_roles") return queryResult([{ vendor_id: null, outlet_id: null, roles: { name: "admin" }, outlets: null }]);
      if (table === "outlet_managers") return queryResult([]);
      if (table === "preference_survey_responses") return queryResult({ interests: [] });
      throw new Error(`unexpected table ${table}`);
    });
    const staffModule = (key: string, href: string, permissionKeys: string[]) => ({
      id: key, key, label: key, labelKey: null, description: null, sectionKey: "workspace", sectionLabel: "Workspace",
      sectionLabelKey: null, sectionSortOrder: 10, href, iconKey: "shield", sortOrder: 10, groupKey: null, groupName: null, permissionKeys,
    });
    const modules = [
      staffModule("overview", "/admin/dashboard", ["admin.overview.read"]),
      staffModule("kyc_review", "/admin/kyc", ["admin.kyc.review"]),
      staffModule("refunds", "/admin/refunds", ["admin.refunds.manage"]),
    ];
    const visible = async (permissionKeys: string[]) => {
      mocks.rpc.mockResolvedValue({ data: { roleNames: [], permissionKeys, modules }, error: null });
      const body = await (await GET()).json();
      return body.user.staffModules.map((item: { key: string }) => item.key);
    };

    expect(await visible(["admin.kyc.review"])).toEqual(["overview", "kyc_review"]);
    expect(await visible(["admin.kyc.review", "admin.refunds.manage"])).toEqual(["overview", "kyc_review", "refunds"]);
    expect(await visible([])).toEqual(["overview"]);
    // No permission is confirmed before the authenticator code; the menu must not collapse then.
    mocks.getClaims.mockResolvedValue({ data: { claims: { sub: "user-1", aal: "aal1" } }, error: null });
    expect(await visible([])).toEqual(["overview", "kyc_review", "refunds"]);
  });

  it("loads database navigation Modules for a legacy Admin identity", async () => {
    mocks.from.mockImplementation((table: string) => {
      if (table === "users") return queryResult({
        id: "user-1", email: "admin@example.com", full_name: "Admin", avatar_url: null,
        kyc_status: "unverified", tier: "email_verified", email_verified_at: "2026-08-01T00:00:00.000Z",
        phone_verified_at: null, profile_completed_at: null, status: "active",
      });
      if (table === "user_roles") return queryResult([{ vendor_id: null, outlet_id: null, roles: { name: "admin" }, outlets: null }]);
      if (table === "outlet_managers") return queryResult([]);
      if (table === "preference_survey_responses") return queryResult({ interests: [] });
      throw new Error(`unexpected table ${table}`);
    });
    mocks.rpc.mockResolvedValue({ data: { roleNames: [], permissionKeys: ["admin.catalogue.review"], modules: [] }, error: null });

    const body = await (await GET()).json();

    expect(mocks.rpc).toHaveBeenCalledWith("get_my_staff_access");
    expect(body.user.staffPermissionKeys).toEqual(["admin.catalogue.review"]);
    expect(body.user.staffModules).toEqual([]);
  });

  it("keeps a claimed but unaccepted Staff invitation identity roleless", async () => {
    mocks.from.mockImplementation((table: string) => {
      if (table === "users") return queryResult({
        id: "user-1", email: "pending.staff@example.com", full_name: "Pending Staff", avatar_url: null,
        kyc_status: "unverified", tier: "email_verified", email_verified_at: "2026-08-01T00:00:00.000Z",
        phone_verified_at: null, profile_completed_at: null, status: "active",
      });
      if (table === "user_roles" || table === "outlet_managers") return queryResult([]);
      if (table === "preference_survey_responses") return queryResult({ interests: [] });
      throw new Error(`unexpected table ${table}`);
    });

    const response = await GET();

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({ error: "Role assignment pending" });
    expect(mocks.resolveServerCustomerCapabilities).not.toHaveBeenCalled();
  });

  it("uses the public user email fact instead of provider confirmation metadata", async () => {
    mocks.from.mockImplementation((table: string) => {
      if (table === "users") return queryResult({
        id: "user-1", email: "traveller@example.com", full_name: "Traveller", avatar_url: null,
        kyc_status: "unverified", tier: "email_verified", email_verified_at: null,
        phone_verified_at: null, profile_completed_at: null, status: "active",
      });
      if (table === "user_roles") return queryResult([{ vendor_id: null, outlet_id: null, roles: { name: "customer" }, outlets: null }]);
      if (table === "outlet_managers") return queryResult([]);
      if (table === "preference_survey_responses") return queryResult({ interests: [] });
      throw new Error(`unexpected table ${table}`);
    });

    const body = await (await GET()).json();

    expect(body.user.verificationFacts.emailVerified).toBe(false);
  });

  it("does not infer phone or KYC verification from a legacy tier", async () => {
    mocks.from.mockImplementation((table: string) => {
      if (table === "users") return queryResult({
        id: "user-1", email: "traveller@example.com", full_name: "Traveller",
        avatar_url: null, tier: "kyc_verified", kyc_status: "unverified",
        email_verified_at: "2026-08-01T00:00:00.000Z",
        phone_verified_at: null, profile_completed_at: null, status: "active",
      });
      if (table === "user_roles") return queryResult([{ vendor_id: null, outlet_id: null, roles: { name: "customer" }, outlets: null }]);
      if (table === "outlet_managers") return queryResult([]);
      if (table === "preference_survey_responses") return queryResult({ interests: [] });
      throw new Error(`unexpected table ${table}`);
    });

    const body = await (await GET()).json();

    expect(body.user.verificationFacts).toMatchObject({
      phoneVerified: false, kycStatus: "unverified", profileComplete: false,
    });
  });

  it("fails closed for an unknown account status", async () => {
    mocks.from.mockImplementation((table: string) => {
      if (table === "users") return queryResult({
        id: "user-1", email: "traveller@example.com", full_name: "Traveller", avatar_url: null,
        kyc_status: "approved", tier: "kyc_verified", email_verified_at: "2026-08-01T00:00:00.000Z",
        phone_verified_at: null, profile_completed_at: null, status: "unexpected",
      });
      if (table === "user_roles") return queryResult([{ vendor_id: null, outlet_id: null, roles: { name: "customer" }, outlets: null }]);
      if (table === "outlet_managers") return queryResult([]);
      if (table === "preference_survey_responses") return queryResult({ interests: [] });
      throw new Error(`unexpected table ${table}`);
    });

    const body = await (await GET()).json();

    expect(body.user.verificationFacts.accountStatus).toBe("suspended");
  });

  it("keeps Email plus approved KYC independent from phone and profile facts", async () => {
    mocks.from.mockImplementation((table: string) => {
      if (table === "users") return queryResult({
        id: "user-1", email: "traveller@example.com", full_name: "Traveller", avatar_url: null,
        kyc_status: "approved", tier: "kyc_verified", email_verified_at: "2026-08-01T00:00:00.000Z",
        phone_verified_at: null, profile_completed_at: null, status: "active",
      });
      if (table === "user_roles") return queryResult([{ vendor_id: null, outlet_id: null, roles: { name: "customer" }, outlets: null }]);
      if (table === "outlet_managers") return queryResult([]);
      if (table === "preference_survey_responses") return queryResult({ interests: [] });
      throw new Error(`unexpected table ${table}`);
    });
    mocks.resolveServerCustomerCapabilities.mockResolvedValue({
      "recommendation.submit": { allowed: true, entitlementGeneration: 19 },
      "commerce.checkout": { allowed: false, blockerCode: "PHONE_VERIFICATION_REQUIRED", entitlementGeneration: 19 },
    });

    const body = await (await GET()).json();

    expect(body.user.verificationFacts).toMatchObject({
      emailVerified: true, phoneVerified: false, profileComplete: false, kycStatus: "approved", accountStatus: "active",
    });
    expect(body.user.capabilities["recommendation.submit"].allowed).toBe(true);
    expect(body.user.capabilities["commerce.checkout"].blockerCode).toBe("PHONE_VERIFICATION_REQUIRED");
  });

  it("fails closed when a stored Profile completion timestamp has incomplete four-section evidence", async () => {
    mocks.from.mockImplementation((table: string) => {
      if (table === "users") return queryResult({
        id: "user-1", email: "traveller@example.com", full_name: "Traveller", avatar_url: null,
        bio: null, city: null, country: "Malaysia", kyc_status: "unverified", tier: "profile_complete",
        email_verified_at: "2026-08-01T00:00:00.000Z", phone_verified_at: null,
        profile_completed_at: "2026-08-02T00:00:00.000Z", status: "active",
      });
      if (table === "user_roles") return queryResult([{ vendor_id: null, outlet_id: null, roles: { name: "customer" }, outlets: null }]);
      if (table === "outlet_managers") return queryResult([]);
      if (table === "preference_survey_responses") return queryResult({ interests: [] });
      throw new Error(`unexpected table ${table}`);
    });

    const body = await (await GET()).json();

    expect(body.user.verificationFacts.profileComplete).toBe(false);
    expect(body.user.profileComplete).toBe(false);
  });
});
