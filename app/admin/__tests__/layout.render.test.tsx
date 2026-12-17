import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Role } from "@/backend/core/types";

const mocks = vi.hoisted(() => ({
  role: "approver" as Role,
  staffVerified: true,
  staffPasskeyRequired: true,
  staffMfaRequired: false,
  pathname: "/admin/withdrawals",
  replace: vi.fn(),
  staffModules: [] as Array<Record<string, unknown>>,
}));

vi.mock("@/components/providers/auth", () => ({
  useRequireRole: () => ({ currentUser: { id: "staff-test", name: "Test staff", role: mocks.role }, staffModules: mocks.staffModules, staffVerified: mocks.staffVerified, staffPasskeyRequired: mocks.staffPasskeyRequired, staffMfaRequired: mocks.staffMfaRequired, loading: false }),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: mocks.replace }),
  usePathname: () => mocks.pathname,
}));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({}) }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { resolvedLanguage: "en" } }) }));
// Toolbar controls have their own providers; this test exercises the real role-filtered layout.
vi.mock("@/components/layout/vendor-preferences-menu", () => ({ VendorPreferencesMenu: () => null }));

import AdminLayout from "@/app/admin/layout";

function renderLayout() {
  return renderToStaticMarkup(<AdminLayout><p>Protected page content</p></AdminLayout>);
}

function navigationHrefs(markup: string) {
  return [...markup.matchAll(/href="([^"]+)"/g)].map((match) => match[1]).filter(href => !href.startsWith("/auth/staff-verification") && href !== "/admin/help");
}

function moduleFor(href: string, index: number) {
  const key = href.replace(/^\/admin\/?/, "").replaceAll("/", "_") || "overview";
  return {
    id: `module-${index}`, key, label: key, labelKey: null, description: null,
    sectionKey: "dynamic", sectionLabel: "Dynamic", sectionLabelKey: null, sectionSortOrder: 10,
    href, iconKey: "activity", sortOrder: index, groupKey: null, groupName: null, permissionKeys: [],
  };
}

const SUPER_ADMIN_HREFS = [
  "/admin/dashboard", "/admin/vendors", "/admin/catalogue", "/admin/sponsored-placements", "/admin/kyc", "/admin/recommendations",
  "/admin/withdrawals", "/admin/refunds", "/admin/wallet/settings", "/admin/wallet/approvers", "/admin/reports/payouts", "/admin/reports/reconciliation",
  "/admin/support", "/admin/chat-reports", "/admin/affiliate", "/admin/chatbot",
  "/admin/users", "/admin/access-control", "/admin/ai-assistant", "/admin/staff-conduct", "/admin/moderation-words",
];
const ADMIN_HREFS = [
  "/admin/dashboard", "/admin/vendors", "/admin/catalogue", "/admin/sponsored-placements", "/admin/kyc", "/admin/recommendations",
  "/admin/refunds", "/admin/support", "/admin/chat-reports", "/admin/affiliate", "/admin/chatbot",
];

describe("admin navigation role rendering", () => {
  beforeEach(() => {
    mocks.staffVerified = true;
    mocks.staffPasskeyRequired = true;
    mocks.staffMfaRequired = false;
    mocks.role = "approver";
    mocks.pathname = "/admin/withdrawals";
    mocks.staffModules = [moduleFor("/admin/withdrawals", 0)];
  });

  it("wraps the admin area in the shared vendor portal look", () => {
    const markup = renderLayout();
    expect(markup).toContain('class="vendor-portal flex h-screen overflow-hidden bg-sidebar"');
    expect(markup).toContain('data-vp-shell="admin"');
    expect(markup).toContain('data-vp-material="solid"');
    expect(markup).toContain('data-vendor-canvas="true"');
    expect(markup).toContain('data-vendor-topbar="true"');
    expect(markup).toContain('class="vp-route-enter min-w-0"');
  });

  it("withholds page content until staff verification completes", () => {
    mocks.staffVerified = false;
    expect(renderLayout()).not.toContain("Protected page content");
  });

  it('renders legacy local staff access without showing unavailable Passkey management', () => {
    mocks.staffVerified = false;
    mocks.staffPasskeyRequired = false;
    expect(renderLayout()).toContain('Protected page content');
    expect(renderLayout()).not.toContain('/auth/staff-verification');
  });

  it('does not mount business pages before native MFA even in local compatibility mode', () => {
    mocks.staffPasskeyRequired = false;
    mocks.staffMfaRequired = true;
    expect(renderLayout()).not.toContain('Protected page content');
  });

  it("links every staff role to the staff help page and mounts it outside their menu", () => {
    mocks.pathname = "/admin/help";
    const markup = renderLayout();
    expect(markup).toContain('href="/admin/help"');
    expect(markup).toContain("Protected page content");
  });

  it("mounts an individual staff help guide outside the staff member's menu", () => {
    mocks.pathname = "/admin/help/event-campaigns";
    expect(renderLayout()).toContain("Protected page content");
  });

  it("shows only Withdrawals to wallet approvers", () => {
    const markup = renderLayout();
    expect(navigationHrefs(markup)).toEqual(["/admin/withdrawals"]);
    expect(markup).toContain("Protected page content");
  });

  it.each(["/admin/dashboard", "/admin/vendors", "/admin/catalogue", "/admin/support", "/admin/refunds", "/admin/wallet/settings", "/admin/withdrawals-extra"])("does not mount unrelated approver page content at %s", (path) => {
    mocks.pathname = path;
    expect(renderLayout()).not.toContain("Protected page content");
  });

  it("keeps withdrawal detail pages accessible", () => {
    mocks.pathname = "/admin/withdrawals/request-id";
    expect(renderLayout()).toContain("Protected page content");
  });

  it("preserves all 21 Super Admin navigation entries", () => {
    mocks.role = "super_admin";
    mocks.pathname = "/admin/dashboard";
    mocks.staffModules = SUPER_ADMIN_HREFS.map(moduleFor);
    expect(navigationHrefs(renderLayout())).toEqual(SUPER_ADMIN_HREFS);
  });

  it("collapses Hubs in the sidebar while preserving direct route access to every member module and auto-expanding System on /admin/users", () => {
    mocks.role = "super_admin";
    mocks.staffModules = [
      { ...moduleFor("/admin/dashboard", 10), key: "overview", sectionKey: "workspace", sectionLabel: "Workspace", sectionSortOrder: 10 },
      { ...moduleFor("/admin/promotion-campaigns", 10), key: "promotion_campaigns", sectionKey: "campaigns", sectionLabel: "Campaigns & Ads", sectionSortOrder: 30 },
      { ...moduleFor("/admin/event-registrations", 20), key: "campaign_registrations", sectionKey: "campaigns", sectionLabel: "Campaigns & Ads", sectionSortOrder: 30 },
      { ...moduleFor("/admin/users", 10), key: "user_management", sectionKey: "system", sectionLabel: "System", sectionSortOrder: 60 },
      { ...moduleFor("/admin/ai-assistant", 50), key: "ai_assistant", sectionKey: "system", sectionLabel: "System", sectionSortOrder: 60 },
    ];

    mocks.pathname = "/admin/event-registrations";
    const onStallsMarkup = renderLayout();
    expect(onStallsMarkup).toContain("Protected page content");
    expect(onStallsMarkup).not.toContain("/admin/users");
    expect(onStallsMarkup).toContain('href="/admin/ai-assistant"');

    mocks.pathname = "/admin/users";
    const onUsersMarkup = renderLayout();
    expect(onUsersMarkup).toContain("Protected page content");
    expect(onUsersMarkup).toContain("/admin/users");
  });

  it("preserves content admin navigation", () => {
    mocks.role = "admin";
    mocks.pathname = "/admin/dashboard";
    mocks.staffModules = ADMIN_HREFS.map(moduleFor);
    expect(navigationHrefs(renderLayout())).toEqual(ADMIN_HREFS);
  });

  it("shows Staff only the work areas granted by effective permissions", () => {
    mocks.role = "staff";
    mocks.pathname = "/admin/kyc";
    mocks.staffModules = [moduleFor("/admin/vendors", 0), moduleFor("/admin/kyc", 1)];
    const markup = renderLayout();
    expect(navigationHrefs(markup)).toEqual(["/admin/vendors", "/admin/kyc"]);
    expect(markup).not.toContain("command.searchAdminPlaceholder");
  });

  it("shows Promotion Campaigns only when the dynamic module is granted", () => {
    mocks.role = "staff";
    mocks.pathname = "/admin/promotion-campaigns";
    mocks.staffModules = [moduleFor("/admin/promotion-campaigns", 0)];
    expect(navigationHrefs(renderLayout())).toEqual(["/admin/promotion-campaigns"]);

    mocks.staffModules = [moduleFor("/admin/vendors", 0)];
    expect(renderLayout()).not.toContain("Protected page content");
  });
});
