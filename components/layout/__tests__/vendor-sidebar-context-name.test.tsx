import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const mockUseAuth = vi.hoisted(() => vi.fn());

vi.mock("@/hooks/use-auth", () => ({ useAuth: mockUseAuth }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({}) }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("@/components/layout/portal-sidebar", () => ({
  PortalSidebar: ({ contextLabel, contextDetail, contextAvatarUrl }: { contextLabel?: string; contextDetail?: string; contextAvatarUrl?: string | null }) => (
    <div>
      <p data-context-label>{contextLabel}</p>
      <p data-context-detail>{contextDetail}</p>
      <p data-context-avatar>{contextAvatarUrl ?? ""}</p>
    </div>
  ),
}));
vi.mock("@/components/legal/legal-nav", () => ({ legalNavItems: () => [] }));

import VendorSidebar from "../vendor-sidebar";

describe("VendorSidebar workspace context", () => {
  it("shows the vendor name and forwards the vendor logo for a vendor owner", () => {
    mockUseAuth.mockReturnValue({
      workspaces: [],
      user: { vendorName: "Ghee Hiang", vendorLogoUrl: "https://cdn.example.test/gh.png" },
      isOutletManager: false,
      isVendorOwner: true,
      isEventVendor: false,
    });

    const markup = renderToStaticMarkup(<VendorSidebar />);

    expect(markup).toContain('<p data-context-label="true">Ghee Hiang</p>');
    expect(markup).toContain('<p data-context-detail="true">shell.roles.vendorOwner</p>');
    expect(markup).toContain('<p data-context-avatar="true">https://cdn.example.test/gh.png</p>');
    expect(markup).not.toContain("shell.workspace");
  });

  it("keeps the assigned outlet name for an outlet manager", () => {
    mockUseAuth.mockReturnValue({
      workspaces: [],
      user: { vendorName: "Ghee Hiang", activeOutletName: "Melaka Outlet" },
      isOutletManager: true,
      isVendorOwner: false,
      isEventVendor: false,
    });

    const markup = renderToStaticMarkup(<VendorSidebar />);

    expect(markup).toContain('<p data-context-label="true">Melaka Outlet</p>');
    expect(markup).toContain('<p data-context-detail="true">shell.roles.outletManager</p>');
  });

  it("falls back to the role alone when the session has no business name", () => {
    mockUseAuth.mockReturnValue({
      workspaces: [],
      user: {},
      isOutletManager: false,
      isVendorOwner: false,
      isEventVendor: false,
    });

    const markup = renderToStaticMarkup(<VendorSidebar />);

    expect(markup).toContain('<p data-context-label="true">shell.roles.teamMember</p>');
    expect(markup).toContain('<p data-context-detail="true"></p>');
  });

  it("does not name one outlet for a manager of several", () => {
    mockUseAuth.mockReturnValue({
      workspaces: [],
      user: { activeOutletName: null, activeOutletIds: ["a", "b"] },
      isOutletManager: true,
      isVendorOwner: false,
      isEventVendor: false,
    });
    expect(renderToStaticMarkup(<VendorSidebar />)).toContain('<p data-context-label="true">shell.managedOutlets</p>');
  });

  it("names the shop and the outlet for a person with several", () => {
    mockUseAuth.mockReturnValue({ workspaces: [{}, {}], shopLabel: "Batik House, Ipoh", user: { activeOutletName: "Ipoh" }, isOutletManager: true });
    const markup = renderToStaticMarkup(<VendorSidebar />);
    expect(markup).toContain('<p data-context-label="true">Batik House, Ipoh</p>');
    expect(markup).toContain('<p data-context-detail="true">shell.roles.outletManager</p>');
  });
});
