'use client';

import { usePathname } from 'next/navigation';
import VendorSidebar from '@/components/layout/vendor-sidebar';
import VendorHeader from '@/components/layout/vendor-header';
import VendorAccessGate from '@/components/layout/vendor-access-gate';
import { WorkspaceGuard } from '@/components/layout/workspace-guard';
import { VendorRouteStage } from '@/components/vendor/vendor-primitives';
import { usePortalLook } from '@/components/layout/portal-look';

const EXACT_GLASS_SCOPES: Readonly<Record<string, string>> = {
  // P2
  '/vendor/bookings': 'bookings',
  // P3
  '/vendor/orders': 'orders',
  '/vendor/products': 'products',
  '/vendor/vouchers': 'vouchers',
  '/vendor/redemptions': 'redemptions',
  '/vendor/scanner': 'scanner',
  // P4A
  '/vendor/dashboard': 'dashboard',
  '/vendor/analytics': 'analytics',
  '/vendor/wallet': 'wallet',
  // P4B
  '/vendor/events': 'events',
  '/vendor/event-orders': 'event-orders',
  '/vendor/event-promotions': 'event-promotions',
  // P4C
  '/vendor/inbox': 'inbox',
  '/vendor/announcements': 'announcements',
  // P4D
  '/vendor/outlets': 'outlets',
  '/vendor/listings': 'listings',
  '/vendor/profile': 'profile',
  '/vendor/register': 'register',
};

const DYNAMIC_GLASS_SCOPES: ReadonlyArray<{ pattern: RegExp; scope: string }> = [
  { pattern: /^\/vendor\/events\/[^/]+$/, scope: 'events-detail' },
  { pattern: /^\/vendor\/announcements\/[^/]+$/, scope: 'announcements-detail' },
];

/**
 * Explicit opt-in route whitelist for the Vendor Portal Liquid Glass shell.
 * Protected surfaces (`/vendor/outlets/studio`, `/vendor` redirect entry, and
 * non-migrated or unknown routes) always return `null`.
 */
export function resolveVendorGlassScope(pathname: string | null | undefined): string | null {
  if (!pathname) return null;
  const normalized = pathname.replace(/\/+$/, '') || '/';
  if (normalized === '/vendor/outlets/studio' || normalized.startsWith('/vendor/outlets/studio/')) {
    return null;
  }
  const exact = EXACT_GLASS_SCOPES[normalized];
  if (exact) return exact;
  for (const entry of DYNAMIC_GLASS_SCOPES) {
    if (entry.pattern.test(normalized)) return entry.scope;
  }
  return null;
}

/**
 * Wraps vendor portal pages with standard sidebar/header chrome, while allowing
 * dedicated fullscreen workbench routes (such as `/vendor/outlets/studio`) to
 * occupy 100vw × 100vh cleanly without background sidebar bleed-through.
 */
export default function VendorPortalShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const isFullscreenStudio = pathname?.startsWith('/vendor/outlets/studio');

  const glassScope = isFullscreenStudio ? null : resolveVendorGlassScope(pathname);
  const enabled = Boolean(glassScope);
  const { material, forced, changeTransparency, shellProps } = usePortalLook({ enabled, scope: glassScope });

  // The picker comes before any shop, so it has no menu of one.
  if (pathname === '/vendor/choose') {
    return <div className="vendor-portal min-h-screen bg-background"><VendorAccessGate>{children}</VendorAccessGate></div>;
  }

  if (isFullscreenStudio) {
    return (
      <div className="vendor-portal h-screen w-screen overflow-hidden bg-[#F6F7F9]">
        <WorkspaceGuard><VendorAccessGate>{children}</VendorAccessGate></WorkspaceGuard>
      </div>
    );
  }

  return (
    <WorkspaceGuard>
    <div
      {...shellProps}
      className="vendor-portal min-h-screen overflow-x-clip bg-sidebar"
    >
      <VendorSidebar />
      <main className="ml-0 min-w-0 overflow-x-clip lg:ml-60 lg:p-3 lg:pl-0">
        <div
          data-vendor-canvas="true"
          className="flex min-h-screen flex-col bg-background lg:min-h-[calc(100vh-1.5rem)] lg:rounded-2xl lg:shadow-[var(--vp-canvas-shadow)] lg:ring-1 lg:ring-[var(--vp-canvas-ring)]"
        >
          <VendorHeader
            material={material}
            onReduceTransparency={forced ? undefined : changeTransparency}
          />
          <div data-vp-workspace={glassScope ?? undefined} className="w-full flex-1 px-4 pt-6 pb-8 sm:px-6 sm:pt-7 lg:px-6 lg:pt-8 lg:pb-12 xl:px-12">
            <VendorAccessGate>
              <VendorRouteStage>{children}</VendorRouteStage>
            </VendorAccessGate>
          </div>
        </div>
      </main>
    </div>
    </WorkspaceGuard>
  );
}
