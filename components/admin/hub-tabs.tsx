'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslation } from 'react-i18next';

import { useAdminQueueSummary } from '@/app/admin/admin-queue-summary-context';
import { ADMIN_SEGMENTED_BAR_BASE_CLASS, adminSegmentedTabClass } from '@/components/admin/segmented-filter';
import { authorizedHubTabs, findHubByPathname, isPathMatch, type AdminHubDefinition, type AuthorizedHubTab } from '@/lib/staff-permissions/hubs';
import type { StaffModule } from '@/lib/staff-permissions/types';

export type ResolvedHubTabs = {
  hub: AdminHubDefinition;
  tabs: AuthorizedHubTab[];
  activeHref: string;
};

/**
 * Resolves the Hub tab strip for the current route and user permissions.
 * Returns null when the pathname is not in a Hub or fewer than 2 tabs are authorized,
 * so single-module roles never see a redundant one-item tab bar.
 */
export function resolveVisibleHubTabs(
  pathname: string | null | undefined,
  staffModules: readonly StaffModule[] | null | undefined,
): ResolvedHubTabs | null {
  if (typeof pathname !== 'string' || !Array.isArray(staffModules) || staffModules.length === 0) return null;
  const hub = findHubByPathname(pathname);
  if (!hub) return null;

  const authorized = authorizedHubTabs(hub, staffModules);
  if (!authorized.some((tab) => isPathMatch(pathname, tab.href))) return null;

  const tabs = authorized.filter((tab) => !tab.hideFromTabStrip);
  if (tabs.length < 2) return null;

  // On a hidden tab's page, the hub's first visible tab (Events) reads as active.
  const activeHref = tabs.find((tab) => isPathMatch(pathname, tab.href))?.href ?? tabs[0].href;
  return { hub, tabs, activeHref };
}

export function AdminHubTabs({ className = '' }: { className?: string }) {
  const pathname = usePathname();
  const { staffModules = [] } = useAdminQueueSummary();
  const { t } = useTranslation('admin');

  const resolved = resolveVisibleHubTabs(pathname, staffModules);
  if (!resolved) return null;

  const { hub, tabs, activeHref } = resolved;

  return (
    <nav
      aria-label={t(hub.labelKey)}
      data-admin-hub-tabs={hub.key}
      className={`w-full min-w-0 ${ADMIN_SEGMENTED_BAR_BASE_CLASS} ${className}`.trim()}
    >
      {tabs.map((tab) => {
        const active = tab.href === activeHref;
        return (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={active ? 'page' : undefined}
            className={adminSegmentedTabClass(active)}
          >
            {t(tab.labelKey)}
          </Link>
        );
      })}
    </nav>
  );
}
