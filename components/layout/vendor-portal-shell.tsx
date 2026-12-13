'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { usePathname } from 'next/navigation';
import VendorSidebar from '@/components/layout/vendor-sidebar';
import VendorHeader from '@/components/layout/vendor-header';
import VendorAccessGate from '@/components/layout/vendor-access-gate';
import { VendorRouteStage } from '@/components/vendor/vendor-primitives';

const preferenceKey = 'mylawatan.vendor.reduceTransparency.v1';

const solidQuery = '(prefers-reduced-transparency: reduce), (forced-colors: active)';

function watchMaterial(notify: () => void) {
  const media = window.matchMedia(solidQuery);
  media.addEventListener('change', notify);
  window.addEventListener('storage', notify);
  window.addEventListener(preferenceKey, notify);
  return () => {
    media.removeEventListener('change', notify);
    window.removeEventListener('storage', notify);
    window.removeEventListener(preferenceKey, notify);
  };
}

function readMaterial() {
  if (window.matchMedia(solidQuery).matches || !CSS.supports('backdrop-filter', 'blur(1px)')) return 'forced';
  try {
    return localStorage.getItem(preferenceKey) === 'true' ? 'solid' : 'glass';
  } catch {
    return 'glass';
  }
}

const solidFallback = () => 'forced' as const;
const noSubscription = () => () => {};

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
  const root = useRef<HTMLDivElement>(null);
  const preference = useSyncExternalStore(
    enabled ? watchMaterial : noSubscription,
    enabled ? readMaterial : solidFallback,
    solidFallback,
  );
  const [memoryPreference, setMemoryPreference] = useState<boolean>();
  const forced = preference === 'forced';
  const reduced = forced || (memoryPreference ?? (preference === 'solid'));
  const material = !enabled ? undefined : reduced ? 'solid' : 'glass';

  function changeTransparency(next: boolean) {
    try {
      localStorage.setItem(preferenceKey, String(next));
      setMemoryPreference(undefined);
      // The native storage event only notifies other tabs.
      window.dispatchEvent(new Event(preferenceKey));
    } catch {
      setMemoryPreference(next);
    }
  }

  useEffect(() => {
    const shell = root.current;
    if (!enabled || !shell) return;
    const header = shell.querySelector<HTMLElement>('[data-vendor-topbar]');
    if (!header) return;
    let scrolled = window.scrollY > 8;
    header.toggleAttribute('data-scrolled', scrolled);
    const update = () => {
      const next = window.scrollY > 8;
      if (next === scrolled) return;
      scrolled = next;
      header.toggleAttribute('data-scrolled', scrolled);
    };
    window.addEventListener('scroll', update, { passive: true });
    return () => {
      window.removeEventListener('scroll', update);
      header.removeAttribute('data-scrolled');
    };
  }, [enabled]);

  if (isFullscreenStudio) {
    return (
      <div className="vendor-portal h-screen w-screen overflow-hidden bg-[#F6F7F9]">
        <VendorAccessGate>{children}</VendorAccessGate>
      </div>
    );
  }

  return (
    <div
      ref={root}
      data-vp-shell={glassScope ?? undefined}
      data-vp-material={material}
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
  );
}
