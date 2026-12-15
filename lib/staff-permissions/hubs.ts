import type { StaffModule } from "@/lib/staff-permissions/types";

export type AdminHubTabDefinition = {
  moduleKey: string;
  label: string;
  labelKey: string;
  href: string;
  /** Still part of the hub (sidebar merge, route lookup) but not shown in the tab strip. */
  hideFromTabStrip?: true;
};

export type AdminHubDefinition = {
  key: string;
  label: string;
  labelKey: string;
  sectionKey: string;
  iconKey: string;
  sortOrder: number;
  tabs: readonly AdminHubTabDefinition[];
};

/**
 * Modules placed in the sticky Admin header instead of the left sidebar.
 * They remain in staff_modules for role authorization, outsideAssignedWork checks,
 * and Cmd+K search.
 */
export const HEADER_UTILITY_MODULE_KEYS = new Set<string>(["ai_assistant"]);

export const ADMIN_HUBS: readonly AdminHubDefinition[] = [
  {
    key: "events_hub",
    label: "Events Hub",
    labelKey: "navigation.Events Hub",
    sectionKey: "campaigns",
    iconKey: "calendar-days",
    sortOrder: 10,
    tabs: [
      {
        moduleKey: "promotion_campaigns",
        label: "Events",
        labelKey: "navigation.Promotion Campaigns",
        href: "/admin/promotion-campaigns",
      },
      {
        moduleKey: "campaign_registrations",
        label: "Event Stalls",
        labelKey: "navigation.Event Registrations",
        href: "/admin/event-registrations",
        // Booths are reviewed inside each event; the list page stays reachable by link.
        hideFromTabStrip: true,
      },
      {
        moduleKey: "event_promotions",
        label: "External Ads",
        labelKey: "navigation.Event Promos",
        href: "/admin/event-promotions",
      },
    ],
  },
  {
    key: "promotions_hub",
    label: "Promotions Hub",
    labelKey: "navigation.Promotions Hub",
    sectionKey: "campaigns",
    iconKey: "megaphone",
    sortOrder: 40,
    tabs: [
      {
        moduleKey: "sponsored_placements",
        label: "Sponsored Ads",
        labelKey: "navigation.Sponsored Placements",
        href: "/admin/sponsored-placements",
      },
      {
        moduleKey: "vendor_announcements",
        label: "Announcements",
        labelKey: "navigation.Announcements",
        href: "/admin/announcements",
      },
    ],
  },
  {
    key: "wallet_hub",
    label: "Wallet Hub",
    labelKey: "navigation.Wallet Hub",
    sectionKey: "finance",
    iconKey: "settings-2",
    sortOrder: 30,
    tabs: [
      {
        moduleKey: "wallet_settings",
        label: "Wallet",
        labelKey: "navigation.Wallet Settings",
        href: "/admin/wallet/settings",
      },
      {
        moduleKey: "wallet_approvers",
        label: "Approvers",
        labelKey: "navigation.Wallet Approvers",
        href: "/admin/wallet/approvers",
      },
    ],
  },
  {
    key: "finance_reports",
    label: "Finance Reports",
    labelKey: "navigation.Finance Reports",
    sectionKey: "finance",
    iconKey: "file-bar-chart-2",
    sortOrder: 50,
    tabs: [
      {
        moduleKey: "payout_reports",
        label: "Payouts",
        labelKey: "navigation.Payout Reports",
        href: "/admin/reports/payouts",
      },
      {
        moduleKey: "reconciliation",
        label: "Order Breakdown",
        labelKey: "navigation.Reconciliation",
        href: "/admin/reports/reconciliation",
      },
    ],
  },
  {
    key: "chat_moderation",
    label: "Chat Moderation",
    labelKey: "navigation.Chat Moderation",
    sectionKey: "support",
    iconKey: "flag",
    sortOrder: 20,
    tabs: [
      {
        moduleKey: "chat_reports",
        label: "Chat Reports",
        labelKey: "navigation.Chat Reports",
        href: "/admin/chat-reports",
      },
      {
        moduleKey: "moderation_words",
        label: "Moderation Words",
        labelKey: "moderationWords.title",
        href: "/admin/moderation-words",
      },
    ],
  },
  {
    key: "growth_tools",
    label: "Affiliate & Bot",
    labelKey: "navigation.Affiliate & Bot",
    sectionKey: "support",
    iconKey: "bot",
    sortOrder: 40,
    tabs: [
      {
        moduleKey: "affiliate",
        label: "Affiliate",
        labelKey: "navigation.Affiliate",
        href: "/admin/affiliate",
      },
      {
        moduleKey: "chatbot",
        label: "Chatbot",
        labelKey: "navigation.Chatbot",
        href: "/admin/chatbot",
      },
    ],
  },
] as const;

const MODULE_TO_HUB = new Map<string, AdminHubDefinition>(
  ADMIN_HUBS.flatMap((hub) => hub.tabs.map((tab) => [tab.moduleKey, hub] as const)),
);

export function hubForModuleKey(moduleKey: string): AdminHubDefinition | undefined {
  return MODULE_TO_HUB.get(moduleKey);
}

export function isPathMatch(pathname: string | null | undefined, baseHref: string | null | undefined): boolean {
  if (typeof pathname !== "string" || typeof baseHref !== "string") return false;
  const normalize = (value: string) => {
    const clean = value.split(/[?#]/)[0].replace(/\/+$/, "");
    return clean.length === 0 ? "/" : clean;
  };
  const cleanPath = normalize(pathname);
  const cleanHref = normalize(baseHref);
  return cleanPath === cleanHref || cleanPath.startsWith(`${cleanHref}/`);
}

export function findHubByPathname(pathname: string | null | undefined): AdminHubDefinition | undefined {
  if (typeof pathname !== "string" || pathname.length === 0) return undefined;
  return ADMIN_HUBS.find((hub) => hub.tabs.some((tab) => isPathMatch(pathname, tab.href)));
}

export type AuthorizedHubTab = AdminHubTabDefinition & {
  staffModule: StaffModule;
};

/**
 * Returns only the Hub tabs authorized in the current user's staffModules,
 * preserving the canonical tab order defined on the Hub.
 */
export function authorizedHubTabs(
  hub: AdminHubDefinition,
  modules: readonly StaffModule[],
): AuthorizedHubTab[] {
  const byKey = new Map<string, StaffModule>();
  for (const staffModule of modules) {
    if (!byKey.has(staffModule.key)) {
      byKey.set(staffModule.key, staffModule);
    }
  }

  const authorized: AuthorizedHubTab[] = [];
  for (const tab of hub.tabs) {
    const staffModule = byKey.get(tab.moduleKey);
    if (!staffModule || staffModule.sectionKey !== hub.sectionKey) continue;
    authorized.push({
      ...tab,
      href: staffModule.href,
      label: staffModule.label,
      labelKey: staffModule.labelKey ?? tab.labelKey,
      staffModule,
    });
  }
  return authorized;
}
