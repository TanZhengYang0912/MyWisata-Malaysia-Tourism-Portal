import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Package } from "lucide-react";
import {
  collapsedSectionBadgeCount,
  isSectionCollapsed,
  PortalSidebar,
  sectionStorageKey,
  type PortalSidebarSection,
} from "@/components/layout/portal-sidebar";

const mockNav = vi.hoisted(() => ({ pathname: "/vendor/products" }));

vi.mock("next/navigation", () => ({
  usePathname: () => mockNav.pathname,
}));

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...props}>{children}</a>
  ),
}));

describe("PortalSidebar", () => {
  it("renders the shared brand, grouped navigation, active state, and pending count accessibly", () => {
    const sections: PortalSidebarSection[] = [
      {
        label: "Operations",
        items: [
          { href: "/vendor/products", label: "Products", icon: Package },
          { href: "/vendor/orders", label: "Orders", icon: Package, count: 3, countLabel: "3 pending orders" },
        ],
      },
    ];

    const markup = renderToStaticMarkup(
      <PortalSidebar
        portalName="Vendor Portal"
        brandName="Malaysia Tourism"
        navigationLabel="Portal navigation"
        contextLabel="Outlet Manager"
        contextDetail="Baba House"
        sections={sections}
      />,
    );

    expect(markup).toContain("Vendor Portal");
    expect(markup).toContain("Malaysia Tourism");
    expect(markup).toContain("Outlet Manager");
    expect(markup).toContain("Baba House");
    expect(markup).toContain("Operations");
    expect(markup).toContain('aria-current="page"');
    expect(markup).toContain('aria-label="3 pending orders"');
    expect(markup).toContain("focus-visible:ring-2");
    expect(markup).toContain("text-foreground/80");
    expect(markup).toContain("bg-secondary font-semibold text-secondary-foreground");
  });

  it("gives every category a consistent non-button heading separated by space, not rules", () => {
    const categoryLabels = ["Communication", "Workspace", "Operations", "Finance", "Insights", "Promotion"];
    const markup = renderToStaticMarkup(
      <PortalSidebar
        portalName="Vendor Portal"
        brandName="Malaysia Tourism"
        navigationLabel="Portal navigation"
        contextLabel="Vendor Owner"
        sections={categoryLabels.map((label, index) => ({
          label,
          items: [{ href: `/vendor/section-${index}`, label: `Item ${index + 1}`, icon: Package }],
        }))}
      />,
    );
    const headingClassNames = [...markup.matchAll(/<h2[^>]*data-sidebar-category-heading="true"[^>]*class="([^"]+)"/g)]
      .map((match) => match[1] ?? "");

    expect(headingClassNames).toHaveLength(categoryLabels.length);
    expect(new Set(headingClassNames).size).toBe(1);
    expect(markup).not.toContain("data-sidebar-category-divider");
    expect(markup.match(/<h2/g)).toHaveLength(categoryLabels.length);
    expect(headingClassNames.every((className) => !className.includes("rounded-lg"))).toBe(true);
  });

  it("wraps the full active outlet name instead of truncating it", () => {
    const markup = renderToStaticMarkup(
      <PortalSidebar
        portalName="Vendor Portal"
        brandName="Malaysia Tourism"
        navigationLabel="Portal navigation"
        contextLabel="Outlet Manager"
        contextDetail="Heritage Hotel Cameron Highlands"
        sections={[]}
      />,
    );

    expect(markup).toContain('class="mt-0.5 whitespace-normal break-words text-xs text-foreground/70">Heritage Hotel Cameron Highlands</p>');
  });

  it("renders collapsed sections with aggregated pending counts and auto-expands the section owning the active route", () => {
    mockNav.pathname = "/admin/dashboard";
    const sections: PortalSidebarSection[] = [
      {
        key: "workspace",
        label: "Workspace",
        items: [{ href: "/admin/dashboard", label: "Overview", icon: Package }],
      },
      {
        key: "reviews",
        label: "Reviews & Trust",
        collapsible: true,
        defaultCollapsed: true,
        items: [
          { href: "/admin/catalogue", label: "Catalogue", icon: Package, count: 27 },
          { href: "/admin/kyc", label: "KYC", icon: Package, count: 1 },
        ],
      },
      {
        key: "campaigns",
        label: "Campaigns & Ads",
        collapsible: true,
        defaultCollapsed: true,
        items: [
          {
            href: "/admin/promotion-campaigns",
            activePaths: ["/admin/promotion-campaigns", "/admin/event-registrations"],
            label: "Events Hub",
            icon: Package,
          },
        ],
      },
    ];

    const collapsedMarkup = renderToStaticMarkup(
      <PortalSidebar
        portalName="Vendor Portal"
        brandName="Malaysia Tourism"
        navigationLabel="Portal navigation"
        contextLabel="Super Admin"
        sections={sections}
      />,
    );
    expect(collapsedMarkup).toMatch(/data-sidebar-section-badge="reviews"[^>]*>28</);
    expect(collapsedMarkup).not.toContain("/admin/catalogue");

    mockNav.pathname = "/admin/event-registrations/reg-99";
    const expandedMarkup = renderToStaticMarkup(
      <PortalSidebar
        portalName="Vendor Portal"
        brandName="Malaysia Tourism"
        navigationLabel="Portal navigation"
        contextLabel="Super Admin"
        sections={sections}
      />,
    );
    expect(expandedMarkup).toContain("/admin/promotion-campaigns");
    expect(expandedMarkup).toContain('aria-current="page"');
    mockNav.pathname = "/vendor/products";
  });

  it("property: collapsible sections never hide an active route and aggregated badges always equal the positive item sum", () => {
    let seed = 918273;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    const edgeCounts = [0, 1, 5, -3, Number.NaN, Number.POSITIVE_INFINITY, 2.7, undefined];
    const unsafeKeys = ["__proto__", "constructor", "prototype", "reviews", "system"];

    for (let trial = 0; trial < 150; trial += 1) {
      const chosenKey = unsafeKeys[Math.floor(rand() * unsafeKeys.length)];
      const section: PortalSidebarSection = {
        key: chosenKey,
        label: `Section ${trial}`,
        collapsible: rand() > 0.25,
        defaultCollapsed: rand() > 0.5,
        items: Array.from({ length: 1 + Math.floor(rand() * 4) }, (_, idx) => ({
          href: `/admin/mod-${idx}`,
          activePaths: [`/admin/mod-${idx}`, `/admin/mod-${idx}-sub`],
          label: `Item ${idx}`,
          icon: Package,
          count: edgeCounts[Math.floor(rand() * edgeCounts.length)],
        })),
      };
      const key = sectionStorageKey(section, 0);
      expect(["__proto__", "constructor", "prototype"]).not.toContain(key);

      const persisted: Record<string, boolean> = rand() > 0.5 ? { [key]: rand() > 0.5 } : {};
      const activeIdx = Math.floor(rand() * section.items.length);
      const activeSuffix = rand() > 0.5 ? "/detail/" : "?tab=2";
      const activePath = rand() > 0.4 ? `${section.items[activeIdx].activePaths![1]}${activeSuffix}` : "/admin/unrelated";

      const collapsed = isSectionCollapsed(section, 0, persisted, activePath);
      if (activePath !== "/admin/unrelated" || !section.collapsible) {
        expect(collapsed).toBe(false);
      }

      const badgeCount = collapsedSectionBadgeCount(section);
      expect(Number.isInteger(badgeCount)).toBe(true);
      expect(badgeCount).toBeGreaterThanOrEqual(0);
      const expectedBadge = section.items.reduce(
        (sum, item) => sum + (typeof item.count === "number" && Number.isFinite(item.count) && item.count > 0 ? Math.trunc(item.count) : 0),
        0,
      );
      expect(badgeCount).toBe(expectedBadge);
    }
  });

  it("renders calm-variant collapsible section toggles and aggregated badges for Vendor & Outlet sidebars", () => {
    mockNav.pathname = "/vendor/dashboard";
    const sections: PortalSidebarSection[] = [
      {
        key: "overview",
        label: "Overview",
        collapsible: true,
        defaultCollapsed: false,
        items: [{ href: "/vendor/dashboard", label: "Dashboard", icon: Package }],
      },
      {
        key: "operations",
        label: "Operations",
        collapsible: true,
        defaultCollapsed: true,
        items: [
          { href: "/vendor/orders", label: "Orders", icon: Package, count: 4 },
          { href: "/vendor/bookings", label: "Bookings", icon: Package, count: 2 },
        ],
      },
    ];

    const markup = renderToStaticMarkup(
      <PortalSidebar
        variant="calm"
        portalName="Vendor Portal"
        brandName="MYLawatan"
        navigationLabel="Vendor navigation"
        contextLabel="Vendor Owner"
        storageKey="mw_vendor_sidebar_collapsed_v1"
        sections={sections}
      />,
    );

    expect(markup).toContain('data-sidebar-section-toggle="overview"');
    expect(markup).toContain('data-sidebar-section-toggle="operations"');
    expect(markup).toContain('aria-expanded="true"');
    expect(markup).toContain('aria-expanded="false"');
    expect(markup).toMatch(/data-sidebar-section-badge="operations"[^>]*>6</);
    expect(markup).not.toContain("/vendor/orders");
    mockNav.pathname = "/vendor/products";
  });

  it("renders the workspace logo in calm variant when contextAvatarUrl is provided and falls back to initials when absent", () => {
    const withLogo = renderToStaticMarkup(
      <PortalSidebar
        variant="calm"
        portalName="Vendor Portal"
        brandName="MYLawatan"
        navigationLabel="Vendor navigation"
        contextLabel="Ghee Hiang"
        contextDetail="Vendor Owner"
        contextAvatarUrl="https://cdn.example.test/ghee-hiang-logo.png"
        sections={[]}
      />,
    );
    expect(withLogo).toMatch(/data-portal-sidebar-avatar="true"[^>]*><img[^>]*src="https:\/\/cdn\.example\.test\/ghee-hiang-logo\.png"/);

    const withoutLogo = renderToStaticMarkup(
      <PortalSidebar
        variant="calm"
        portalName="Vendor Portal"
        brandName="MYLawatan"
        navigationLabel="Vendor navigation"
        contextLabel="Ghee Hiang"
        contextDetail="Vendor Owner"
        contextAvatarUrl={null}
        sections={[]}
      />,
    );
    expect(withoutLogo).toMatch(/data-portal-sidebar-avatar="true"[^>]*>GH<\/span>/);
  });
});
