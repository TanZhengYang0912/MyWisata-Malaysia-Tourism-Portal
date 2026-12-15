import React, { act } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { findElements, installTestDom, type TestDocument, type TestElement } from "@/components/shared/__tests__/render-test-dom";
import { ADMIN_HUBS } from "@/lib/staff-permissions/hubs";
import type { StaffModule } from "@/lib/staff-permissions/types";

const mocks = vi.hoisted(() => ({
  pathname: "/admin/promotion-campaigns" as string | null,
  staffModules: [] as StaffModule[] | undefined,
}));

vi.mock("next/navigation", () => ({
  usePathname: () => mocks.pathname,
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...props}>{children}</a>
  ),
}));
vi.mock("@/app/admin/admin-queue-summary-context", () => ({
  useAdminQueueSummary: () => ({ summary: null, error: false, refresh: () => undefined, staffModules: mocks.staffModules }),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { resolvedLanguage: "en" },
  }),
}));

import { AdminHubTabs, resolveVisibleHubTabs } from "@/components/admin/hub-tabs";

function makeModule(key: string, href: string, sectionKey: string): StaffModule {
  return {
    id: `id-${key}`,
    key,
    label: key,
    labelKey: `navigation.${key}`,
    description: null,
    sectionKey,
    sectionLabel: sectionKey,
    sectionLabelKey: `navigationSections.${sectionKey}`,
    sectionSortOrder: 20,
    href,
    iconKey: "activity",
    sortOrder: 10,
    groupKey: null,
    groupName: null,
    permissionKeys: [],
  };
}

const ALL_HUB_MODULES: StaffModule[] = ADMIN_HUBS.flatMap((hub) =>
  hub.tabs.map((tab) => makeModule(tab.moduleKey, tab.href, hub.sectionKey)),
);

describe("AdminHubTabs", () => {
  let document: TestDocument;
  let container: TestElement;
  let createRoot: typeof import("react-dom/client").createRoot;
  let root: ReturnType<typeof import("react-dom/client").createRoot>;

  beforeAll(async () => {
    document = installTestDom();
    ({ createRoot } = await import("react-dom/client"));
  });

  beforeEach(() => {
    mocks.pathname = "/admin/promotion-campaigns";
    mocks.staffModules = ALL_HUB_MODULES;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container as unknown as Element);
  });

  afterEach(() => {
    act(() => root.unmount());
    document.body.removeChild(container);
  });

  it("renders authorized Hub tabs and marks the active route (including nested [id] detail routes)", () => {
    mocks.pathname = "/admin/event-promotions/ad-42";
    act(() => { root.render(<AdminHubTabs />); });

    const nav = findElements(container, (el) => el.getAttribute("data-admin-hub-tabs") === "events_hub");
    expect(nav).toHaveLength(1);
    const links = findElements(container, (el) => el.tagName === "A");
    expect(links.map((a) => a.getAttribute("href"))).toEqual([
      "/admin/promotion-campaigns",
      "/admin/event-promotions",
    ]);
    const activeLinks = links.filter((a) => a.getAttribute("aria-current") === "page");
    expect(activeLinks).toHaveLength(1);
    expect(activeLinks[0]?.getAttribute("href")).toBe("/admin/event-promotions");
  });

  it("keeps booth pages in the Events hub with Events active, without a Booths tab", () => {
    mocks.pathname = "/admin/event-registrations/stall-42";
    act(() => { root.render(<AdminHubTabs />); });

    const links = findElements(container, (el) => el.tagName === "A");
    expect(links.map((a) => a.getAttribute("href"))).toEqual([
      "/admin/promotion-campaigns",
      "/admin/event-promotions",
    ]);
    const activeLinks = links.filter((a) => a.getAttribute("aria-current") === "page");
    expect(activeLinks.map((a) => a.getAttribute("href"))).toEqual(["/admin/promotion-campaigns"]);
  });

  it("hides unauthorized tabs and renders nothing when fewer than 2 tabs are authorized", () => {
    mocks.pathname = "/admin/event-promotions";
    mocks.staffModules = [makeModule("event_promotions", "/admin/event-promotions", "campaigns")];
    act(() => { root.render(<AdminHubTabs />); });

    expect(findElements(container, (el) => el.getAttribute("data-admin-hub-tabs") !== null)).toHaveLength(0);
  });

  it("property: across null/missing pathnames, missing auth, and random module subsets, never throws, never leaks unauthorized tabs, and marks at most one active tab", () => {
    let seed = 424242;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    // Explicitly exercise null/undefined pathnames and missing AuthProvider (the real bug we fixed).
    expect(resolveVisibleHubTabs(null, ALL_HUB_MODULES)).toBeNull();
    expect(resolveVisibleHubTabs(undefined, ALL_HUB_MODULES)).toBeNull();
    expect(resolveVisibleHubTabs("/admin/promotion-campaigns", null)).toBeNull();
    expect(resolveVisibleHubTabs("/admin/promotion-campaigns", undefined)).toBeNull();
    mocks.pathname = null;
    mocks.staffModules = undefined;
    expect(() => act(() => { root.render(<AdminHubTabs />); })).not.toThrow();
    expect(findElements(container, (el) => el.getAttribute("data-admin-hub-tabs") !== null)).toHaveLength(0);

    const allTabPaths = ADMIN_HUBS.flatMap((hub) => hub.tabs.map((tab) => tab.href));

    for (let trial = 0; trial < 200; trial += 1) {
      const subset = ALL_HUB_MODULES.filter(() => rand() < 0.55).map((mod) =>
        rand() < 0.15 ? { ...mod, sectionKey: "other_section" } : mod,
      );
      const inCanonicalSectionHrefs = new Set(
        subset
          .filter((m) => ADMIN_HUBS.some((h) => h.sectionKey === m.sectionKey && h.tabs.some((t) => t.moduleKey === m.key)))
          .map((m) => m.href),
      );
      const basePath = allTabPaths[Math.floor(rand() * allTabPaths.length)];
      const suffix = rand() < 0.33 ? "/" : rand() < 0.66 ? "?tab=1#top" : `/item-${trial}`;
      const pathname = rand() < 0.08 ? null : `${basePath}${suffix}`;

      const resolved = resolveVisibleHubTabs(pathname, subset);
      if (resolved === null) {
        if (pathname !== null) {
          const hub = ADMIN_HUBS.find((h) => h.tabs.some((t) => basePath === t.href));
          const count = hub ? hub.tabs.filter((t) => !t.hideFromTabStrip && inCanonicalSectionHrefs.has(t.href)).length : 0;
          const activeAllowed = inCanonicalSectionHrefs.has(basePath);
          expect(!activeAllowed || count < 2).toBe(true);
        }
      } else {
        expect(resolved.tabs.length).toBeGreaterThanOrEqual(2);
        for (const tab of resolved.tabs) {
          expect(inCanonicalSectionHrefs.has(tab.href)).toBe(true);
        }
        // Exactly one active tab; a hidden tab's page marks the first visible tab.
        expect(resolved.tabs.filter((tab) => tab.href === resolved.activeHref)).toHaveLength(1);
      }
    }
  });
});
