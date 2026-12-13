'use client';

import { BellIcon } from '@solar-icons/react/linear/bell';
import { Logout2Icon } from '@solar-icons/react/linear/logout-2';
import { MagnifierIcon } from '@solar-icons/react/linear/magnifier';
import { NotificationBell } from '@/components/shared/notification-bell';
import { useAuth } from '@/hooks/use-auth';
import { useTranslation } from 'react-i18next';
import { useMemo, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { AppearanceControl, AppearanceTransparencyProvider } from '@/components/shared/appearance-control';
import { LanguageSwitcher } from '@/components/shared/language-switcher';
import { GlobalCommandPalette } from '@/components/shared/global-command-palette';
import { useCommandShortcutLabel } from '@/components/shared/command-shortcut';
import { getVendorNavigationSections } from '@/lib/vendor/navigation';

/** Shared vendor shell header. The active vendor comes from the authenticated
 * session rather than route parameters, and is passed to the server-authorized
 * notification API by NotificationBell. */
export default function VendorHeader({ material, onReduceTransparency }: {
  material?: 'glass' | 'solid';
  onReduceTransparency?: (next: boolean) => void;
} = {}) {
  const { user, loading, isCustomer, isOutletManager, isEventVendor } = useAuth();
  const { t: tCommon } = useTranslation('common');
  const { t: tVendor } = useTranslation('vendor');
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const commandShortcutLabel = useCommandShortcutLabel();
  const vendorId = user?.activeVendorId ?? null;
  const pathname = usePathname();
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);

  const breadcrumb = (() => {
    if (!pathname) return null;
    const sections = getVendorNavigationSections(isOutletManager, isEventVendor);
    for (const section of sections) {
      for (const item of section.items) {
        const basePath = (item.activeHref ?? item.href).split('?')[0];
        if (pathname === basePath || pathname.startsWith(`${basePath}/`)) {
          return {
            section: tVendor(`navigationSections.${section.labelKey}`),
            page: tVendor(`navigation.${item.label}`),
          };
        }
      }
    }
    return null;
  })();

  const transparencyOption = useMemo(
    () =>
      material
        ? {
            label: tVendor('ui.bookings.reduceTransparency'),
            reduced: material === 'solid',
            onChange: onReduceTransparency,
          }
        : undefined,
    [material, onReduceTransparency, tVendor],
  );

  async function signOut() {
    await supabase.auth.signOut();
    router.replace('/login');
    router.refresh();
  }

  return (
    <>
      <AppearanceTransparencyProvider value={transparencyOption}>
        <header
          data-vendor-topbar="true"
          className="sticky top-0 z-30 flex h-16 items-center justify-end gap-3 bg-background/90 pl-16 pr-4 backdrop-blur-md sm:pr-6 lg:rounded-t-2xl lg:pl-6 lg:pr-6 xl:pl-12 xl:pr-12"
        >
          {/* Subtle section / page breadcrumb inside the seamless studio topbar */}
          {breadcrumb && (
            <div className="mr-auto hidden min-w-0 items-center gap-1.5 text-[13px] sm:flex">
              <span className="truncate text-muted-foreground">{breadcrumb.section}</span>
              <span aria-hidden="true" className="text-muted-foreground/50">/</span>
              <span className="truncate font-medium text-foreground">{breadcrumb.page}</span>
            </div>
          )}

          <div className="vp-action-group flex shrink-0 items-center gap-1.5 sm:gap-2">
            {/* Compact borderless command launcher */}
            <button
              type="button"
              data-vp-command={material ? true : undefined}
              onClick={() => setCommandPaletteOpen(true)}
              aria-label={tCommon('command.openPalette')}
              className="group flex size-9 cursor-pointer items-center justify-center gap-2 rounded-full bg-muted/85 px-0 text-xs font-medium text-muted-foreground transition-[background-color,color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background active:scale-[0.98] motion-reduce:transform-none sm:h-8.5 sm:w-auto sm:justify-start sm:px-3 md:min-w-44 lg:min-w-52"
            >
              <MagnifierIcon size={15} className="vp-ico-tilt shrink-0 text-muted-foreground transition-colors duration-150 group-hover:text-foreground" aria-hidden="true" />
              <span className="hidden truncate md:inline">{tCommon('actions.search')}</span>
              <kbd className="ml-auto hidden shrink-0 items-center rounded bg-background/90 px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-muted-foreground shadow-[0_1px_1px_rgba(15,23,42,0.05)] dark:bg-card/80 sm:inline-flex">{commandShortcutLabel}</kbd>
            </button>

            <LanguageSwitcher compact className="hidden w-32 sm:flex" />
            <AppearanceControl />
            {!loading && vendorId ? (
              <NotificationBell scope="vendor" vendorId={vendorId} />
            ) : (
              <span aria-hidden="true" className="inline-flex size-9 items-center justify-center rounded-full text-muted-foreground/50"><BellIcon size={18} /></span>
            )}
            <button
              type="button"
              onClick={() => void signOut()}
              aria-label={tCommon('actions.signOut')}
              className="group inline-flex size-9 cursor-pointer items-center justify-center gap-1.5 rounded-full px-0 text-xs font-medium text-muted-foreground transition-[background-color,color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background active:scale-[0.97] motion-reduce:transform-none sm:h-8.5 sm:w-auto sm:px-3"
            >
              <span className="hidden sm:inline">{tCommon('actions.signOut')}</span>
              <Logout2Icon size={16} className="vp-ico-arrow-r shrink-0" aria-hidden="true" />
            </button>
          </div>
        </header>
      </AppearanceTransparencyProvider>

      <GlobalCommandPalette
        scope="vendor"
        material={material}
        isOutletManager={isOutletManager}
        isEventVendor={isEventVendor}
        canSwitchToCustomer={isCustomer}
        triggerOpen={commandPaletteOpen}
        onOpenChange={setCommandPaletteOpen}
      />
    </>
  );
}
