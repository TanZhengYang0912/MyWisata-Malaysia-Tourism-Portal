import { describe, expect, it } from "vitest";
import { ADMIN_HUBS, authorizedHubTabs, findHubByPathname, HEADER_UTILITY_MODULE_KEYS } from "@/lib/staff-permissions/hubs";
import { adminMenuModules, staffCommandModules, staffNavigationSections } from "@/lib/staff-permissions/navigation";
import type { StaffModule } from "@/lib/staff-permissions/types";

function moduleRecord(overrides: Partial<StaffModule>): StaffModule {
  return {
    id: "module-id",
    key: "overview",
    label: "Overview",
    labelKey: null,
    description: null,
    sectionKey: "workspace",
    sectionLabel: "Workspace",
    sectionLabelKey: null,
    sectionSortOrder: 10,
    href: "/admin/dashboard",
    iconKey: "activity",
    sortOrder: 10,
    groupKey: null,
    groupName: null,
    permissionKeys: [],
    ...overrides,
  };
}

const CANONICAL_27_MODULES: StaffModule[] = [
  moduleRecord({ id: "m1", key: "overview", label: "Overview", labelKey: "navigation.Overview", sectionKey: "workspace", sectionLabel: "Workspace", sectionLabelKey: "navigationSections.workspace", sectionSortOrder: 10, href: "/admin/dashboard", iconKey: "activity", sortOrder: 10 }),
  moduleRecord({ id: "m2", key: "orders", label: "Orders", labelKey: "navigation.Orders", sectionKey: "workspace", sectionLabel: "Workspace", sectionLabelKey: "navigationSections.workspace", sectionSortOrder: 10, href: "/admin/orders", iconKey: "package", sortOrder: 20 }),
  moduleRecord({ id: "m3", key: "vendor_approvals", label: "Vendor Approvals", labelKey: "navigation.Vendor Approvals", sectionKey: "reviews", sectionLabel: "Reviews & Trust", sectionLabelKey: "navigationSections.reviews", sectionSortOrder: 20, href: "/admin/vendors", iconKey: "store", sortOrder: 10 }),
  moduleRecord({ id: "m4", key: "catalogue_review", label: "Catalogue Review", labelKey: "navigation.Catalogue Review", sectionKey: "reviews", sectionLabel: "Reviews & Trust", sectionLabelKey: "navigationSections.reviews", sectionSortOrder: 20, href: "/admin/catalogue", iconKey: "clipboard-check", sortOrder: 20 }),
  moduleRecord({ id: "m5", key: "kyc_review", label: "KYC Review", labelKey: "navigation.KYC Review", sectionKey: "reviews", sectionLabel: "Reviews & Trust", sectionLabelKey: "navigationSections.reviews", sectionSortOrder: 20, href: "/admin/kyc", iconKey: "shield", sortOrder: 30 }),
  moduleRecord({ id: "m6", key: "recommendations", label: "Recommendations", labelKey: "navigation.Recommendations", sectionKey: "reviews", sectionLabel: "Reviews & Trust", sectionLabelKey: "navigationSections.reviews", sectionSortOrder: 20, href: "/admin/recommendations", iconKey: "gem", sortOrder: 40 }),
  moduleRecord({ id: "m7", key: "promotion_campaigns", label: "Promotion Campaigns", labelKey: "navigation.Promotion Campaigns", sectionKey: "campaigns", sectionLabel: "Campaigns & Ads", sectionLabelKey: "navigationSections.campaigns", sectionSortOrder: 30, href: "/admin/promotion-campaigns", iconKey: "calendar-days", sortOrder: 10 }),
  moduleRecord({ id: "m8", key: "campaign_registrations", label: "Event Registrations", labelKey: "navigation.Event Registrations", sectionKey: "campaigns", sectionLabel: "Campaigns & Ads", sectionLabelKey: "navigationSections.campaigns", sectionSortOrder: 30, href: "/admin/event-registrations", iconKey: "clipboard-check", sortOrder: 20 }),
  moduleRecord({ id: "m9", key: "event_promotions", label: "Event Promos", labelKey: "navigation.Event Promos", sectionKey: "campaigns", sectionLabel: "Campaigns & Ads", sectionLabelKey: "navigationSections.campaigns", sectionSortOrder: 30, href: "/admin/event-promotions", iconKey: "megaphone", sortOrder: 30 }),
  moduleRecord({ id: "m10", key: "sponsored_placements", label: "Sponsored Placements", labelKey: "navigation.Sponsored Placements", sectionKey: "campaigns", sectionLabel: "Campaigns & Ads", sectionLabelKey: "navigationSections.campaigns", sectionSortOrder: 30, href: "/admin/sponsored-placements", iconKey: "megaphone", sortOrder: 40 }),
  moduleRecord({ id: "m11", key: "vendor_announcements", label: "Announcements", labelKey: "navigation.Announcements", sectionKey: "campaigns", sectionLabel: "Campaigns & Ads", sectionLabelKey: "navigationSections.campaigns", sectionSortOrder: 30, href: "/admin/announcements", iconKey: "megaphone", sortOrder: 50 }),
  moduleRecord({ id: "m12", key: "withdrawals", label: "Withdrawals", labelKey: "navigation.Withdrawals", sectionKey: "finance", sectionLabel: "Finance", sectionLabelKey: "navigationSections.finance", sectionSortOrder: 40, href: "/admin/withdrawals", iconKey: "dollar-sign", sortOrder: 10 }),
  moduleRecord({ id: "m13", key: "refunds", label: "Refunds", labelKey: "navigation.Refunds", sectionKey: "finance", sectionLabel: "Finance", sectionLabelKey: "navigationSections.finance", sectionSortOrder: 40, href: "/admin/refunds", iconKey: "rotate-ccw", sortOrder: 20 }),
  moduleRecord({ id: "m14", key: "wallet_settings", label: "Wallet Settings", labelKey: "navigation.Wallet Settings", sectionKey: "finance", sectionLabel: "Finance", sectionLabelKey: "navigationSections.finance", sectionSortOrder: 40, href: "/admin/wallet/settings", iconKey: "settings-2", sortOrder: 30 }),
  moduleRecord({ id: "m15", key: "wallet_approvers", label: "Wallet Approvers", labelKey: "navigation.Wallet Approvers", sectionKey: "finance", sectionLabel: "Finance", sectionLabelKey: "navigationSections.finance", sectionSortOrder: 40, href: "/admin/wallet/approvers", iconKey: "user-round-check", sortOrder: 40 }),
  moduleRecord({ id: "m16", key: "payout_reports", label: "Payout Reports", labelKey: "navigation.Payout Reports", sectionKey: "finance", sectionLabel: "Finance", sectionLabelKey: "navigationSections.finance", sectionSortOrder: 40, href: "/admin/reports/payouts", iconKey: "file-bar-chart-2", sortOrder: 50 }),
  moduleRecord({ id: "m17", key: "reconciliation", label: "Reconciliation", labelKey: "navigation.Reconciliation", sectionKey: "finance", sectionLabel: "Finance", sectionLabelKey: "navigationSections.finance", sectionSortOrder: 40, href: "/admin/reports/reconciliation", iconKey: "scale", sortOrder: 60 }),
  moduleRecord({ id: "m18", key: "support_tickets", label: "Support Tickets", labelKey: "navigation.Support Tickets", sectionKey: "support", sectionLabel: "Support & Growth", sectionLabelKey: "navigationSections.support", sectionSortOrder: 50, href: "/admin/support", iconKey: "inbox", sortOrder: 10 }),
  moduleRecord({ id: "m19", key: "chat_reports", label: "Chat Reports", labelKey: "navigation.Chat Reports", sectionKey: "support", sectionLabel: "Support & Growth", sectionLabelKey: "navigationSections.support", sectionSortOrder: 50, href: "/admin/chat-reports", iconKey: "flag", sortOrder: 20 }),
  moduleRecord({ id: "m20", key: "moderation_words", label: "Moderation Words", labelKey: null, sectionKey: "support", sectionLabel: "Support & Growth", sectionLabelKey: "navigationSections.support", sectionSortOrder: 50, href: "/admin/moderation-words", iconKey: "shield-ban", sortOrder: 30 }),
  moduleRecord({ id: "m21", key: "affiliate", label: "Affiliate", labelKey: "navigation.Affiliate", sectionKey: "support", sectionLabel: "Support & Growth", sectionLabelKey: "navigationSections.support", sectionSortOrder: 50, href: "/admin/affiliate", iconKey: "link-2", sortOrder: 40 }),
  moduleRecord({ id: "m22", key: "chatbot", label: "Chatbot", labelKey: "navigation.Chatbot", sectionKey: "support", sectionLabel: "Support & Growth", sectionLabelKey: "navigationSections.support", sectionSortOrder: 50, href: "/admin/chatbot", iconKey: "bot", sortOrder: 50 }),
  moduleRecord({ id: "m23", key: "user_management", label: "User Management", labelKey: "navigation.User Management", sectionKey: "system", sectionLabel: "System", sectionLabelKey: "navigationSections.system", sectionSortOrder: 60, href: "/admin/users", iconKey: "users-round", sortOrder: 10 }),
  moduleRecord({ id: "m24", key: "access_control", label: "Access Control", labelKey: "navigation.Access Control", sectionKey: "system", sectionLabel: "System", sectionLabelKey: "navigationSections.system", sectionSortOrder: 60, href: "/admin/access-control", iconKey: "shield-cog", sortOrder: 20 }),
  moduleRecord({ id: "m25", key: "staff_conduct", label: "Staff Conduct", labelKey: "navigation.Staff Conduct", sectionKey: "system", sectionLabel: "System", sectionSortOrder: 60, sectionLabelKey: "navigationSections.system", href: "/admin/staff-conduct", iconKey: "user-x", sortOrder: 30 }),
  moduleRecord({ id: "m26", key: "system_settings", label: "System Settings", labelKey: "navigation.System Settings", sectionKey: "system", sectionLabel: "System", sectionLabelKey: "navigationSections.system", sectionSortOrder: 60, href: "/admin/system-settings", iconKey: "settings-2", sortOrder: 40 }),
  moduleRecord({ id: "m27", key: "ai_assistant", label: "AI Assistant", labelKey: "navigation.AI Assistant", sectionKey: "system", sectionLabel: "System", sectionLabelKey: "navigationSections.system", sectionSortOrder: 60, href: "/admin/ai-assistant", iconKey: "sparkles", sortOrder: 50 }),
];

/** Deterministic seeded PRNG (Mulberry32) for reproducible property-based tests. */
function makeRng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sampleSubset<T>(items: readonly T[], rng: () => number): T[] {
  const chosen = items.filter(() => rng() < 0.5);
  for (let i = chosen.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [chosen[i], chosen[j]] = [chosen[j], chosen[i]];
  }
  return chosen;
}

function pathsCollide(left: string, right: string): boolean {
  return left === right || left.startsWith(`${right}/`) || right.startsWith(`${left}/`);
}

describe("database-driven Staff navigation", () => {
  it("groups and orders arbitrary database Modules without a fixed destination catalogue", () => {
    const sections = staffNavigationSections([
      moduleRecord({ id: "catalogue", key: "catalogue_review", label: "Catalogue", sectionKey: "governance", sectionLabel: "Governance", sectionSortOrder: 20, href: "/admin/catalogue", iconKey: "clipboard-check", sortOrder: 20 }),
      moduleRecord({ id: "vendor", key: "vendor_approvals", label: "Vendors", sectionKey: "governance", sectionLabel: "Governance", sectionSortOrder: 20, href: "/admin/vendors", iconKey: "unknown-future-icon", sortOrder: 10 }),
      moduleRecord({ id: "home" }),
    ]);

    expect(sections.map((section) => section.key)).toEqual(["workspace", "governance"]);
    expect(sections[1].items.map((item) => item.href)).toEqual(["/admin/vendors", "/admin/catalogue"]);
    expect(sections[1].items.every((item) => typeof item.icon === "object" || typeof item.icon === "function")).toBe(true);
  });

  it("returns no navigation for zero effective Modules", () => {
    expect(staffNavigationSections([])).toEqual([]);
  });

  it("projects a permission-filtered promotion campaign module without a fixed route catalogue", () => {
    const sections = staffNavigationSections([
      moduleRecord({
        id: "campaigns",
        key: "promotion_campaigns",
        label: "Promotion Campaigns",
        labelKey: "navigation.Promotion Campaigns",
        sectionKey: "governance",
        sectionLabel: "Governance",
        sectionLabelKey: "navigationSections.governance",
        sectionSortOrder: 20,
        href: "/admin/promotion-campaigns",
        iconKey: "megaphone",
        sortOrder: 35,
        permissionKeys: ["admin.promotion_campaign.manage"],
      }),
    ]);

    expect(sections).toHaveLength(1);
    expect(sections[0].items[0]).toMatchObject({
      href: "/admin/promotion-campaigns",
      permissionKeys: ["admin.promotion_campaign.manage"],
    });
  });

  it("uses the built-in moderation label key only for the known system module", () => {
    const items = staffNavigationSections([
      moduleRecord({ key: "moderation_words", label: "Moderation Words", labelKey: null }),
      moduleRecord({ key: "custom_vendor_tool", label: "Vendor Tool", labelKey: null }),
      moduleRecord({ key: "custom_keyed", label: "Custom", labelKey: "custom.translation.key" }),
    ]).flatMap((section) => section.items);

    expect(items.find((item) => item.key === "moderation_words")?.labelKey).toBe("moderationWords.title");
    expect(items.find((item) => item.key === "custom_vendor_tool")?.labelKey).toBeNull();
    expect(items.find((item) => item.key === "custom_keyed")?.labelKey).toBe("custom.translation.key");
  });

  it("consolidates all 27 Super Admin modules into 15 non-system items + 4 system items and moves AI Assistant to header", () => {
    const sections = staffNavigationSections(CANONICAL_27_MODULES);
    expect(sections.map((section) => section.key)).toEqual([
      "workspace", "reviews", "campaigns", "finance", "support", "system",
    ]);

    const nonSystemItems = sections.filter((section) => section.key !== "system").flatMap((section) => section.items);
    const systemItems = sections.find((section) => section.key === "system")?.items ?? [];
    expect(nonSystemItems).toHaveLength(15);
    expect(systemItems).toHaveLength(4);

    const allSidebarKeys = sections.flatMap((section) => section.items.map((item) => item.key));
    expect(allSidebarKeys).not.toContain("ai_assistant");
    expect(allSidebarKeys).toEqual(expect.arrayContaining([
      "events_hub", "promotions_hub", "wallet_hub", "finance_reports", "chat_moderation", "growth_tools",
    ]));

    const commandEntries = staffCommandModules(CANONICAL_27_MODULES);
    expect(commandEntries).toHaveLength(27);
    expect(commandEntries.find((entry) => entry.key === "ai_assistant")?.href).toBe("/admin/ai-assistant");
  });

  it("matches Hub definitions by nested detail paths and filters tabs to authorized modules", () => {
    const eventsHub = findHubByPathname("/admin/event-registrations/reg-123");
    expect(eventsHub?.key).toBe("events_hub");

    const singleAuthorized = CANONICAL_27_MODULES.filter((mod) => mod.key === "event_promotions");
    expect(authorizedHubTabs(eventsHub!, singleAuthorized)).toHaveLength(1);
    expect(authorizedHubTabs(eventsHub!, singleAuthorized)[0]?.href).toBe("/admin/event-promotions");
  });

  it("property: across 200 random module subsets, navigation satisfies authorization, non-empty sections, Hub fallback, disjoint paths, and order determinism", () => {
    const rng = makeRng(20261213);

    for (let trial = 0; trial < 200; trial += 1) {
      const subset = sampleSubset(CANONICAL_27_MODULES, rng);
      const sortedSubset = [...subset].sort((a, b) => a.key.localeCompare(b.key));

      const sections = staffNavigationSections(subset);
      const sectionsFromSorted = staffNavigationSections(sortedSubset);

      // Invariant 1: Permutation invariance (input order never alters output order or structure)
      expect(sections.map((s) => ({
        key: s.key,
        items: s.items.map((i) => ({ key: i.key, href: i.href, activePaths: i.activePaths })),
      }))).toEqual(sectionsFromSorted.map((s) => ({
        key: s.key,
        items: s.items.map((i) => ({ key: i.key, href: i.href, activePaths: i.activePaths })),
      })));

      // Invariant 2: No empty sections & no header utility modules in sidebar
      for (const section of sections) {
        expect(section.items.length).toBeGreaterThan(0);
        for (const item of section.items) {
          expect(HEADER_UTILITY_MODULE_KEYS.has(item.key)).toBe(false);
          for (const memberKey of item.memberKeys) {
            expect(HEADER_UTILITY_MODULE_KEYS.has(memberKey)).toBe(false);
          }
        }
      }

      // Invariant 3: Authorization preservation (every sidebar href & activePath came from subset)
      const authorizedHrefSet = new Set(subset.map((m) => m.href));
      const authorizedKeySet = new Set(subset.map((m) => m.key));
      const allItems = sections.flatMap((section) => section.items);

      for (const item of allItems) {
        expect(authorizedHrefSet.has(item.href)).toBe(true);
        for (const path of item.activePaths) {
          expect(authorizedHrefSet.has(path)).toBe(true);
        }
        for (const memberKey of item.memberKeys) {
          expect(authorizedKeySet.has(memberKey)).toBe(true);
        }
      }

      // Invariant 4: Disjoint active path ownership (no two sidebar items match the same route)
      const allActivePaths = allItems.flatMap((item, itemIdx) =>
        item.activePaths.map((path) => ({ itemIdx, path })),
      );
      for (let i = 0; i < allActivePaths.length; i += 1) {
        for (let j = i + 1; j < allActivePaths.length; j += 1) {
          if (allActivePaths[i].itemIdx !== allActivePaths[j].itemIdx) {
            expect(pathsCollide(allActivePaths[i].path, allActivePaths[j].path)).toBe(false);
          }
        }
      }

      // Invariant 5: Hub collapsing iff >=2 authorized members in canonical section
      for (const hub of ADMIN_HUBS) {
        const authorizedInHub = subset.filter(
          (m) => m.sectionKey === hub.sectionKey && hub.tabs.some((tab) => tab.moduleKey === m.key),
        );
        const hubItem = allItems.find((item) => item.key === hub.key);
        if (authorizedInHub.length >= 2) {
          expect(hubItem).toBeDefined();
          expect(new Set(hubItem!.activePaths)).toEqual(new Set(authorizedInHub.map((m) => m.href)));
        } else if (authorizedInHub.length === 1) {
          expect(hubItem).toBeUndefined();
          const soloItem = allItems.find((item) => item.key === authorizedInHub[0].key);
          expect(soloItem).toBeDefined();
          expect(soloItem?.href).toBe(authorizedInHub[0].href);
        } else {
          expect(hubItem).toBeUndefined();
        }
      }

      // Invariant 6: Command palette exposes every authorized module regardless of collapse/header placement
      const cmdEntries = staffCommandModules(subset);
      expect(cmdEntries).toHaveLength(subset.length);
      expect(new Set(cmdEntries.map((c) => c.href))).toEqual(authorizedHrefSet);
    }
  });

  it("property: across 200 random sectionKey reassignments, sidebar Hub grouping and authorizedHubTabs remain strictly consistent (no split-brain)", () => {
    const rng = makeRng(771234);
    const possibleSections = ["workspace", "reviews", "campaigns", "finance", "support", "system", "custom_ops"];

    for (let trial = 0; trial < 200; trial += 1) {
      const subset = sampleSubset(CANONICAL_27_MODULES, rng).map((mod) => {
        if (rng() < 0.25) {
          const movedSection = possibleSections[Math.floor(rng() * possibleSections.length)];
          return { ...mod, sectionKey: movedSection, sectionLabel: movedSection };
        }
        return mod;
      });

      const sections = staffNavigationSections(subset);
      const sidebarItems = sections.flatMap((section) => section.items);

      for (const hub of ADMIN_HUBS) {
        const tabs = authorizedHubTabs(hub, subset);
        const hubSidebarItem = sidebarItems.find((item) => item.key === hub.key);
        if (tabs.length >= 2) {
          expect(hubSidebarItem).toBeDefined();
          expect(new Set(hubSidebarItem!.activePaths)).toEqual(new Set(tabs.map((tab) => tab.href)));
        } else {
          expect(hubSidebarItem).toBeUndefined();
        }
      }
    }
  });
});

it("separates platform vouchers from Events only for Super Admin without granting permissions", () => {
  const events = moduleRecord({ key: "promotion_campaigns", href: "/admin/promotion-campaigns" });
  const path = "/admin/platform-vouchers";
  const menu = adminMenuModules([events], "super_admin");
  expect(staffCommandModules(menu).map(item => item.href)).toEqual([events.href, path]);
  expect(staffNavigationSections(menu)[0].items.find(item => item.href === path)?.permissionKeys).toEqual([]);
  for (const role of ["admin", "staff", "approver", undefined]) {
    expect(adminMenuModules(menu, role)).toEqual([events]);
  }
  expect(adminMenuModules([], "super_admin")).toEqual([]);
});
