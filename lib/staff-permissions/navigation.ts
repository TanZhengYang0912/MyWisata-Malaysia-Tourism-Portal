import {
  Activity,
  Bot,
  CalendarDays,
  ClipboardCheck,
  DollarSign,
  FileBarChart2,
  Flag,
  Gem,
  Inbox,
  Link2,
  Megaphone,
  Package,
  RotateCcw,
  Scale,
  Settings2,
  Shield,
  ShieldBan,
  ShieldCog,
  Sparkles,
  Store,
  Ticket,
  UserRoundCheck,
  UsersRound,
  UserX,
  type LucideIcon,
} from "lucide-react";

import {
  HEADER_UTILITY_MODULE_KEYS,
  hubForModuleKey,
  type AdminHubDefinition,
} from "@/lib/staff-permissions/hubs";
import type { StaffModule } from "@/lib/staff-permissions/types";

const ICONS: Record<string, LucideIcon> = {
  activity: Activity,
  bot: Bot,
  "calendar-days": CalendarDays,
  "clipboard-check": ClipboardCheck,
  "dollar-sign": DollarSign,
  "file-bar-chart-2": FileBarChart2,
  flag: Flag,
  gem: Gem,
  inbox: Inbox,
  "link-2": Link2,
  megaphone: Megaphone,
  package: Package,
  "rotate-ccw": RotateCcw,
  scale: Scale,
  "settings-2": Settings2,
  shield: Shield,
  "shield-ban": ShieldBan,
  "shield-cog": ShieldCog,
  sparkles: Sparkles,
  store: Store,
  ticket: Ticket,
  "user-round-check": UserRoundCheck,
  "users-round": UsersRound,
  "user-x": UserX,
};

export type StaffNavigationItem = StaffModule & {
  icon: LucideIcon;
  /** All authorized hrefs represented by this sidebar entry (single module or Hub). */
  activePaths: string[];
  /** Individual module keys collapsed into this entry (empty for ungrouped modules). */
  memberKeys: string[];
  hubKey?: string;
};

export type StaffNavigationSection = {
  key: string;
  label: string;
  labelKey: string | null;
  sortOrder: number;
  items: StaffNavigationItem[];
};

export function staffNavigationIcon(iconKey: string): LucideIcon {
  return ICONS[iconKey] ?? Activity;
}

function normalizedModuleLabelKey(staffModule: StaffModule): string | null {
  return staffModule.labelKey ?? (staffModule.key === "moderation_words" ? "moderationWords.title" : null);
}

function toSingleNavigationItem(staffModule: StaffModule): StaffNavigationItem {
  return {
    ...staffModule,
    labelKey: normalizedModuleLabelKey(staffModule),
    icon: staffNavigationIcon(staffModule.iconKey),
    activePaths: [staffModule.href],
    memberKeys: [staffModule.key],
  };
}

function toHubNavigationItem(
  hub: AdminHubDefinition,
  members: readonly StaffModule[],
  section: StaffNavigationSection,
): StaffNavigationItem {
  const orderedMembers = [...members].sort(
    (left, right) => left.sortOrder - right.sortOrder || left.key.localeCompare(right.key),
  );
  const primary = orderedMembers[0];
  return {
    id: `hub:${hub.key}`,
    key: hub.key,
    label: hub.label,
    labelKey: hub.labelKey,
    description: primary.description,
    sectionKey: section.key,
    sectionLabel: section.label,
    sectionLabelKey: section.labelKey,
    sectionSortOrder: section.sortOrder,
    href: primary.href,
    iconKey: hub.iconKey,
    sortOrder: Math.min(...orderedMembers.map((member) => member.sortOrder), hub.sortOrder),
    groupKey: null,
    groupName: null,
    permissionKeys: [...new Set(orderedMembers.flatMap((member) => member.permissionKeys))],
    icon: staffNavigationIcon(hub.iconKey),
    activePaths: [...new Set(orderedMembers.map((member) => member.href))],
    memberKeys: orderedMembers.map((member) => member.key),
    hubKey: hub.key,
  };
}

// Split the existing Super Admin tool out of Events for display only.
// Never feed this projection into staff grants or permission checks.
export function adminMenuModules(modules: StaffModule[], role?: string): StaffModule[] {
  const href = "/admin/platform-vouchers";
  const base = modules.filter(item => item.href !== href);
  const events = base.find(item => item.href === "/admin/promotion-campaigns");
  if (role !== "super_admin" || !events) return base;
  return [...base, {
    ...events,
    id: "platform-vouchers",
    key: "platform_vouchers",
    href,
    label: "Platform vouchers",
    labelKey: "platformVouchers.title",
    description: null,
    iconKey: "ticket",
    sortOrder: events.sortOrder + 0.5,
    groupKey: null,
    groupName: null,
    permissionKeys: [],
  }];
}

export function staffNavigationSections(modules: readonly StaffModule[]): StaffNavigationSection[] {
  const groupedSections = new Map<string, { section: StaffNavigationSection; modules: StaffModule[] }>();

  for (const staffModule of modules) {
    if (HEADER_UTILITY_MODULE_KEYS.has(staffModule.key)) continue;

    const existing = groupedSections.get(staffModule.sectionKey);
    const entry = existing ?? {
      section: {
        key: staffModule.sectionKey,
        label: staffModule.sectionLabel,
        labelKey: staffModule.sectionLabelKey,
        sortOrder: staffModule.sectionSortOrder,
        items: [],
      },
      modules: [],
    };
    entry.modules.push(staffModule);
    groupedSections.set(staffModule.sectionKey, entry);
  }

  return [...groupedSections.values()]
    .map(({ section, modules: sectionModules }) => {
      const hubBuckets = new Map<string, { hub: AdminHubDefinition; members: StaffModule[] }>();
      const items: StaffNavigationItem[] = [];

      for (const staffModule of sectionModules) {
        const hub = hubForModuleKey(staffModule.key);
        if (hub && hub.sectionKey === section.key) {
          const bucket = hubBuckets.get(hub.key) ?? { hub, members: [] };
          bucket.members.push(staffModule);
          hubBuckets.set(hub.key, bucket);
        } else {
          items.push(toSingleNavigationItem(staffModule));
        }
      }

      for (const { hub, members } of hubBuckets.values()) {
        if (members.length >= 2) {
          items.push(toHubNavigationItem(hub, members, section));
        } else if (members.length === 1) {
          items.push(toSingleNavigationItem(members[0]));
        }
      }

      items.sort((left, right) => left.sortOrder - right.sortOrder || left.key.localeCompare(right.key));
      return { ...section, items };
    })
    .filter((section) => section.items.length > 0)
    .sort((left, right) => left.sortOrder - right.sortOrder || left.key.localeCompare(right.key));
}

export type StaffCommandNavigationEntry = StaffModule & {
  icon: LucideIcon;
  hubLabelKey: string | null;
};

/**
 * Returns every authorized module (including collapsed Hub tabs and header utilities)
 * for GlobalCommandPalette and route-level access checks.
 */
export function staffCommandModules(modules: readonly StaffModule[]): StaffCommandNavigationEntry[] {
  return [...modules]
    .sort((left, right) =>
      left.sectionSortOrder - right.sectionSortOrder
      || left.sortOrder - right.sortOrder
      || left.key.localeCompare(right.key),
    )
    .map((staffModule) => {
      const hub = hubForModuleKey(staffModule.key);
      return {
        ...staffModule,
        labelKey: normalizedModuleLabelKey(staffModule),
        icon: staffNavigationIcon(staffModule.iconKey),
        hubLabelKey: hub && hub.sectionKey === staffModule.sectionKey ? hub.labelKey : null,
      };
    });
}
