'use client';

import { usePathname } from 'next/navigation';
import VendorSidebar from '@/components/layout/vendor-sidebar';
import VendorHeader from '@/components/layout/vendor-header';
import VendorAccessGate from '@/components/layout/vendor-access-gate';
import { VendorRouteStage } from '@/components/vendor/vendor-primitives';

/**
 * Wraps vendor portal pages with standard sidebar/header chrome, while allowing
 * dedicated fullscreen workbench routes (such as `/vendor/outlets/studio`) to
 * occupy 100vw × 100vh cleanly without background sidebar bleed-through.
 */
export default function VendorPortalShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const isFullscreenStudio = pathname?.startsWith('/vendor/outlets/studio');

  if (isFullscreenStudio) {
    return (
      <div className="vendor-portal h-screen w-screen overflow-hidden bg-[#F6F7F9]">
        <VendorAccessGate>{children}</VendorAccessGate>
      </div>
    );
  }

  return (
    <div className="vendor-portal min-h-screen overflow-x-clip bg-sidebar">
      <VendorSidebar />
      <main className="ml-0 min-w-0 overflow-x-clip lg:ml-60 lg:p-2.5 lg:pl-0">
        <div
          data-vendor-canvas="true"
          className="flex min-h-screen flex-col bg-background lg:min-h-[calc(100vh-1.25rem)] lg:rounded-2xl lg:shadow-[var(--vp-canvas-shadow)] lg:ring-1 lg:ring-[var(--vp-canvas-ring)]"
        >
          <VendorHeader />
          <div className="w-full flex-1 px-4 pt-5 pb-8 sm:px-6 sm:pt-6 lg:pb-10 xl:px-8">
            <VendorAccessGate>
              <VendorRouteStage>{children}</VendorRouteStage>
            </VendorAccessGate>
          </div>
        </div>
      </main>
    </div>
  );
}
